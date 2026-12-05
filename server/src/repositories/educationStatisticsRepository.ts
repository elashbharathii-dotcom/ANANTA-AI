import crypto from 'node:crypto';
import type { SqlDatabase } from '../db/database.js';

export interface HistoricalEducationStatInput {
  sourceId: string;
  resourceId: string;
  datasetTitle: string;
  publisher: string;
  officialDatasetUrl: string;
  originalSourceDoc: string;
  originalSourceDocUrl?: string | null;
  publicationDate?: string | null;
  financialYear: string;
  schemeName: string;
  degreeBeneficiaries: number;
  degreeAmountCrore: number;
  diplomaBeneficiaries: number;
  diplomaAmountCrore: number;
  verificationStatus?: 'officially_verified' | 'awaiting_verification' | 'discrepancy_flagged';
  rawRecord: Record<string, unknown>;
}

export interface UpsertStatsBatchOutcome {
  inserted: number;
  updated: number;
  duplicates: number;
}

export type DatasetConnectionStatus =
  | 'not_configured'
  | 'connected'
  | 'auth_error'
  | 'invalid_resource'
  | 'rate_limited'
  | 'error';

function computeStatContentHash(item: HistoricalEducationStatInput): string {
  const canonical = JSON.stringify({
    resourceId: item.resourceId,
    financialYear: item.financialYear,
    schemeName: item.schemeName,
    degreeBeneficiaries: item.degreeBeneficiaries,
    degreeAmountCrore: Number(item.degreeAmountCrore).toFixed(2),
    diplomaBeneficiaries: item.diplomaBeneficiaries,
    diplomaAmountCrore: Number(item.diplomaAmountCrore).toFixed(2),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export class EducationStatisticsRepository {
  constructor(private readonly db: SqlDatabase) {}

  async upsertHistoricalStatsBatch(
    items: readonly HistoricalEducationStatInput[],
  ): Promise<UpsertStatsBatchOutcome> {
    let inserted = 0;
    let updated = 0;
    let duplicates = 0;

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        const contentHash = computeStatContentHash(item);
        const existing = await tx.query<{ stat_id: string; content_hash: string }>(
          `SELECT stat_id, content_hash
           FROM education_statistics
           WHERE resource_id = $1 AND financial_year = $2
           LIMIT 1`,
          [item.resourceId, item.financialYear],
        );

        const row = existing.rows[0];
        if (row && row.content_hash === contentHash) {
          duplicates += 1;
          continue;
        }

        if (row) {
          updated += 1;
          await tx.query(
            `UPDATE education_statistics
             SET dataset_title = $2,
                 publisher = $3,
                 official_dataset_url = $4,
                 original_source_doc = $5,
                 original_source_doc_url = $6,
                 publication_date = $7,
                 scheme_name = $8,
                 degree_beneficiaries = $9,
                 degree_amount_crore = $10,
                 diploma_beneficiaries = $11,
                 diploma_amount_crore = $12,
                 verification_status = $13,
                 retrieved_at = NOW(),
                 content_hash = $14,
                 raw_record = $15::jsonb
             WHERE stat_id = $1`,
            [
              row.stat_id,
              item.datasetTitle,
              item.publisher,
              item.officialDatasetUrl,
              item.originalSourceDoc,
              item.originalSourceDocUrl ?? null,
              item.publicationDate ?? null,
              item.schemeName,
              item.degreeBeneficiaries,
              item.degreeAmountCrore,
              item.diplomaBeneficiaries,
              item.diplomaAmountCrore,
              item.verificationStatus ?? 'officially_verified',
              contentHash,
              JSON.stringify(item.rawRecord),
            ],
          );
        } else {
          inserted += 1;
          await tx.query(
            `INSERT INTO education_statistics (
               source_id, resource_id, classification, dataset_title, publisher,
               official_dataset_url, original_source_doc, original_source_doc_url,
               publication_date, financial_year, scheme_name,
               degree_beneficiaries, degree_amount_crore,
               diploma_beneficiaries, diploma_amount_crore,
               source_type, verification_status, content_hash, raw_record
             ) VALUES (
               $1, $2, 'historical_education_statistics', $3, $4,
               $5, $6, $7,
               $8, $9, $10,
               $11, $12,
               $13, $14,
               'open_government_data', $15, $16, $17::jsonb
             )`,
            [
              item.sourceId,
              item.resourceId,
              item.datasetTitle,
              item.publisher,
              item.officialDatasetUrl,
              item.originalSourceDoc,
              item.originalSourceDocUrl ?? null,
              item.publicationDate ?? null,
              item.financialYear,
              item.schemeName,
              item.degreeBeneficiaries,
              item.degreeAmountCrore,
              item.diplomaBeneficiaries,
              item.diplomaAmountCrore,
              item.verificationStatus ?? 'officially_verified',
              contentHash,
              JSON.stringify(item.rawRecord),
            ],
          );
        }
      }
    });

    return { inserted, updated, duplicates };
  }

  async ensureDatasetRegistered(input: {
    resourceId: string;
    datasetTitle: string;
    officialDatasetUrl: string;
    originalSourceDoc: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO dataset_sync_status (
         resource_id, source_id, dataset_title, classification,
         official_dataset_url, original_source_doc, connection_status
       ) VALUES ($1, 'data_gov_in', $2, 'historical_education_statistics', $3, $4, 'not_configured')
       ON CONFLICT (resource_id) DO NOTHING`,
      [input.resourceId, input.datasetTitle, input.officialDatasetUrl, input.originalSourceDoc],
    );
  }

  async startImportHistory(resourceId: string): Promise<string> {
    const res = await this.db.query<{ import_id: string }>(
      `INSERT INTO dataset_import_history (resource_id, sync_status) VALUES ($1, 'running') RETURNING import_id`,
      [resourceId],
    );
    return res.rows[0]!.import_id;
  }

  async finishImportHistory(input: {
    importId: string;
    syncStatus: 'succeeded' | 'partial_rejected' | 'failed';
    httpStatus: number | null;
    totalRecordsRetrieved: number;
    recordsInserted: number;
    recordsUpdated: number;
    duplicateRecords: number;
    rejectedRecords: number;
    rejectedDetails: string[];
    referenceDiscrepancies: string[];
    errorDetails: string | null;
  }): Promise<void> {
    await this.db.query(
      `UPDATE dataset_import_history
       SET finished_at = NOW(),
           sync_status = $2,
           http_status = $3,
           total_records_retrieved = $4,
           records_inserted = $5,
           records_updated = $6,
           duplicate_records = $7,
           rejected_records = $8,
           rejected_details = $9::jsonb,
           reference_discrepancies = $10::jsonb,
           error_details = $11
       WHERE import_id = $1`,
      [
        input.importId,
        input.syncStatus,
        input.httpStatus,
        input.totalRecordsRetrieved,
        input.recordsInserted,
        input.recordsUpdated,
        input.duplicateRecords,
        input.rejectedRecords,
        JSON.stringify(input.rejectedDetails.slice(0, 20)),
        JSON.stringify(input.referenceDiscrepancies),
        input.errorDetails,
      ],
    );
  }

  async updateDatasetSyncStatus(input: {
    resourceId: string;
    connectionStatus: DatasetConnectionStatus;
    lastHttpStatus: number | null;
    totalRecordsRetrieved?: number;
    recordsInserted?: number;
    recordsUpdated?: number;
    duplicateRecords?: number;
    rejectedRecords?: number;
    lastErrorDetails: string | null;
    markSuccessfulSync?: boolean;
    datasetTitle?: string;
  }): Promise<void> {
    await this.db.query(
      `UPDATE dataset_sync_status
       SET connection_status = $2,
           last_tested_at = NOW(),
           last_successful_sync = CASE WHEN $9 = TRUE THEN NOW() ELSE last_successful_sync END,
           next_scheduled_sync = CASE WHEN $9 = TRUE THEN NOW() + INTERVAL '12 hours' ELSE next_scheduled_sync END,
           last_http_status = $3,
           total_records_retrieved = COALESCE($4, total_records_retrieved),
           records_inserted = COALESCE($5, records_inserted),
           records_updated = COALESCE($11, records_updated),
           duplicate_records = COALESCE($6, duplicate_records),
           rejected_records = COALESCE($7, rejected_records),
           last_error_details = $8,
           dataset_title = COALESCE($10, dataset_title),
           updated_at = NOW()
       WHERE resource_id = $1`,
      [
        input.resourceId,
        input.connectionStatus,
        input.lastHttpStatus,
        input.totalRecordsRetrieved ?? null,
        input.recordsInserted ?? null,
        input.duplicateRecords ?? null,
        input.rejectedRecords ?? null,
        input.lastErrorDetails,
        Boolean(input.markSuccessfulSync),
        input.datasetTitle ?? null,
        input.recordsUpdated ?? null,
      ],
    );
  }

  async getResourceHistoryAndDetail(resourceId: string) {
    const historyRes = await this.db.query<{
      import_id: string;
      started_at: string | Date;
      finished_at: string | Date | null;
      sync_status: string;
      http_status: number | null;
      total_records_retrieved: number;
      records_inserted: number;
      records_updated: number;
      duplicate_records: number;
      rejected_records: number;
      rejected_details: unknown;
      reference_discrepancies: unknown;
      error_details: string | null;
    }>(
      `SELECT import_id, started_at, finished_at, sync_status, http_status,
              total_records_retrieved, records_inserted, records_updated,
              duplicate_records, rejected_records, rejected_details,
              reference_discrepancies, error_details
       FROM dataset_import_history
       WHERE resource_id = $1
       ORDER BY started_at DESC
       LIMIT 20`,
      [resourceId],
    );

    return historyRes.rows.map((h) => ({
      importId: h.import_id,
      startedAt: new Date(h.started_at).toISOString(),
      finishedAt: h.finished_at ? new Date(h.finished_at).toISOString() : null,
      syncStatus: h.sync_status,
      httpStatus: h.http_status,
      totalRecordsRetrieved: Number(h.total_records_retrieved),
      recordsInserted: Number(h.records_inserted),
      recordsUpdated: Number(h.records_updated),
      duplicateRecords: Number(h.duplicate_records),
      rejectedRecords: Number(h.rejected_records),
      rejectedDetails: Array.isArray(h.rejected_details) ? h.rejected_details : [],
      referenceDiscrepancies: Array.isArray(h.reference_discrepancies)
        ? h.reference_discrepancies
        : [],
      errorDetails: h.error_details,
    }));
  }

  async getDataIntelligenceSummary(apiKeyConfigured: boolean) {
    const datasetsRes = await this.db.query<{
      resource_id: string;
      source_id: string;
      organisation_name: string;
      dataset_title: string;
      classification: string;
      official_dataset_url: string;
      original_source_doc: string;
      connection_status: DatasetConnectionStatus;
      last_tested_at: string | Date | null;
      last_successful_sync: string | Date | null;
      next_scheduled_sync: string | Date | null;
      last_http_status: number | null;
      total_records_retrieved: number;
      records_inserted: number;
      records_updated: number;
      duplicate_records: number;
      rejected_records: number;
      last_error_details: string | null;
    }>(
      `SELECT d.resource_id, d.source_id, s.organisation_name, d.dataset_title, d.classification,
              d.official_dataset_url, d.original_source_doc, d.connection_status,
              d.last_tested_at, d.last_successful_sync, d.next_scheduled_sync,
              d.last_http_status, d.total_records_retrieved, d.records_inserted,
              d.records_updated, d.duplicate_records, d.rejected_records, d.last_error_details
       FROM dataset_sync_status d
       JOIN opportunity_sources s ON s.source_id = d.source_id
       ORDER BY d.updated_at DESC`,
    );

    const statsRes = await this.db.query<{
      stat_id: string;
      resource_id: string;
      classification: string;
      dataset_title: string;
      publisher: string;
      official_dataset_url: string;
      original_source_doc: string;
      original_source_doc_url: string | null;
      publication_date: string | null;
      financial_year: string;
      degree_beneficiaries: number;
      degree_amount_crore: string | number;
      diploma_beneficiaries: number;
      diploma_amount_crore: string | number;
      verification_status: string;
      retrieved_at: string | Date;
    }>(
      `SELECT stat_id, resource_id, classification, dataset_title, publisher,
              official_dataset_url, original_source_doc, original_source_doc_url,
              publication_date, financial_year, degree_beneficiaries, degree_amount_crore,
              diploma_beneficiaries, diploma_amount_crore, verification_status, retrieved_at
       FROM education_statistics
       ORDER BY resource_id ASC, financial_year ASC`,
    );

    return {
      apiKeyConfigured,
      datasets: datasetsRes.rows.map((d) => ({
        resourceId: d.resource_id,
        sourceId: d.source_id,
        sourceName: d.organisation_name,
        datasetTitle: d.dataset_title,
        classification: d.classification,
        officialDatasetUrl: d.official_dataset_url,
        originalSourceDoc: d.original_source_doc,
        connectionStatus: d.connection_status,
        lastTestedAt: d.last_tested_at ? new Date(d.last_tested_at).toISOString() : null,
        lastSuccessfulSync: d.last_successful_sync
          ? new Date(d.last_successful_sync).toISOString()
          : null,
        nextScheduledSync: d.next_scheduled_sync
          ? new Date(d.next_scheduled_sync).toISOString()
          : null,
        lastHttpStatus: d.last_http_status,
        totalRecordsRetrieved: Number(d.total_records_retrieved ?? 0),
        recordsInserted: Number(d.records_inserted ?? 0),
        recordsUpdated: Number(d.records_updated ?? 0),
        duplicateRecords: Number(d.duplicate_records ?? 0),
        rejectedRecords: Number(d.rejected_records ?? 0),
        lastErrorDetails: d.last_error_details,
      })),
      historicalRecords: statsRes.rows.map((s) => ({
        statId: s.stat_id,
        resourceId: s.resource_id,
        classification: s.classification,
        datasetTitle: s.dataset_title,
        publisher: s.publisher,
        officialDatasetUrl: s.official_dataset_url,
        originalSourceDoc: s.original_source_doc,
        originalSourceDocUrl: s.original_source_doc_url,
        publicationDate: s.publication_date,
        financialYear: s.financial_year,
        degreeBeneficiaries: Number(s.degree_beneficiaries),
        degreeAmountCrore: Number(s.degree_amount_crore),
        diplomaBeneficiaries: Number(s.diploma_beneficiaries),
        diplomaAmountCrore: Number(s.diploma_amount_crore),
        verificationStatus: s.verification_status,
        retrievedAt: new Date(s.retrieved_at).toISOString(),
      })),
    };
  }
}
