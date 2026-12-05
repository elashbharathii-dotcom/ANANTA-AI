import type { OpportunityAssessment } from './continuity';
import type { ProfileMap } from './eligibility';

export interface RecommendedScholarshipItem {
  assessment: OpportunityAssessment;
  recommendationScore: number;
  fitReasons: string[];
  eligibilityClassification: 'Eligible' | 'Potentially eligible — more information required' | 'Not eligible';
}

/**
 * Deterministic Personalized Scholarship Recommendation Engine.
 * Ranks opportunities strictly from verified eligibility evaluation, income fit,
 * academic threshold fit, domicile match, deadline urgency, document readiness,
 * and saved preference signals — never opaque fabricated percentages.
 */
export function rankRecommendedScholarships(input: {
  assessments: OpportunityAssessment[];
  profileMap: ProfileMap;
  savedIds: Set<string>;
}): RecommendedScholarshipItem[] {
  const hasRealCatalog = input.assessments.some((a) => !a.opportunity.isSampleFixture);

  const candidates = input.assessments.filter((a) => {
    if (hasRealCatalog && a.opportunity.isSampleFixture) return false;
    return a.eligibility.status !== 'not_eligible';
  });

  const rawRegion = input.profileMap.regionCode?.value;
  const userRegion = typeof rawRegion === 'string' ? rawRegion : null;
  const rawIncome = input.profileMap.annualHouseholdIncomeInr?.value;
  const userIncome = typeof rawIncome === 'number' ? rawIncome : null;
  const rawMarks = input.profileMap.academicScorePercent?.value;
  const userMarks = typeof rawMarks === 'number' ? rawMarks : null;
  const rawEdu = input.profileMap.educationLevel?.value;
  const userEdu = typeof rawEdu === 'string' ? rawEdu : null;
  const rawCourse = input.profileMap.courseType?.value;
  const userCourse = typeof rawCourse === 'string' ? rawCourse : null;

  return candidates
    .map((a) => {
      const opp = a.opportunity;
      let score = 0;
      const fitReasons: string[] = [];

      if (opp.verificationStatus === 'officially_verified') {
        score += 20;
        fitReasons.push('Officially verified scheme source');
      }

      if (a.eligibility.status === 'eligible') {
        score += 50;
        fitReasons.push('Verified all hard eligibility rules');
      } else {
        score += 22;
        fitReasons.push('Potentially eligible — complete missing profile criteria to confirm');
      }

      if (userRegion && opp.regionCode === userRegion) {
        score += 14;
        fitReasons.push(`Matches your state/region (${userRegion})`);
      } else if (opp.regionCode === 'IN') {
        score += 6;
      }

      if (userIncome !== null && opp.maxFamilyIncomeInr != null && userIncome <= opp.maxFamilyIncomeInr) {
        score += 12;
        fitReasons.push(`Family income within ₹${opp.maxFamilyIncomeInr.toLocaleString('en-IN')} ceiling`);
      }

      if (userMarks !== null && opp.minMarksPercent != null && userMarks >= opp.minMarksPercent) {
        score += 12;
        fitReasons.push(`Academic marks (${userMarks}%) meet >= ${opp.minMarksPercent}% threshold`);
      }

      if (userEdu && opp.educationLevels?.includes(userEdu)) {
        score += 10;
        fitReasons.push(`Fits ${userEdu} study level`);
      }

      if (userCourse && opp.courseTypes?.includes(userCourse)) {
        score += 10;
        fitReasons.push(`Matches ${userCourse.replace(/_/g, ' ')} course stream`);
      }

      if (a.documents.ready) {
        score += 10;
        fitReasons.push('All mandatory documents present in Vault');
      } else {
        fitReasons.push(`${a.documents.missingMandatoryCount} mandatory document(s) needed`);
      }

      if (a.daysUntilDeadline !== null && a.daysUntilDeadline >= 0 && a.daysUntilDeadline <= 21) {
        score += 12;
        fitReasons.push(`Urgent: ${a.daysUntilDeadline} day(s) remaining`);
      }

      if (input.savedIds.has(opp.id)) {
        score += 6;
        fitReasons.push('Saved in your shortlist');
      }

      const eligibilityClassification: RecommendedScholarshipItem['eligibilityClassification'] =
        a.eligibility.status === 'eligible'
          ? 'Eligible'
          : a.eligibility.status === 'possibly_eligible'
            ? 'Potentially eligible — more information required'
            : 'Not eligible';

      return {
        assessment: a,
        recommendationScore: score,
        fitReasons: Array.from(new Set(fitReasons)),
        eligibilityClassification,
      };
    })
    .sort((x, y) => y.recommendationScore - x.recommendationScore);
}
