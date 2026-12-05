import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SqlDatabase } from '../db/database.js';
import type { CanonicalCategory, DraftOpportunityInput } from '../domain/contracts.js';
import { EducationStatisticsRepository } from '../repositories/educationStatisticsRepository.js';
import { OpportunityRepository, computeDedupeFingerprint } from '../repositories/opportunityRepository.js';

export type CsvDetectedSchema =
  | 'district_year_matrix_stats'
  | 'municipal_scheme_disbursement'
  | 'rajya_sabha_statistics'
  | 'opportunity_catalog_csv'
  | 'non_scholarship_dataset'
  | 'unknown';

export type CsvClassification =
  | 'historical_statistics'
  | 'live_opportunities'
  | 'mixed_stats_and_scheme_refs'
  | 'duplicate_dataset'
  | 'rejected_non_scholarship';

export interface CsvImportReport {
  importId: string;
  fileName: string;
  fileHash: string;
  detectedSchemaType: CsvDetectedSchema;
  classification: CsvClassification;
  status: 'succeeded' | 'partial_incomplete' | 'duplicate_skipped' | 'rejected_non_scholarship' | 'failed';
  detectedColumns: string[];
  fieldMapping: Record<string, string>;
  totalRows: number;
  insertedRows: number;
  updatedRows: number;
  duplicateRows: number;
  historicalStatRows: number;
  incompleteRows: number;
  quarantinedRows: number;
  warnings: string[];
  notes: string;
  importedAt: string;
}

/**
 * RFC-4180 compliant CSV parser handling `\r\n`, `\n`, `\r`-only lines, BOM, and quoted commas.
 */
export function parseRawCsvMatrix(rawContent: string): string[][] {
  const cleaned = rawContent.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') {
        i += 1;
      }
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

