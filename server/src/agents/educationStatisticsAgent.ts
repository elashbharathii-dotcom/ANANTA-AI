import type { SqlDatabase } from '../db/database.js';

export interface EducationStatsQueryResult {
  answered: boolean;
  answer: string;
  disclaimer: string;
  yearsReferenced: string[];
  citations: Array<{
    resourceId: string;
    datasetTitle: string;
    officialDatasetUrl: string;
    originalSourceDoc: string;
    originalSourceDocUrl: string | null;
  }>;
  records: Array<{
    financialYear: string;
    degreeBeneficiaries: number;
    degreeAmountCrore: number;
    diplomaBeneficiaries: number;
    diplomaAmountCrore: number;
  }>;
}

const HISTORICAL_DISCLAIMER =
  'Historical government statistical record only — this is NOT an active scholarship application form or current eligibility guarantee.';

export class EducationStatisticsIntelligenceAgent {
  constructor(private readonly db: SqlDatabase) {}

  async answerQuestion(question: string): Promise<EducationStatsQueryResult> {
    const res = await this.db.query<{
      resource_id: string;
      dataset_title: string;
      official_dataset_url: string;
      original_source_doc: string;
      original_source_doc_url: string | null;
      financial_year: string;
      degree_beneficiaries: number;
      degree_amount_crore: string | number;
      diploma_beneficiaries: number;
      diploma_amount_crore: string | number;
    }>(
      `SELECT resource_id, dataset_title, official_dataset_url, original_source_doc,
              original_source_doc_url, financial_year, degree_beneficiaries,
              degree_amount_crore, diploma_beneficiaries, diploma_amount_crore
       FROM education_statistics
       ORDER BY financial_year ASC`,
    );

    if (res.rows.length === 0) {
      return {
        answered: false,
        answer:
          'No historical education statistics have been synced into the database yet. Run a dataset sync first in the Admin Data Intelligence Centre.',
        disclaimer: HISTORICAL_DISCLAIMER,
        yearsReferenced: [],
        citations: [],
        records: [],
      };
    }

    const normalizedRows = res.rows.map((r) => ({
      resourceId: r.resource_id,
      datasetTitle: r.dataset_title,
      officialDatasetUrl: r.official_dataset_url,
      originalSourceDoc: r.original_source_doc,
      originalSourceDocUrl: r.original_source_doc_url,
      financialYear: r.financial_year,
      degreeBeneficiaries: Number(r.degree_beneficiaries),
      degreeAmountCrore: Number(r.degree_amount_crore),
      diplomaBeneficiaries: Number(r.diploma_beneficiaries),
      diplomaAmountCrore: Number(r.diploma_amount_crore),
    }));

    const firstMeta = normalizedRows[0]!;
    const citations = [
      {
        resourceId: firstMeta.resourceId,
        datasetTitle: firstMeta.datasetTitle,
        officialDatasetUrl: firstMeta.officialDatasetUrl,
        originalSourceDoc: firstMeta.originalSourceDoc,
        originalSourceDocUrl: firstMeta.originalSourceDocUrl,
      },
    ];

    const q = question.toLowerCase();
    const yearMatches = normalizedRows.filter((r) => q.includes(r.financialYear.toLowerCase()));

    // Comparison / trend query (e.g., "change between 2021-22 and 2023-24")
    if (
      (q.includes('change') || q.includes('compare') || q.includes('growth') || q.includes('trend') || q.includes('between')) &&
      normalizedRows.length >= 2
    ) {
      const startRow = yearMatches.length >= 2 ? yearMatches[0]! : normalizedRows[0]!;
      const endRow =
        yearMatches.length >= 2
          ? yearMatches[yearMatches.length - 1]!
          : normalizedRows[normalizedRows.length - 1]!;

      const degDiff = endRow.degreeBeneficiaries - startRow.degreeBeneficiaries;
      const degPct =
        startRow.degreeBeneficiaries > 0
          ? ((degDiff / startRow.degreeBeneficiaries) * 100).toFixed(2)
          : '0.00';
      const dipDiff = endRow.diplomaBeneficiaries - startRow.diplomaBeneficiaries;
      const dipPct =
        startRow.diplomaBeneficiaries > 0
          ? ((dipDiff / startRow.diplomaBeneficiaries) * 100).toFixed(2)
          : '0.00';

      return {
        answered: true,
        answer: `Between ${startRow.financialYear} and ${endRow.financialYear}, AICTE Pragati Degree beneficiaries changed from ${startRow.degreeBeneficiaries} to ${endRow.degreeBeneficiaries} (+${degDiff}, +${degPct}%) and Diploma beneficiaries changed from ${startRow.diplomaBeneficiaries} to ${endRow.diplomaBeneficiaries} (+${dipDiff}, +${dipPct}%).`,
        disclaimer: HISTORICAL_DISCLAIMER,
        yearsReferenced: [startRow.financialYear, endRow.financialYear],
        citations,
        records: [startRow, endRow].map((r) => ({
          financialYear: r.financialYear,
          degreeBeneficiaries: r.degreeBeneficiaries,
          degreeAmountCrore: r.degreeAmountCrore,
          diplomaBeneficiaries: r.diplomaBeneficiaries,
          diplomaAmountCrore: r.diplomaAmountCrore,
        })),
      };
    }

    // Year-specific query (e.g., "How many students received AICTE Pragati scholarships in 2023-24?")
    if (yearMatches.length === 1) {
      const target = yearMatches[0]!;
      const totalStudents = target.degreeBeneficiaries + target.diplomaBeneficiaries;
      if (q.includes('amount') || q.includes('released') || q.includes('crore')) {
        return {
          answered: true,
          answer: `In ${target.financialYear}, AICTE Pragati Scholarship amount released was ${target.degreeAmountCrore.toFixed(2)} crore for Degree (${target.degreeBeneficiaries} beneficiaries) and ${target.diplomaAmountCrore.toFixed(2)} crore for Diploma (${target.diplomaBeneficiaries} beneficiaries).`,
          disclaimer: HISTORICAL_DISCLAIMER,
          yearsReferenced: [target.financialYear],
          citations,
          records: [
            {
              financialYear: target.financialYear,
              degreeBeneficiaries: target.degreeBeneficiaries,
              degreeAmountCrore: target.degreeAmountCrore,
              diplomaBeneficiaries: target.diplomaBeneficiaries,
              diplomaAmountCrore: target.diplomaAmountCrore,
            },
          ],
        };
      }

      return {
        answered: true,
        answer: `In ${target.financialYear}, ${totalStudents} total students received AICTE Pragati scholarships (${target.degreeBeneficiaries} Degree beneficiaries with Rs. ${target.degreeAmountCrore.toFixed(2)} crore released, and ${target.diplomaBeneficiaries} Diploma beneficiaries with Rs. ${target.diplomaAmountCrore.toFixed(2)} crore released).`,
        disclaimer: HISTORICAL_DISCLAIMER,
        yearsReferenced: [target.financialYear],
        citations,
        records: [
          {
            financialYear: target.financialYear,
            degreeBeneficiaries: target.degreeBeneficiaries,
            degreeAmountCrore: target.degreeAmountCrore,
            diplomaBeneficiaries: target.diplomaBeneficiaries,
            diplomaAmountCrore: target.diplomaAmountCrore,
          },
        ],
      };
    }

    // Aggregate query across all recorded years (e.g., "How much was released for degree scholarships?")
    const totalDegAmount = normalizedRows.reduce((s, r) => s + r.degreeAmountCrore, 0);
    const totalDegBen = normalizedRows.reduce((s, r) => s + r.degreeBeneficiaries, 0);
    const breakdown = normalizedRows
      .map(
        (r) =>
          `${r.financialYear}: Degree ${r.degreeBeneficiaries} students / Rs. ${r.degreeAmountCrore.toFixed(2)} cr; Diploma ${r.diplomaBeneficiaries} students / Rs. ${r.diplomaAmountCrore.toFixed(2)} cr`,
      )
      .join('; ');

    return {
      answered: true,
      answer: `Across ${normalizedRows.map((r) => r.financialYear).join(', ')}, total AICTE Pragati Degree scholarship funding released was Rs. ${totalDegAmount.toFixed(2)} crore covering ${totalDegBen} beneficiaries. Breakdown — ${breakdown}.`,
      disclaimer: HISTORICAL_DISCLAIMER,
      yearsReferenced: normalizedRows.map((r) => r.financialYear),
      citations,
      records: normalizedRows.map((r) => ({
        financialYear: r.financialYear,
        degreeBeneficiaries: r.degreeBeneficiaries,
        degreeAmountCrore: r.degreeAmountCrore,
        diplomaBeneficiaries: r.diplomaBeneficiaries,
        diplomaAmountCrore: r.diplomaAmountCrore,
      })),
    };
  }
}
