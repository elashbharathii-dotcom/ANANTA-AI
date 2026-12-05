import type { SqlDatabase } from '../db/database.js';
import type { DraftOpportunityInput } from '../domain/contracts.js';
import {
  type DatasetConnectionStatus,
  EducationStatisticsRepository,
  type HistoricalEducationStatInput,
} from '../repositories/educationStatisticsRepository.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';
import { evaluateSourceCompliance } from './complianceGate.js';
import {
  DataGovApiError,
  KNOWN_DATA_GOV_DATASETS,
  fetchDataGovInResource,
  mapDataGovRecordToDraft,
  mapDataGovRecordToPragatiStat,
  sanitizeApiErrorText,
  verifyAgainstPragatiReference,
  type DataGovFieldDescriptor,
  type PragatiReferenceCheckResult,
  type PragatiStatMappedRecord,
} from './connectors/dataGovInConnector.js';

export interface SyncRunSummary {
  syncId: string;
  sourceId: string;
  syncStatus: 'succeeded' | 'partial_quarantined' | 'failed' | 'skipped_compliance_gate';
  recordsFetched: number;
  recordsInserted: number;
  recordsUpdated: number;
  recordsQuarantined: number;
  errorSummary: string | null;
}

export class IngestionPipeline {
  private readonly repo: OpportunityRepository;
  private readonly statsRepo: EducationStatisticsRepository;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
    this.statsRepo = new EducationStatisticsRepository(db);
  }

  async syncFromDraftBatch(
    sourceId: string,
    drafts: unknown[],
    options: { mode: 'automated_sync' | 'manual_document_import'; actorId?: string },
  ): Promise<SyncRunSummary> {
    const syncRes = await this.db.query<{ sync_id: string }>(
      `INSERT INTO source_sync_logs (source_id, sync_status) VALUES ($1, 'running') RETURNING sync_id`,
      [sourceId],
    );
    const syncId = syncRes.rows[0]!.sync_id;

    const source = await this.repo.getSourceById(sourceId);
    if (!source) {
      const msg = `Source "${sourceId}" does not exist in opportunity_sources.`;
      await this.finishSyncLog(syncId, 'failed', 0, 0, 0, 0, null, msg);
      return {
        syncId,
        sourceId,
        syncStatus: 'failed',
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsQuarantined: 0,
        errorSummary: msg,
      };
    }

    const compliance = evaluateSourceCompliance(source, { mode: options.mode });
    if (!compliance.allowed) {
      const msg = compliance.reason ?? 'Blocked by compliance gate';
      await this.finishSyncLog(syncId, 'skipped_compliance_gate', 0, 0, 0, 0, null, msg);
      return {
        syncId,
        sourceId,
        syncStatus: 'skipped_compliance_gate',
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsQuarantined: 0,
        errorSummary: msg,
      };
    }

    let inserted = 0;
    let updated = 0;
    let quarantined = 0;
    const errors: string[] = [];

    for (const item of drafts) {
      try {
        const res = await this.repo.upsertIngestedDraft(item as DraftOpportunityInput, options);
        if (res.action === 'inserted') inserted += 1;
        else if (res.action === 'updated') updated += 1;
      } catch (err) {
        quarantined += 1;
        errors.push(err instanceof Error ? err.message : 'Validation/upsert error');
      }
    }

    const status: SyncRunSummary['syncStatus'] =
      quarantined > 0 && inserted + updated === 0 && drafts.length > 0
        ? 'failed'
        : quarantined > 0
          ? 'partial_quarantined'
          : 'succeeded';

    const errorSummary = errors.length ? errors.slice(0, 5).join(' | ') : null;
    await this.finishSyncLog(
      syncId,
      status,
      drafts.length,
      inserted,
      updated,
      quarantined,
      200,
      errorSummary,
    );

    if (status === 'succeeded' || status === 'partial_quarantined') {
      await this.db.query(
        'UPDATE opportunity_sources SET last_successful_sync = NOW(), updated_at = NOW() WHERE source_id = $1',
        [sourceId],
      );
    }

    return {
      syncId,
      sourceId,
      syncStatus: status,
      recordsFetched: drafts.length,
      recordsInserted: inserted,
      recordsUpdated: updated,
      recordsQuarantined: quarantined,
      errorSummary,
    };
  }

  async syncDataGovIn(config: { apiKey: string; resourceIds: string[] }): Promise<SyncRunSummary> {
    const source = await this.repo.getSourceById('data_gov_in');
    const syncRes = await this.db.query<{ sync_id: string }>(
      `INSERT INTO source_sync_logs (source_id, sync_status) VALUES ('data_gov_in', 'running') RETURNING sync_id`,
    );
    const syncId = syncRes.rows[0]!.sync_id;

    if (!source) {
      const msg = 'Source data_gov_in missing from opportunity_sources.';
      await this.finishSyncLog(syncId, 'failed', 0, 0, 0, 0, null, msg);
      return {
        syncId,
        sourceId: 'data_gov_in',
        syncStatus: 'failed',
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsQuarantined: 0,
        errorSummary: msg,
      };
    }

    const compliance = evaluateSourceCompliance(source, { mode: 'automated_sync' });
    if (!compliance.allowed) {
      await this.finishSyncLog(syncId, 'skipped_compliance_gate', 0, 0, 0, 0, null, compliance.reason ?? null);
      return {
        syncId,
        sourceId: 'data_gov_in',
        syncStatus: 'skipped_compliance_gate',
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsQuarantined: 0,
        errorSummary: compliance.reason ?? null,
      };
    }

    if (!config.apiKey.trim() || config.resourceIds.length === 0) {
      const msg = 'Skipped automated data.gov.in fetch: DATA_GOV_IN_API_KEY or DATA_GOV_IN_RESOURCE_IDS is empty.';
      await this.finishSyncLog(syncId, 'skipped_compliance_gate', 0, 0, 0, 0, null, msg);
      return {
        syncId,
        sourceId: 'data_gov_in',
        syncStatus: 'skipped_compliance_gate',
        recordsFetched: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        recordsQuarantined: 0,
        errorSummary: msg,
      };
    }

    let fetched = 0;
    let inserted = 0;
    let updated = 0;
    let quarantined = 0;
    let lastHttpStatus: number | null = null;
    const errors: string[] = [];

    try {
      const pageLimit = 50;
      const maxPages = 5;
      for (const resourceId of config.resourceIds) {
        let offset = 0;
        for (let page = 0; page < maxPages; page += 1) {
          const res = await fetchDataGovInResource({
            apiKey: config.apiKey,
            resourceId,
            offset,
            limit: pageLimit,
            allowedDomains: source.allowedDomains,
            rateLimitRpm: source.rateLimitRpm,
          });
          lastHttpStatus = res.httpStatus;
          fetched += res.records.length;
          for (const rec of res.records) {
            const mapped = mapDataGovRecordToDraft(resourceId, rec);
            if (!mapped.ok) {
              quarantined += 1;
              errors.push(mapped.error);
              continue;
            }
            try {
              const out = await this.repo.upsertIngestedDraft(mapped.draft, {
                mode: 'automated_sync',
                actorId: 'data_gov_in_connector',
              });
              if (out.action === 'inserted') inserted += 1;
              else if (out.action === 'updated') updated += 1;
            } catch (err) {
              quarantined += 1;
              errors.push(err instanceof Error ? err.message : 'Upsert failure');
            }
          }
          offset += res.records.length;
          if (
            res.records.length < pageLimit ||
            (res.totalRecords !== null && offset >= res.totalRecords)
          ) {
            break;
          }
        }
      }

      const syncStatus: SyncRunSummary['syncStatus'] =
        quarantined > 0 ? 'partial_quarantined' : 'succeeded';
      await this.finishSyncLog(
        syncId,
        syncStatus,
        fetched,
        inserted,
        updated,
        quarantined,
        lastHttpStatus,
        errors.length ? errors.slice(0, 5).join(' | ') : null,
      );
      await this.db.query(
        'UPDATE opportunity_sources SET last_successful_sync = NOW(), updated_at = NOW() WHERE source_id = $1',
        ['data_gov_in'],
      );
      return {
        syncId,
        sourceId: 'data_gov_in',
        syncStatus,
        recordsFetched: fetched,
        recordsInserted: inserted,
        recordsUpdated: updated,
        recordsQuarantined: quarantined,
        errorSummary: errors.length ? errors.slice(0, 5).join(' | ') : null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'data.gov.in sync failed';
      await this.finishSyncLog(
        syncId,
        'failed',
        fetched,
        inserted,
        updated,
        quarantined,
        lastHttpStatus,
        msg,
      );
      return {
        syncId,
        sourceId: 'data_gov_in',
        syncStatus: 'failed',
        recordsFetched: fetched,
        recordsInserted: inserted,
        recordsUpdated: updated,
        recordsQuarantined: quarantined,
        errorSummary: msg,
      };
    }
  }

  async testDataGovInDatasetConnection(
    resourceId: string,
    apiKey: string,
  ): Promise<{
    connected: boolean;
    connectionStatus: DatasetConnectionStatus;
    httpStatus: number | null;
    datasetTitle: string | null;
    fields: DataGovFieldDescriptor[];
    recordCountSampled: number;
    errorDetails: string | null;
  }> {
    const source = await this.repo.getSourceById('data_gov_in');
    const compliance = source
      ? evaluateSourceCompliance(source, { mode: 'automated_sync' })
      : { allowed: false, reason: 'Source data_gov_in missing from opportunity_sources.' };

    if (!compliance.allowed) {
      const msg = compliance.reason ?? 'Blocked by compliance gate';
      await this.statsRepo.updateDatasetSyncStatus({
        resourceId,
        connectionStatus: 'error',
        lastHttpStatus: null,
        lastErrorDetails: msg,
      });
      return {
        connected: false,
        connectionStatus: 'error',
        httpStatus: null,
        datasetTitle: null,
        fields: [],
        recordCountSampled: 0,
        errorDetails: msg,
      };
    }

    try {
      const res = await fetchDataGovInResource({
        apiKey,
        resourceId,
        offset: 0,
        limit: 10,
        allowedDomains: source!.allowedDomains,
        rateLimitRpm: source!.rateLimitRpm,
      });

      await this.statsRepo.updateDatasetSyncStatus({
        resourceId,
        connectionStatus: 'connected',
        lastHttpStatus: res.httpStatus,
        datasetTitle: res.title ?? undefined,
        lastErrorDetails:
          res.records.length === 0 ? 'Connected, but API returned empty records array.' : null,
      });

      return {
        connected: true,
        connectionStatus: 'connected',
        httpStatus: res.httpStatus,
        datasetTitle: res.title,
        fields: res.fields,
        recordCountSampled: res.records.length,
        errorDetails: null,
      };
    } catch (err) {
      const mappedStatus: DatasetConnectionStatus =
        err instanceof DataGovApiError
          ? err.code === 'MISSING_CREDENTIALS'
            ? 'not_configured'
            : err.code === 'INVALID_CREDENTIALS'
              ? 'auth_error'
              : err.code === 'INVALID_RESOURCE_ID'
                ? 'invalid_resource'
                : err.code === 'RATE_LIMITED'
                  ? 'rate_limited'
                  : 'error'
          : 'error';
      const httpStatus = err instanceof DataGovApiError ? err.httpStatus : null;
      const errMsg = sanitizeApiErrorText(
        err instanceof Error ? err.message : 'Failed to test data.gov.in connection',
        apiKey,
      );

      await this.statsRepo.updateDatasetSyncStatus({
        resourceId,
        connectionStatus: mappedStatus,
        lastHttpStatus: httpStatus,
        lastErrorDetails: errMsg,
      });

      return {
        connected: false,
        connectionStatus: mappedStatus,
        httpStatus,
        datasetTitle: null,
        fields: [],
        recordCountSampled: 0,
        errorDetails: errMsg,
      };
    }
  }

  async syncHistoricalEducationDataset(input: {
    resourceId: string;
    apiKey: string;
    offset?: number;
    limit?: number;
    format?: 'json' | 'csv' | 'xml';
  }): Promise<{
    syncId: string;
    importId: string;
    resourceId: string;
    connectionStatus: DatasetConnectionStatus;
    httpStatus: number | null;
    classification: 'historical_education_statistics';
    totalRecordsRetrieved: number;
    recordsInserted: number;
    recordsUpdated: number;
    duplicateRecords: number;
    rejectedRecords: number;
    referenceVerification: PragatiReferenceCheckResult | null;
    errorDetails: string | null;
  }> {
    const knownMeta = KNOWN_DATA_GOV_DATASETS[input.resourceId];
    const defaultTitle =
      knownMeta?.title ?? `data.gov.in Historical Dataset (${input.resourceId})`;
    await this.statsRepo.ensureDatasetRegistered({
      resourceId: input.resourceId,
      datasetTitle: defaultTitle,
      officialDatasetUrl: knownMeta?.officialDatasetUrl ?? 'https://www.data.gov.in',
      originalSourceDoc:
        knownMeta ? `${knownMeta.originalSourceReference}, answered ${knownMeta.answeredOn}` : 'data.gov.in Open Government Data',
    });

    const syncRes = await this.db.query<{ sync_id: string }>(
      `INSERT INTO source_sync_logs (source_id, sync_status) VALUES ('data_gov_in', 'running') RETURNING sync_id`,
    );
    const syncId = syncRes.rows[0]!.sync_id;
    const importId = await this.statsRepo.startImportHistory(input.resourceId);

    const source = await this.repo.getSourceById('data_gov_in');
    const compliance = source
      ? evaluateSourceCompliance(source, { mode: 'automated_sync' })
      : { allowed: false, reason: 'Source data_gov_in missing.' };
    if (!compliance.allowed) {
      const msg = compliance.reason ?? 'Blocked by compliance gate.';
      await this.finishSyncLog(syncId, 'skipped_compliance_gate', 0, 0, 0, 0, null, msg);
      await this.statsRepo.finishImportHistory({
        importId,
        syncStatus: 'failed',
        httpStatus: null,
        totalRecordsRetrieved: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        duplicateRecords: 0,
        rejectedRecords: 0,
        rejectedDetails: [],
        referenceDiscrepancies: [],
        errorDetails: msg,
      });
      return {
        syncId,
        importId,
        resourceId: input.resourceId,
        connectionStatus: 'error',
        httpStatus: null,
        classification: 'historical_education_statistics',
        totalRecordsRetrieved: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        duplicateRecords: 0,
        rejectedRecords: 0,
        referenceVerification: null,
        errorDetails: msg,
      };
    }

    try {
      const pageLimit = Math.min(Math.max(input.limit ?? 10, 1), 100);
      let currentOffset = input.offset ?? 0;
      const allRecords: Record<string, unknown>[] = [];
      let latestFields: DataGovFieldDescriptor[] = [];
      let latestTitle: string | null = null;
      let latestPublisher: string | null = null;
      let latestPubDate: string | null = null;
      let lastHttp = 200;

      for (let page = 0; page < 10; page += 1) {
        const res = await fetchDataGovInResource({
          apiKey: input.apiKey,
          resourceId: input.resourceId,
          format: input.format ?? 'json',
          offset: currentOffset,
          limit: pageLimit,
          allowedDomains: source!.allowedDomains,
          rateLimitRpm: source!.rateLimitRpm,
        });
        lastHttp = res.httpStatus;
        if (res.fields.length > 0) latestFields = res.fields;
        if (!latestTitle && res.title) latestTitle = res.title;
        if (!latestPublisher && res.publisher) latestPublisher = res.publisher;
        if (!latestPubDate && res.publicationDate) latestPubDate = res.publicationDate;

        allRecords.push(...res.records);
        currentOffset += res.records.length;
        if (
          res.records.length < pageLimit ||
          (res.totalRecords !== null && currentOffset >= res.totalRecords)
        ) {
          break;
        }
      }

      const validMapped: PragatiStatMappedRecord[] = [];
      const rejectErrors: string[] = [];
      const seenYears = new Set<string>();
      let batchDuplicateCount = 0;

      for (const rec of allRecords) {
        const mapped = mapDataGovRecordToPragatiStat(rec, latestFields);
        if (mapped.ok) {
          if (seenYears.has(mapped.mapped.financialYear)) {
            batchDuplicateCount += 1;
            continue;
          }
          seenYears.add(mapped.mapped.financialYear);
          validMapped.push(mapped.mapped);
        } else {
          rejectErrors.push(mapped.error);
        }
      }

      const refCheck =
        validMapped.length > 0 ? verifyAgainstPragatiReference(validMapped) : null;
      const hasDiscrepancies = Boolean(refCheck && !refCheck.allMatched);

      const batchInputs: HistoricalEducationStatInput[] = validMapped.map((m) => ({
        sourceId: 'data_gov_in',
        resourceId: input.resourceId,
        datasetTitle: latestTitle ?? defaultTitle,
        publisher:
          latestPublisher ??
          'Rajya Sabha / All India Council for Technical Education (AICTE)',
        officialDatasetUrl:
          knownMeta?.officialDatasetUrl ?? 'https://www.data.gov.in',
        originalSourceDoc:
          knownMeta
            ? `${knownMeta.originalSourceReference}, answered on ${knownMeta.answeredOn}`
            : 'data.gov.in Official Dataset',
        originalSourceDocUrl: knownMeta?.originalSourceUrl ?? null,
        publicationDate: knownMeta?.publishedOn ?? latestPubDate ?? '2025-07-17',
        financialYear: m.financialYear,
        schemeName: 'AICTE Pragati Scholarship Scheme',
        degreeBeneficiaries: m.degreeBeneficiaries,
        degreeAmountCrore: m.degreeAmountCrore,
        diplomaBeneficiaries: m.diplomaBeneficiaries,
        diplomaAmountCrore: m.diplomaAmountCrore,
        verificationStatus: hasDiscrepancies ? 'discrepancy_flagged' : 'officially_verified',
        rawRecord: m.rawRecord,
      }));

      // Stored strictly in education_statistics (NEVER in active opportunities)
      const upsertRes = await this.statsRepo.upsertHistoricalStatsBatch(batchInputs);
      const totalDuplicates = upsertRes.duplicates + batchDuplicateCount;
      const errMsg = rejectErrors.length ? rejectErrors.slice(0, 5).join(' | ') : null;

      await this.statsRepo.updateDatasetSyncStatus({
        resourceId: input.resourceId,
        connectionStatus: 'connected',
        lastHttpStatus: lastHttp,
        totalRecordsRetrieved: allRecords.length,
        recordsInserted: upsertRes.inserted,
        recordsUpdated: upsertRes.updated,
        duplicateRecords: totalDuplicates,
        rejectedRecords: rejectErrors.length,
        lastErrorDetails: errMsg,
        markSuccessfulSync: true,
        datasetTitle: latestTitle ?? undefined,
      });

      await this.statsRepo.finishImportHistory({
        importId,
        syncStatus: rejectErrors.length > 0 ? 'partial_rejected' : 'succeeded',
        httpStatus: lastHttp,
        totalRecordsRetrieved: allRecords.length,
        recordsInserted: upsertRes.inserted,
        recordsUpdated: upsertRes.updated,
        duplicateRecords: totalDuplicates,
        rejectedRecords: rejectErrors.length,
        rejectedDetails: rejectErrors,
        referenceDiscrepancies: refCheck?.discrepancies ?? [],
        errorDetails: errMsg,
      });

      const logStatus: SyncRunSummary['syncStatus'] =
        rejectErrors.length > 0 ? 'partial_quarantined' : 'succeeded';
      await this.finishSyncLog(
        syncId,
        logStatus,
        allRecords.length,
        upsertRes.inserted,
        upsertRes.updated,
        rejectErrors.length,
        lastHttp,
        errMsg,
      );
      await this.db.query(
        'UPDATE opportunity_sources SET last_successful_sync = NOW(), updated_at = NOW() WHERE source_id = $1',
        ['data_gov_in'],
      );

      return {
        syncId,
        importId,
        resourceId: input.resourceId,
        connectionStatus: 'connected',
        httpStatus: lastHttp,
        classification: 'historical_education_statistics',
        totalRecordsRetrieved: allRecords.length,
        recordsInserted: upsertRes.inserted,
        recordsUpdated: upsertRes.updated,
        duplicateRecords: totalDuplicates,
        rejectedRecords: rejectErrors.length,
        referenceVerification: refCheck,
        errorDetails: errMsg,
      };
    } catch (err) {
      const mappedStatus: DatasetConnectionStatus =
        err instanceof DataGovApiError
          ? err.code === 'MISSING_CREDENTIALS'
            ? 'not_configured'
            : err.code === 'INVALID_CREDENTIALS'
              ? 'auth_error'
              : err.code === 'INVALID_RESOURCE_ID'
                ? 'invalid_resource'
                : err.code === 'RATE_LIMITED'
                  ? 'rate_limited'
                  : 'error'
          : 'error';
      const httpStatus = err instanceof DataGovApiError ? err.httpStatus : null;
      const errMsg = sanitizeApiErrorText(
        err instanceof Error ? err.message : 'Historical dataset sync failed',
        input.apiKey,
      );

      await this.statsRepo.updateDatasetSyncStatus({
        resourceId: input.resourceId,
        connectionStatus: mappedStatus,
        lastHttpStatus: httpStatus,
        lastErrorDetails: errMsg,
      });
      await this.statsRepo.finishImportHistory({
        importId,
        syncStatus: 'failed',
        httpStatus,
        totalRecordsRetrieved: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        duplicateRecords: 0,
        rejectedRecords: 0,
        rejectedDetails: [],
        referenceDiscrepancies: [],
        errorDetails: errMsg,
      });
      await this.finishSyncLog(syncId, 'failed', 0, 0, 0, 0, httpStatus, errMsg);

      return {
        syncId,
        importId,
        resourceId: input.resourceId,
        connectionStatus: mappedStatus,
        httpStatus,
        classification: 'historical_education_statistics',
        totalRecordsRetrieved: 0,
        recordsInserted: 0,
        recordsUpdated: 0,
        duplicateRecords: 0,
        rejectedRecords: 0,
        referenceVerification: null,
        errorDetails: errMsg,
      };
    }
  }

  private async finishSyncLog(
    syncId: string,
    syncStatus: SyncRunSummary['syncStatus'],
    fetched: number,
    inserted: number,
    updated: number,
    quarantined: number,
    httpStatus: number | null,
    errorSummary: string | null,
  ): Promise<void> {
    await this.db.query(
      `UPDATE source_sync_logs
       SET finished_at = NOW(),
           sync_status = $2,
           records_fetched = $3,
           records_inserted = $4,
           records_updated = $5,
           records_quarantined = $6,
           http_status = $7,
           error_summary = $8
       WHERE sync_id = $1`,
      [syncId, syncStatus, fetched, inserted, updated, quarantined, httpStatus, errorSummary],
    );
  }
}