function normalizeHeaderName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseNumericSafe(val: string | undefined): number | null {
  if (!val) return null;
  const cleaned = val.replace(/[₹,\s]/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned.toLowerCase() === 'na' || cleaned.toLowerCase() === 'nil') {
    return null;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function classifyCsvDataset(
  fileName: string,
  matrix: string[][],
): {
  schemaType: CsvDetectedSchema;
  classification: CsvClassification;
  headers: string[];
  fieldMapping: Record<string, string>;
} {
  if (matrix.length < 2) {
    return {
      schemaType: 'unknown',
      classification: 'rejected_non_scholarship',
      headers: matrix[0] ?? [],
      fieldMapping: {},
    };
  }

  const row0 = matrix[0]!;
  const row1 = matrix[1]!;
  const row0Joined = row0.join(' ').toLowerCase();
  const row1Joined = row1.join(' ').toLowerCase();
  const lowerName = fileName.toLowerCase();

  // Reject unrelated commodity/AGMARKNET datasets cleanly
  if (row0Joined.includes('commodity') && row0Joined.includes('modal_x0020_price')) {
    return {
      schemaType: 'non_scholarship_dataset',
      classification: 'rejected_non_scholarship',
      headers: row0,
      fieldMapping: {},
    };
  }

  // Two-row merged district-year matrix (Post_Matric_Scholarship.csv, Vidyasiri.csv)
  if (
    (row0Joined.includes('sl no') && row0Joined.includes('year') && row1Joined.includes('district name')) ||
    (row1Joined.includes('total students') && row1Joined.includes('amount sanctioned'))
  ) {
    return {
      schemaType: 'district_year_matrix_stats',
      classification: 'historical_statistics',
      headers: row1.filter(Boolean),
      fieldMapping: {
        district: 'DISTRICT NAME',
        yearsHeader: 'Row[0] Year columns (2013-14 .. 2019-20)',
        beneficiaries: 'Total Students',
        amount: 'Amount Sanctioned ( Rs Lakhs)',
      },
    };
  }

  // Municipal ward disbursement (Total_Scholarships_0.csv)
  const normCols0 = row0.map(normalizeHeaderName);
  if (normCols0.includes('corporation') && normCols0.includes('ward') && normCols0.includes('scheme_name')) {
    return {
      schemaType: 'municipal_scheme_disbursement',
      classification: 'mixed_stats_and_scheme_refs',
      headers: row0.filter(Boolean),
      fieldMapping: {
        district: 'District',
        corporation: 'Corporation',
        ward: 'Ward',
        scheme: 'Scheme Name',
        amount: 'Total Scholarship Amount',
      },
    };
  }

  // Rajya Sabha statistical CSVs
  if (
    lowerName.startsWith('rs_session_') ||
    row0Joined.includes('aicte pragati') ||
    row0Joined.includes('nos for studying abroad') ||
    row0Joined.includes('scholarship amount for fresh and renewal') ||
    (normCols0.includes('category') && row0Joined.includes('2018-19')) ||
    (normCols0.includes('year') && normCols0.includes('amount_allocated'))
  ) {
    return {
      schemaType: 'rajya_sabha_statistics',
      classification: 'historical_statistics',
      headers: row0.filter(Boolean),
      fieldMapping: Object.fromEntries(row0.filter(Boolean).map((h) => [normalizeHeaderName(h), h])),
    };
  }

  // Generic live opportunity/scholarship catalog CSV
  const hasTitle = normCols0.some((c) => ['title', 'scheme_name', 'scholarship_name', 'name', 'scheme'].includes(c));
  const hasProvOrUrl = normCols0.some((c) =>
    ['provider', 'ministry', 'department', 'official_url', 'source_url', 'portal_url', 'url', 'state', 'benefit'].includes(c),
  );
  if (hasTitle && hasProvOrUrl) {
    return {
      schemaType: 'opportunity_catalog_csv',
      classification: 'live_opportunities',
      headers: row0.filter(Boolean),
      fieldMapping: Object.fromEntries(row0.filter(Boolean).map((h) => [normalizeHeaderName(h), h])),
    };
  }

  return {
    schemaType: 'unknown',
    classification: 'rejected_non_scholarship',
    headers: row0.filter(Boolean),
    fieldMapping: {},
  };
}

export class CsvDatasetImporter {
  private readonly oppRepo: OpportunityRepository;
  private readonly statsRepo: EducationStatisticsRepository;

  constructor(private readonly db: SqlDatabase) {
    this.oppRepo = new OpportunityRepository(db);
    this.statsRepo = new EducationStatisticsRepository(db);
  }

  static defaultDatasetDir(): string {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/datasets');
  }

  async importAllLocalDatasets(datasetDir = CsvDatasetImporter.defaultDatasetDir()): Promise<{
    totalFiles: number;
    reports: CsvImportReport[];
  }> {
    const entries = await fs.readdir(datasetDir, { withFileTypes: true }).catch(() => []);
    const csvFiles = entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.csv'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    const reports: CsvImportReport[] = [];
    for (const fileName of csvFiles) {
      const raw = await fs.readFile(path.join(datasetDir, fileName), 'utf8');
      const report = await this.importCsvContent(fileName, raw);
      reports.push(report);
    }

    return {
      totalFiles: csvFiles.length,
      reports,
    };
  }

  async importCsvContent(
    fileName: string,
    rawContent: string,
    options?: { allowDuplicateFileReplay?: boolean; sourceId?: string },
  ): Promise<CsvImportReport> {
    const fileHash = sha256Hex(rawContent.replace(/\r\n/g, '\n'));
    const matrix = parseRawCsvMatrix(rawContent);
    const detected = classifyCsvDataset(fileName, matrix);

    // Check idempotency by file_hash unless exact replay forced
    if (!options?.allowDuplicateFileReplay) {
      const prev = await this.db.query<{ import_id: string; file_name: string }>(
        `SELECT import_id, file_name
         FROM dataset_imports
         WHERE file_hash = $1 AND status IN ('succeeded', 'partial_incomplete')
         ORDER BY imported_at ASC
         LIMIT 1`,
        [fileHash],
      );
      if (prev.rows.length > 0) {
        const dupReport: CsvImportReport = {
          importId: crypto.randomUUID(),
          fileName,
          fileHash,
          detectedSchemaType: detected.schemaType,
          classification: 'duplicate_dataset',
          status: 'duplicate_skipped',
          detectedColumns: detected.headers,
          fieldMapping: detected.fieldMapping,
          totalRows: Math.max(0, matrix.length - 1),
          insertedRows: 0,
          updatedRows: 0,
          duplicateRows: Math.max(0, matrix.length - 1),
          historicalStatRows: 0,
          incompleteRows: 0,
          quarantinedRows: 0,
          warnings: [
            `Exact SHA-256 content match with previously imported file "${prev.rows[0]!.file_name}". Duplicate import skipped cleanly.`,
          ],
          notes: `Duplicate dataset skipped (matches import_id=${prev.rows[0]!.import_id}).`,
          importedAt: new Date().toISOString(),
        };
        await this.persistImportAudit(dupReport, options?.sourceId ?? null);
        return dupReport;
      }
    }

    if (detected.schemaType === 'non_scholarship_dataset' || detected.schemaType === 'unknown') {
      const rejectedReport: CsvImportReport = {
        importId: crypto.randomUUID(),
        fileName,
        fileHash,
        detectedSchemaType: detected.schemaType,
        classification: 'rejected_non_scholarship',
        status: 'rejected_non_scholarship',
        detectedColumns: detected.headers,
        fieldMapping: detected.fieldMapping,
        totalRows: Math.max(0, matrix.length - 1),
        insertedRows: 0,
        updatedRows: 0,
        duplicateRows: 0,
        historicalStatRows: 0,
        incompleteRows: 0,
        quarantinedRows: Math.max(0, matrix.length - 1),
        warnings: [
          `File "${fileName}" does not contain scholarship, welfare scheme, or education statistics columns.`,
        ],
        notes: 'Rejected safely without modifying live opportunity tables.',
        importedAt: new Date().toISOString(),
      };
      await this.persistImportAudit(rejectedReport, null);
      return rejectedReport;
    }

    const importId = crypto.randomUUID();
    const report: CsvImportReport = {
      importId,
      fileName,
      fileHash,
      detectedSchemaType: detected.schemaType,
      classification: detected.classification,
      status: 'succeeded',
      detectedColumns: detected.headers,
      fieldMapping: detected.fieldMapping,
      totalRows: 0,
      insertedRows: 0,
      updatedRows: 0,
      duplicateRows: 0,
      historicalStatRows: 0,
      incompleteRows: 0,
      quarantinedRows: 0,
      warnings: [],
      notes: '',
      importedAt: new Date().toISOString(),
    };

    if (detected.schemaType === 'district_year_matrix_stats') {
      await this.persistImportAudit(report, 'karnataka_ssp');
      await this.ingestDistrictYearMatrix(fileName, matrix, report);
    } else if (detected.schemaType === 'municipal_scheme_disbursement') {
      await this.persistImportAudit(report, 'navi_mumbai_mc');
      await this.ingestMunicipalDisbursement(fileName, matrix, report);
    } else if (detected.schemaType === 'rajya_sabha_statistics') {
      await this.persistImportAudit(report, 'data_gov_in');
      await this.ingestRajyaSabhaStats(fileName, matrix, report);
    } else if (detected.schemaType === 'opportunity_catalog_csv') {
      await this.persistImportAudit(report, options?.sourceId ?? 'nsp_india');
      await this.ingestCatalogOpportunityCsv(fileName, matrix, report, options?.sourceId);
    }

    if (report.incompleteRows > 0 && report.status === 'succeeded') {
      report.status = 'partial_incomplete';
    }
    await this.updateImportAudit(report);
    return report;
  }

  private async ingestDistrictYearMatrix(
    fileName: string,
    matrix: string[][],
    report: CsvImportReport,
  ): Promise<void> {
    const yearHeaderRow = matrix[0]!;
    const subHeaderRow = matrix[1]!;
    const datasetName = /vidyasiri/i.test(fileName)
      ? 'Karnataka Vidyasiri District-wise Scholarship Statistics (2013-14 to 2019-20)'
      : 'Karnataka Post-Matric Scholarship District-wise Statistics (2013-14 to 2019-20)';

    const yearCols: Array<{ year: string; studentsCol: number; amountCol: number }> = [];
    for (let c = 2; c < subHeaderRow.length; c += 2) {
      const yearLabel = (yearHeaderRow[c] || yearHeaderRow[c - 1] || '').trim();
      if (/^\d{4}-\d{2}/.test(yearLabel)) {
        yearCols.push({ year: yearLabel, studentsCol: c, amountCol: c + 1 });
      }
    }

    const dataRows = matrix.slice(2);
    report.totalRows = dataRows.length;

    await this.db.transaction(async (tx) => {
      for (const r of dataRows) {
        const districtName = (r[1] || '').trim() || (r[0] === '' ? 'Total (All Karnataka)' : 'UNKNOWN');
        const isSummary = districtName.toLowerCase().startsWith('total') || !r[0]?.trim();

        for (const yc of yearCols) {
          const students = parseNumericSafe(r[yc.studentsCol]);
          const amountLakhs = parseNumericSafe(r[yc.amountCol]);
          const rowHash = sha256Hex(
            `district_matrix|${datasetName}|${districtName}|${yc.year}|${students ?? ''}|${amountLakhs ?? ''}`,
          );
          const ins = await tx.query<{ record_id: string }>(
            `INSERT INTO historical_csv_statistics (
               import_id, source_id, dataset_name, file_name, metric_category,
               state_name, district_name, academic_year, level_or_scheme,
               beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
             ) VALUES ($1, 'karnataka_ssp', $2, $3, 'district_sanction_statistics',
               'Karnataka', $4, $5, $6, $7, $8, 'INR Lakhs', $9, $10, $11::jsonb)
             ON CONFLICT (row_hash) DO NOTHING
             RETURNING record_id`,
            [
              report.importId,
              datasetName,
              fileName,
              districtName,
              yc.year,
              /vidyasiri/i.test(fileName) ? 'Vidyasiri Scholarship' : 'Post-Matric Scholarship',
              students !== null ? Math.round(students) : null,
              amountLakhs,
              isSummary,
              rowHash,
              JSON.stringify({ slNo: r[0] ?? null, districtName, year: yc.year, students, amountLakhs }),
            ],
          );
          if (ins.rows.length > 0) report.historicalStatRows += 1;
          else report.duplicateRows += 1;
        }
      }
    });

    report.notes = `Imported ${report.historicalStatRows} district-year statistical points into historical_csv_statistics (${yearCols.length} years x ${dataRows.length} district rows), strictly segregated from live opportunities.`;
  }

  private async ingestMunicipalDisbursement(
    fileName: string,
    matrix: string[][],
    report: CsvImportReport,
  ): Promise<void> {
    const dataRows = matrix.slice(1);
    report.totalRows = dataRows.length;
    const distinctSchemes = new Map<string, { district: string; corporation: string; totalAmountInr: number; wardCount: number }>();

    await this.db.transaction(async (tx) => {
      for (const r of dataRows) {
        const district = r[1] ?? 'Thane';
        const corporation = r[2] ?? 'Navi Mumbai Municipal Corporation';
        const ward = r[3] ?? 'Unknown';
        const schemeName = (r[4] ?? '').replace(/\s+/g, ' ').trim();
        const amountInr = parseNumericSafe(r[5]);
        if (!schemeName) {
          report.quarantinedRows += 1;
          continue;
        }

        const existingScheme = distinctSchemes.get(schemeName) ?? {
          district,
          corporation,
          totalAmountInr: 0,
          wardCount: 0,
        };
        existingScheme.totalAmountInr += amountInr ?? 0;
        existingScheme.wardCount += 1;
        distinctSchemes.set(schemeName, existingScheme);

        const rowHash = sha256Hex(`municipal|${district}|${corporation}|${ward}|${schemeName}|${amountInr ?? 0}`);
        const ins = await tx.query<{ record_id: string }>(
          `INSERT INTO historical_csv_statistics (
             import_id, source_id, dataset_name, file_name, metric_category,
             state_name, district_name, academic_year, level_or_scheme,
             beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
           ) VALUES ($1, 'navi_mumbai_mc', 'Navi Mumbai Municipal Corporation Ward Scholarship Disbursement', $2, 'municipal_disbursement',
             'Maharashtra', $3, 'Municipal Reporting Period', $4, NULL, $5, 'INR', FALSE, $6, $7::jsonb)
           ON CONFLICT (row_hash) DO NOTHING
           RETURNING record_id`,
          [
            report.importId,
            fileName,
            `${district} — ${ward}`,
            schemeName,
            amountInr,
            rowHash,
            JSON.stringify({ district, corporation, ward, schemeName, amountInr }),
          ],
        );
        if (ins.rows.length > 0) report.historicalStatRows += 1;
        else report.duplicateRows += 1;
      }
    });

    // Also register each distinct municipal welfare scheme transparently as awaiting_verification (incomplete portal schedule)
    for (const [schemeName, info] of distinctSchemes.entries()) {
      const extKey = `nmmc_csv_${sha256Hex(schemeName).slice(0, 12)}`;
      const draft: DraftOpportunityInput = {
        externalSourceKey: extKey,
        sourceId: 'navi_mumbai_mc',
        title: `${schemeName} (${info.corporation})`,
        provider: `${info.corporation}, ${info.district}`,
        sector: 'government',
        category: 'financial_assistance',
        scholarshipSubCategory: 'state_welfare',
        academicYear: '2025-26',
        applicationStatus: 'information_incomplete',
        dataCompletenessScore: 60,
        regionCode: 'IN-MH',
        geographicScopeType: 'district',
        geographicScope: {
          countryCode: 'IN',
          stateCode: 'IN-MH',
          district: info.district,
          label: `${info.corporation}, ${info.district}, Maharashtra`,
        },
        targetRoles: ['student'],
        eligibleGroups: ['Municipal resident students (Navi Mumbai)', `Documented across ${info.wardCount} wards`],
        whoCanApply: {
          en: `Municipal welfare scheme recorded in ${info.corporation} disbursement CSV (${info.district}). Live application dates, income ceiling, and official ward form must be checked on nmmc.gov.in.`,
        },
        summary: `Identified from verified open-data municipal CSV (${fileName}; total historical ward disbursement ₹${Math.round(info.totalAmountInr).toLocaleString('en-IN')}). Preserved as awaiting human verification due to missing live portal schedule.`,
        benefitSummary: `Municipal grant tracked across ${info.wardCount} NMMC wards (verify current per-student award at Ward Office / nmmc.gov.in)`,
        benefitAmountText: 'Check Municipal Notification',
        canonicalSourceUrl: 'https://www.nmmc.gov.in',
        applicationUrl: 'https://www.nmmc.gov.in',
        integrationMode: 'guided_portal',
        allowedGenders: [],
        allowedCategories: [],
        courseTypes: [],
        simpleSteps: [],
        commonQuestions: [],
        steps: [
          'Contact respective NMMC Ward Education/Welfare Office or visit www.nmmc.gov.in.',
          'Submit school/college bonafide and ward residence verification during active municipal cycle.',
        ],
        eligibilityRule: {
          type: 'rule',
          id: `${extKey}_reg`,
          field: 'regionCode',
          operator: 'eq',
          value: 'IN-MH',
          label: 'Resident/student under Maharashtra municipal jurisdiction (IN-MH)',
          isHardRequirement: true,
        },
        ruleSourceCitation: `Municipal CSV import (${fileName}) — awaiting live schedule verification`,
        educationLevels: ['high_school', 'undergraduate'],
        requiredDocuments: [
          { docType: 'residency_proof', label: 'Navi Mumbai Ward Residence Proof', mandatory: true, maxAgeDays: 365 },
          { docType: 'enrollment_proof', label: 'School / College Bonafide Certificate', mandatory: true, maxAgeDays: 365 },
        ],
        cycleLabel: 'Municipal Annual Cycle (Incomplete Schedule — Verify on nmmc.gov.in)',
        opensAtIso: null,
        deadlineAtIso: null,
        isRolling: false,
        provenance: {
          connectorId: 'csv_importer_municipal',
          sourceType: 'state_govt',
          sourceRecordId: extKey,
          fetchedAt: Date.now(),
          verifiedBy: 'automated_schema_check',
          termsRespected: true,
        },
      };

      const outcome = await this.oppRepo.upsertIngestedDraft(draft, {
        mode: 'manual_document_import',
        actorId: `csv_importer:${fileName}`,
      });
      if (outcome.action === 'inserted') report.insertedRows += 1;
      else if (outcome.action === 'updated') report.updatedRows += 1;
      else report.duplicateRows += 1;
      report.incompleteRows += 1;

      await this.recordQualityIssue(
        'opportunity',
        outcome.opportunityId,
        'warning',
        'CSV_MUNICIPAL_SCHEDULE_INCOMPLETE',
        `Imported from "${fileName}" — missing current opening/closing deadline and exact per-applicant benefit cap; kept in awaiting_verification.`,
      );
    }

    report.notes = `Imported ${report.historicalStatRows} ward disbursement stats and ${distinctSchemes.size} municipal scheme references (awaiting portal schedule verification).`;
  }

  private async ingestRajyaSabhaStats(
    fileName: string,
    matrix: string[][],
    report: CsvImportReport,
  ): Promise<void> {
    const headers = matrix[0]!;
    const rows = matrix.slice(1);
    report.totalRows = rows.length;
    const joinedHeaders = headers.join(' ').toLowerCase();

    // Detect if RS_Session_267_AU_3577_A_to_D.csv (AICTE Pragati official stats -> sync to education_statistics too!)
    const isPragatiOfficial =
      joinedHeaders.includes('aicte pragati scholarship scheme (degree)') &&
      joinedHeaders.includes('aicte pragati scholarship scheme (diploma)');

    await this.db.transaction(async (tx) => {
      if (joinedHeaders.includes('category') && headers.some((h) => /^\d{4}-\d{2}/.test(h))) {
        // Wide year matrix (RS_Session_256_AU_928_2_A_and_B.i.csv)
        for (const r of rows) {
          const schemeComp = r[0] ?? 'Unknown Component';
          for (let col = 1; col < headers.length; col += 1) {
            const yr = headers[col] ?? '';
            const val = parseNumericSafe(r[col]);
            const rowHash = sha256Hex(`rs256|${fileName}|${schemeComp}|${yr}|${val ?? ''}`);
            const ins = await tx.query<{ record_id: string }>(
              `INSERT INTO historical_csv_statistics (
                 import_id, source_id, dataset_name, file_name, metric_category,
                 state_name, academic_year, level_or_scheme,
                 beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
               ) VALUES ($1, 'data_gov_in', $2, $3, 'rajya_sabha_parliamentary_data',
                 'All India', $4, $5, NULL, $6, 'INR Lakhs / Reported Metric', FALSE, $7, $8::jsonb)
               ON CONFLICT (row_hash) DO NOTHING
               RETURNING record_id`,
              [
                report.importId,
                'Rajya Sabha Session 256 AU 928 — Fellowship & Top Class SC Expenditure',
                fileName,
                yr,
                schemeComp,
                val,
                rowHash,
                JSON.stringify({ component: schemeComp, year: yr, value: val }),
              ],
            );
            if (ins.rows.length > 0) report.historicalStatRows += 1;
            else report.duplicateRows += 1;
          }
        }
      } else if (joinedHeaders.includes('level of study')) {
        // RS_Session_262_AU_2107_A_and_B.csv — scholarship slab amounts per level of study
        for (const r of rows) {
          const level = r[1] ?? r[0] ?? 'Unknown';
          const amt = parseNumericSafe(r[2] ?? r[1]);
          const rowHash = sha256Hex(`rs262|${fileName}|${level}|${amt ?? ''}`);
          const ins = await tx.query<{ record_id: string }>(
            `INSERT INTO historical_csv_statistics (
               import_id, source_id, dataset_name, file_name, metric_category,
               state_name, academic_year, level_or_scheme,
               beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
             ) VALUES ($1, 'data_gov_in', $2, $3, 'rajya_sabha_rate_schedule',
               'All India', '2023-24', $4, NULL, $5, 'INR / annum', FALSE, $6, $7::jsonb)
             ON CONFLICT (row_hash) DO NOTHING
             RETURNING record_id`,
            [
              report.importId,
              'Rajya Sabha Session 262 AU 2107 — Annual Scholarship Rates by Study Level',
              fileName,
              level,
              amt,
              rowHash,
              JSON.stringify({ slNo: r[0], levelOfStudy: level, annualAmountInr: amt }),
            ],
          );
          if (ins.rows.length > 0) report.historicalStatRows += 1;
          else report.duplicateRows += 1;
        }
      } else {
        // Row-per-year Rajya Sabha tables (265 AU 769, 267 AU 3007 NOS, 267 AU 3577 Pragati)
        for (const r of rows) {
          const yearOrLabel = (r[0] ?? '').trim();
          const isSummary = yearOrLabel.toLowerCase() === 'total';
          if (joinedHeaders.includes('nos for studying abroad')) {
            const sc = parseNumericSafe(r[1]) ?? 0;
            const ntdnt = parseNumericSafe(r[2]) ?? 0;
            const st = parseNumericSafe(r[3]) ?? 0;
            const rowHash = sha256Hex(`rs267_nos|${fileName}|${yearOrLabel}|${sc}|${ntdnt}|${st}`);
            const ins = await tx.query<{ record_id: string }>(
              `INSERT INTO historical_csv_statistics (
                 import_id, source_id, dataset_name, file_name, metric_category,
                 state_name, academic_year, level_or_scheme,
                 beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
               ) VALUES ($1, 'data_gov_in', $2, $3, 'rajya_sabha_overseas_beneficiaries',
                 'All India', $4, 'National Overseas Scholarship (SC + ST + NT/DNT)',
                 $5, NULL, 'Beneficiaries Count', $6, $7, $8::jsonb)
               ON CONFLICT (row_hash) DO NOTHING
               RETURNING record_id`,
              [
                report.importId,
                'Rajya Sabha Session 267 AU 3007 — National Overseas Scholarship Beneficiaries',
                fileName,
                yearOrLabel,
                Math.round(sc + ntdnt + st),
                isSummary,
                rowHash,
                JSON.stringify({ year: yearOrLabel, sc, ntDnt: ntdnt, st }),
              ],
            );
            if (ins.rows.length > 0) report.historicalStatRows += 1;
            else report.duplicateRows += 1;
          } else if (isPragatiOfficial) {
            const degBen = parseNumericSafe(r[1]) ?? 0;
            const degCr = parseNumericSafe(r[2]) ?? 0;
            const dipBen = parseNumericSafe(r[3]) ?? 0;
            const dipCr = parseNumericSafe(r[4]) ?? 0;
            const rowHash = sha256Hex(`rs267_pragati|${yearOrLabel}|${degBen}|${degCr}|${dipBen}|${dipCr}`);
            const ins = await tx.query<{ record_id: string }>(
              `INSERT INTO historical_csv_statistics (
                 import_id, source_id, dataset_name, file_name, metric_category,
                 state_name, academic_year, level_or_scheme,
                 beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
               ) VALUES ($1, 'data_gov_in', $2, $3, 'rajya_sabha_pragati_beneficiaries',
                 'All India', $4, 'AICTE Pragati Scholarship Scheme (Degree + Diploma)',
                 $5, $6, 'INR Crores', FALSE, $7, $8::jsonb)
               ON CONFLICT (row_hash) DO NOTHING
               RETURNING record_id`,
              [
                report.importId,
                'Rajya Sabha Session 267 AU 3577 — AICTE Pragati Beneficiaries & Release',
                fileName,
                yearOrLabel,
                Math.round(degBen + dipBen),
                Number((degCr + dipCr).toFixed(2)),
                rowHash,
                JSON.stringify({ year: yearOrLabel, degBen, degCr, dipBen, dipCr }),
              ],
            );
            if (ins.rows.length > 0) report.historicalStatRows += 1;
            else report.duplicateRows += 1;
          } else {
            // Budget allocation e.g. RS_Session_265_AU_769_C.csv
            const amt = parseNumericSafe(r[1]);
            const rowHash = sha256Hex(`rs_generic|${fileName}|${yearOrLabel}|${amt ?? ''}`);
            const ins = await tx.query<{ record_id: string }>(
              `INSERT INTO historical_csv_statistics (
                 import_id, source_id, dataset_name, file_name, metric_category,
                 state_name, academic_year, level_or_scheme,
                 beneficiaries_count, amount_value, amount_unit, is_summary_row, row_hash, raw_row
               ) VALUES ($1, 'data_gov_in', $2, $3, 'rajya_sabha_allocation',
                 'All India', $4, $5, NULL, $6, 'INR Crores (Reported Allocation)', $7, $8, $9::jsonb)
               ON CONFLICT (row_hash) DO NOTHING
               RETURNING record_id`,
              [
                report.importId,
                `Rajya Sabha Parliamentary Dataset (${fileName})`,
                fileName,
                yearOrLabel,
                headers[1] ?? 'Amount Allocated',
                amt,
                isSummary,
                rowHash,
                JSON.stringify(Object.fromEntries(headers.map((h, idx) => [h, r[idx] ?? null]))),
              ],
            );
            if (ins.rows.length > 0) report.historicalStatRows += 1;
            else report.duplicateRows += 1;
          }
        }
      }
    });

    // If Pragati CSV, also ensure `education_statistics` table has baseline seeded records without overwriting API sync
    if (isPragatiOfficial) {
      const statInputs = rows
        .map((r) => {
          const fy = (r[0] ?? '').trim();
          if (!/^\d{4}-\d{2}$/.test(fy)) return null;
          return {
            sourceId: 'data_gov_in',
            resourceId: 'a689cec4-0da9-4af1-bf3d-928837bdf640',
            datasetTitle:
              'Year-wise Number of Beneficiaries and Amount Released in Respect of the AICTE Pragati Scholarship Scheme (Degree) for Girl Students from 2021-22 to 2023-24',
            publisher: 'All India Council for Technical Education (AICTE) — Rajya Sabha CSV Import',
            officialDatasetUrl:
              'https://www.data.gov.in/resource/year-wise-number-beneficiaries-and-amount-released-respect-aicte-pragati-scholarship',
            originalSourceDoc: 'Rajya Sabha Unstarred Question No. 3577, answered 2 April 2025.',
            publicationDate: '2025-04-02',
            financialYear: fy,
            schemeName: 'AICTE Pragati Scholarship Scheme',
            degreeBeneficiaries: Math.round(parseNumericSafe(r[1]) ?? 0),
            degreeAmountCrore: parseNumericSafe(r[2]) ?? 0,
            diplomaBeneficiaries: Math.round(parseNumericSafe(r[3]) ?? 0),
            diplomaAmountCrore: parseNumericSafe(r[4]) ?? 0,
            verificationStatus: 'officially_verified' as const,
            rawRecord: { csvFileName: fileName, row: r },
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (statInputs.length > 0) {
        await this.statsRepo.upsertHistoricalStatsBatch(statInputs);
      }
    }

    report.notes = `Imported ${report.historicalStatRows} Rajya Sabha statistical records from ${fileName}.`;
  }

  private async ingestCatalogOpportunityCsv(
    fileName: string,
    matrix: string[][],
    report: CsvImportReport,
    sourceOverride?: string,
  ): Promise<void> {
    const rawHeaders = matrix[0]!;
    const normHeaders = rawHeaders.map(normalizeHeaderName);
    const dataRows = matrix.slice(1);
    report.totalRows = dataRows.length;

    const findCol = (candidates: string[]) => normHeaders.findIndex((h) => candidates.includes(h));
    const idxTitle = findCol(['title', 'scheme_name', 'scholarship_name', 'name', 'scheme']);
    const idxProv = findCol(['provider', 'ministry', 'department', 'organisation', 'organization']);
    const idxUrl = findCol(['official_url', 'source_url', 'portal_url', 'url', 'website']);
    const idxBenefit = findCol(['benefit', 'benefit_amount', 'amount', 'award', 'scholarship_amount']);
    const idxIncome = findCol(['income_limit', 'max_income', 'max_family_income_inr', 'annual_income_limit']);
    const idxRegion = findCol(['region_code', 'state', 'region', 'location']);
    const idxLevel = findCol(['education_level', 'level', 'level_of_study', 'class']);
    const idxDeadline = findCol(['deadline', 'closing_date', 'last_date']);
    const idxYear = findCol(['academic_year', 'year']);
    const idxCategory = findCol(['category', 'sector']);

    for (let i = 0; i < dataRows.length; i += 1) {
      const row = dataRows[i]!;
      const title = idxTitle >= 0 ? (row[idxTitle] ?? '').trim() : '';
      if (!title || title.length < 3) {
        report.quarantinedRows += 1;
        report.warnings.push(`Row ${i + 2}: missing scheme title; quarantined.`);
        continue;
      }

      const provider = (idxProv >= 0 ? row[idxProv] : '')?.trim() || 'Official Government / Institutional Portal';
      const sourceUrl = (idxUrl >= 0 ? row[idxUrl] : '')?.trim() || 'https://scholarships.gov.in';
      const regionRaw = (idxRegion >= 0 ? row[idxRegion] : '')?.trim() || 'IN';
      const regionCode = /^[A-Z]{2}(-[A-Z]{2,3})?$/i.test(regionRaw) ? regionRaw.toUpperCase() : 'IN';
      const maxIncome = idxIncome >= 0 ? parseNumericSafe(row[idxIncome]) : null;
      const benefitAmtText = (idxBenefit >= 0 ? row[idxBenefit] : '')?.trim() || null;
      const parsedBenefitNum = benefitAmtText ? parseNumericSafe(benefitAmtText) : null;
      const academicYear = (idxYear >= 0 ? row[idxYear] : '')?.trim() || '2025-26';
      const rawDeadline = idxDeadline >= 0 ? (row[idxDeadline] ?? '').trim() : '';
      const parsedDeadlineIso = rawDeadline && !Number.isNaN(Date.parse(rawDeadline)) ? new Date(rawDeadline).toISOString() : null;
      const levelRaw = (idxLevel >= 0 ? row[idxLevel] : '')?.trim().toLowerCase() || '';

      const missingCount = [!idxProv || !row[idxProv], !idxUrl || !row[idxUrl], !benefitAmtText, !parsedDeadlineIso].filter(Boolean).length;
      if (missingCount > 0) report.incompleteRows += 1;

      const sourceId = sourceOverride ?? (sourceUrl.includes('data.gov.in') ? 'data_gov_in' : 'nsp_india');
      const dedupeKey = computeDedupeFingerprint(provider, title, regionCode);
      const category: CanonicalCategory =
        idxCategory >= 0 && /private/i.test(row[idxCategory] ?? '') ? 'private_scholarship' : 'scholarship';

      const draft: DraftOpportunityInput = {
        externalSourceKey: `csv_${dedupeKey}`,
        sourceId,
        title,
        provider,
        sector: category === 'private_scholarship' ? 'private' : 'government',
        category,
        scholarshipSubCategory: 'ug_merit',
        academicYear,
        applicationStatus: missingCount > 0 ? 'information_incomplete' : 'verify_portal',
        dataCompletenessScore: Math.max(45, 100 - missingCount * 12),
        regionCode,
        geographicScopeType: regionCode === 'IN' ? 'national' : 'state',
        targetRoles: ['student'],
        eligibleGroups: ['Check official scheme rules'],
        whoCanApply: {
          en: `Imported from "${fileName}". Verify current eligibility and deadlines at ${sourceUrl}.`,
        },
        summary: `CSV-ingested scheme (${provider}). Preserved in awaiting_verification queue until reviewer confirms official portal guidelines.`,
        benefitSummary: benefitAmtText || 'Benefit details incomplete — check official source portal',
        benefitAmountText: benefitAmtText,
        awardAmountMinInr: parsedBenefitNum !== null ? Math.round(parsedBenefitNum) : null,
        awardAmountMaxInr: parsedBenefitNum !== null ? Math.round(parsedBenefitNum) : null,
        maxFamilyIncomeInr: maxIncome !== null ? Math.round(maxIncome) : null,
        canonicalSourceUrl: /^https:\/\//i.test(sourceUrl) ? sourceUrl : 'https://scholarships.gov.in',
        applicationUrl: /^https:\/\//i.test(sourceUrl) ? sourceUrl : 'https://scholarships.gov.in',
        integrationMode: 'guided_portal',
        allowedGenders: [],
        allowedCategories: [],
        courseTypes: [],
        simpleSteps: [],
        commonQuestions: [],
        steps: ['Review eligibility and portal guidelines on the linked official website before applying.'],
        eligibilityRule: maxIncome
          ? {
              type: 'rule',
              id: `csv_inc_${i}`,
              field: 'annualHouseholdIncomeInr',
              operator: 'lte',
              value: Math.round(maxIncome),
              label: `Annual family income <= ₹${Math.round(maxIncome).toLocaleString('en-IN')}`,
              isHardRequirement: true,
            }
          : {
              type: 'rule',
              id: `csv_reg_${i}`,
              field: 'regionCode',
              operator: 'exists',
              label: `Verify portal residency criteria (${regionCode})`,
              isHardRequirement: false,
            },
        ruleSourceCitation: `CSV import (${fileName}) row ${i + 2}`,
        educationLevels: levelRaw ? [levelRaw] : [],
        requiredDocuments: [
          { docType: 'identity_proof', label: 'Aadhaar / Official Identity Proof', mandatory: true, maxAgeDays: null },
        ],
        cycleLabel: parsedDeadlineIso ? `Closing ${rawDeadline}` : 'Verify cycle dates on official portal',
        deadlineAtIso: parsedDeadlineIso,
        isRolling: false,
        provenance: {
          connectorId: 'csv_importer_catalog',
          sourceType: 'central_govt',
          sourceRecordId: `row_${i + 2}`,
          fetchedAt: Date.now(),
          verifiedBy: 'automated_schema_check',
          termsRespected: true,
        },
      };

      try {
        const outcome = await this.oppRepo.upsertIngestedDraft(draft, {
          mode: 'manual_document_import',
          actorId: `csv_importer:${fileName}`,
        });
        if (outcome.action === 'inserted') report.insertedRows += 1;
        else if (outcome.action === 'updated') report.updatedRows += 1;
        else report.duplicateRows += 1;

        if (missingCount > 0) {
          await this.recordQualityIssue(
            'opportunity',
            outcome.opportunityId,
            'warning',
            'CSV_FIELDS_INCOMPLETE',
            `Imported from "${fileName}" row ${i + 2} with ${missingCount} missing metadata fields (kept safely as information_incomplete).`,
          );
        }
      } catch (err) {
        report.quarantinedRows += 1;
        report.warnings.push(`Row ${i + 2} ("${title}") quarantined: ${err instanceof Error ? err.message : 'validation error'}`);
      }
    }

    report.notes = `Processed ${report.totalRows} catalog rows from ${fileName}: ${report.insertedRows} inserted, ${report.updatedRows} updated, ${report.duplicateRows} duplicates, ${report.incompleteRows} incomplete preserved.`;
  }

  private async persistImportAudit(report: CsvImportReport, sourceId: string | null): Promise<void> {
    await this.db.query(
      `INSERT INTO dataset_imports (
         import_id, file_name, file_hash, detected_schema_type, classification,
         source_id, detected_columns, field_mapping, total_rows, inserted_rows,
         updated_rows, duplicate_rows, historical_stat_rows, quarantined_rows,
         incomplete_rows, status, import_report
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb,
         $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb
       )`,
      [
        report.importId,
        report.fileName,
        report.fileHash,
        report.detectedSchemaType,
        report.classification,
        sourceId,
        JSON.stringify(report.detectedColumns),
        JSON.stringify(report.fieldMapping),
        report.totalRows,
        report.insertedRows,
        report.updatedRows,
        report.duplicateRows,
        report.historicalStatRows,
        report.quarantinedRows,
        report.incompleteRows,
        report.status,
        JSON.stringify(report),
      ],
    );
  }

  private async updateImportAudit(report: CsvImportReport): Promise<void> {
    await this.db.query(
      `UPDATE dataset_imports
       SET total_rows = $2,
           inserted_rows = $3,
           updated_rows = $4,
           duplicate_rows = $5,
           historical_stat_rows = $6,
           quarantined_rows = $7,
           incomplete_rows = $8,
           status = $9,
           import_report = $10::jsonb
       WHERE import_id = $1`,
      [
        report.importId,
        report.totalRows,
        report.insertedRows,
        report.updatedRows,
        report.duplicateRows,
        report.historicalStatRows,
        report.quarantinedRows,
        report.incompleteRows,
        report.status,
        JSON.stringify(report),
      ],
    );
  }

  private async recordQualityIssue(
    entityType: 'opportunity' | 'source' | 'csv_import',
    entityId: string,
    severity: 'critical' | 'warning' | 'info',
    issueCode: string,
    description: string,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO data_quality_issues (entity_type, entity_id, severity, issue_code, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (entity_type, entity_id, issue_code)
       DO UPDATE SET severity = EXCLUDED.severity, description = EXCLUDED.description, resolved = FALSE, resolved_at = NULL`,
      [entityType, entityId, severity, issueCode, description],
    );
  }
}
