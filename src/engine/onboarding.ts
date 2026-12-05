import type { DocumentReadinessStatus, StudentOnboardingProfileDTO } from '../agents/remoteCatalogClient';
import type { ProfileAttribute } from '../domain/schemas';

export interface OnboardingDraft {
  // Step 1 — Basic Details
  fullName: string;
  dateOfBirth: string;
  age: number | null;
  stateCode: string;
  district: string;
  preferredLanguage: 'en' | 'ta' | 'hi';
  email: string;
  contactPhone: string;
  gender: string;
  // Step 2 — Education
  educationLevel: string;
  institutionName: string;
  courseType: string;
  courseName: string;
  academicYear: string;
  boardOrUniversity: string;
  academicScorePercent: number | null;
  // Step 3 — Family & Financial Eligibility
  familyIncomeRange: string;
  annualHouseholdIncomeInr: number | null;
  familyCircumstances: string[];
  socialCategory: string;
  disabilityStatus: boolean | null;
  disabilityPercent: number | null;
  // Step 4 — Student Goals
  scholarshipInterests: string[];
  // Step 5 — Document Readiness
  documentReadiness: Record<string, DocumentReadinessStatus>;
  // Step 6 — Consent
  consentGranted: boolean;
  dataProcessingConsent: boolean;
  aiAssistanceConsent: boolean;
  documentProcessingConsent: boolean;
  guardianConsentGranted: boolean;
  guardianRelation: 'parent' | 'legal_guardian' | 'institution_warden' | '';
}

export const INDIAN_STATE_OPTIONS = [
  { code: 'IN-TN', label: 'Tamil Nadu' },
  { code: 'IN-KA', label: 'Karnataka' },
  { code: 'IN-KL', label: 'Kerala' },
  { code: 'IN-MH', label: 'Maharashtra' },
  { code: 'IN-AP', label: 'Andhra Pradesh' },
  { code: 'IN-TG', label: 'Telangana' },
  { code: 'IN-UP', label: 'Uttar Pradesh' },
  { code: 'IN-BR', label: 'Bihar' },
  { code: 'IN-WB', label: 'West Bengal' },
  { code: 'IN-OR', label: 'Odisha' },
  { code: 'IN-RJ', label: 'Rajasthan' },
  { code: 'IN-MP', label: 'Madhya Pradesh' },
  { code: 'IN-GJ', label: 'Gujarat' },
  { code: 'IN-AS', label: 'Assam & North East' },
  { code: 'IN-DL', label: 'Delhi NCR' },
  { code: 'IN', label: 'Other Indian State / UT' },
] as const;

export const EDUCATION_LEVEL_OPTIONS = [
  { value: 'school_pre_matric', label: 'School (Class 1–10 / Pre-Matric)' },
  { value: 'class_11_12', label: 'Higher Secondary (Class 11–12 / Post-Matric)' },
  { value: 'diploma', label: 'Polytechnic / ITI / Diploma' },
  { value: 'undergraduate', label: 'Undergraduate (B.Sc / B.A / B.Com / B.E / B.Tech / MBBS)' },
  { value: 'postgraduate', label: 'Postgraduate (M.Sc / M.A / M.Tech / MBA / MD)' },
  { value: 'phd_research', label: 'PhD / Doctoral / Research Fellowship' },
] as const;

export const COURSE_STREAM_OPTIONS = [
  { value: 'engineering', label: 'Engineering & Technology' },
  { value: 'medical', label: 'Medical & Allied Health' },
  { value: 'arts_science', label: 'Arts, Science & Commerce' },
  { value: 'research', label: 'Pure Sciences & Research' },
  { value: 'vocational_skill', label: 'Skill Development / Vocational' },
  { value: 'school', label: 'School Curriculum' },
] as const;

export const INCOME_BRACKET_OPTIONS = [
  { value: 'below_1_lakh', label: 'Below ₹1,00,000 / year', approxInr: 90000 },
  { value: '1_to_2_5_lakh', label: '₹1,00,000 – ₹2,50,000 / year', approxInr: 200000 },
  { value: '2_5_to_5_lakh', label: '₹2,50,000 – ₹5,00,000 / year', approxInr: 400000 },
  { value: '5_to_8_lakh', label: '₹5,00,000 – ₹8,00,000 / year', approxInr: 650000 },
  { value: 'above_8_lakh', label: 'Above ₹8,00,000 / year (Merit Schemes)', approxInr: 950000 },
] as const;

export const FAMILY_CIRCUMSTANCE_OPTIONS = [
  { id: 'first_graduate', label: 'First-generation graduate in family' },
  { id: 'govt_school_alumni', label: 'Studied in Government / Corporation school' },
  { id: 'single_parent', label: 'Single-parent household' },
  { id: 'rural_household', label: 'Rural or agricultural household' },
  { id: 'orphan_or_defense_ward', label: 'Orphan or Armed Forces / Police ward' },
  { id: 'girl_child', label: 'Girl-child / Women empowerment track' },
] as const;

export const STUDENT_GOAL_OPTIONS = [
  { id: 'higher_education', label: 'Higher Education', desc: 'UG/PG merit & need-based scholarships' },
  { id: 'engineering', label: 'Engineering', desc: 'AICTE Pragati, Saksham, Swanath & STEM grants' },
  { id: 'medical', label: 'Medical', desc: 'Medical & allied health financial aid' },
  { id: 'arts_and_science', label: 'Arts & Science', desc: 'Central Sector, UGC & State Arts/Science aid' },
  { id: 'research', label: 'Research', desc: 'UGC NET/JRF, INSPIRE, ICMR & CSIR fellowships' },
  { id: 'skill_development', label: 'Skill Development', desc: 'PMKVY, NAPS apprenticeships & vocational stipends' },
  { id: 'entrepreneurship', label: 'Entrepreneurship', desc: 'Startup India, PMEGP & student innovation grants' },
  { id: 'employment', label: 'Employment', desc: 'Internships, fellowships & career bridge programs' },
] as const;

export const DOCUMENT_READINESS_ITEMS = [
  {
    docType: 'income_certificate',
    label: 'Income Certificate',
    whyNeeded: 'Verifies household income eligibility for need-based & EWS schemes (valid typically 1 year).',
  },
  {
    docType: 'caste_or_category_certificate',
    label: 'Community Certificate (where applicable)',
    whyNeeded: 'Needed only if applying for SC/ST/OBC/MBC state or central scholarship tracks.',
  },
  {
    docType: 'academic_transcript',
    label: 'Academic Certificates / Mark Sheets',
    whyNeeded: 'Confirms enrollment, academic promotion, and merit marks criteria.',
  },
  {
    docType: 'identity_proof',
    label: 'Identity Documents (where required)',
    whyNeeded: 'Official portal identity verification (masked/encrypted strictly on official portals).',
  },
  {
    docType: 'bank_passbook',
    label: 'Bank Documentation (where required by official scheme)',
    whyNeeded: 'Direct Benefit Transfer (DBT) disbursement directly into student bank account on NSP/State portals.',
  },
] as const;

export function deriveAgeFromDob(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const mDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age >= 5 && age <= 100 ? age : null;
}

export function buildOnboardingDraft(
  remote: StudentOnboardingProfileDTO | null,
  attributes: ProfileAttribute[],
  fallbackEmail?: string | null,
  fallbackName?: string | null,
): OnboardingDraft {
  const attrMap = new Map(attributes.map((a) => [a.key, a.value]));
  const strAttr = (k: string): string => {
    const v = attrMap.get(k);
    return typeof v === 'string' ? v : '';
  };
  const numAttr = (k: string): number | null => {
    const v = attrMap.get(k);
    return typeof v === 'number' ? v : null;
  };
  const boolAttr = (k: string): boolean | null => {
    const v = attrMap.get(k);
    return typeof v === 'boolean' ? v : null;
  };

  const dob = remote?.dateOfBirth ?? strAttr('dateOfBirth');
  const computedAge = remote?.age ?? numAttr('age') ?? (dob ? deriveAgeFromDob(dob) : null);

  return {
    fullName: remote?.fullName ?? (strAttr('fullName') || fallbackName || ''),
    dateOfBirth: dob,
    age: computedAge,
    stateCode: remote?.stateCode ?? strAttr('regionCode'),
    district: remote?.district ?? strAttr('district'),
    preferredLanguage: remote?.preferredLanguage ?? 'en',
    email: remote?.email ?? (strAttr('email') || fallbackEmail || ''),
    contactPhone: remote?.contactPhone ?? '',
    gender: remote?.gender ?? strAttr('gender'),
    educationLevel: remote?.educationLevel ?? strAttr('educationLevel'),
    institutionName: remote?.institutionName ?? strAttr('institutionName'),
    courseType: remote?.courseType ?? strAttr('courseType'),
    courseName: remote?.courseName ?? strAttr('courseName'),
    academicYear: remote?.academicYear ?? strAttr('academicYear'),
    boardOrUniversity: remote?.boardOrUniversity ?? strAttr('boardOrUniversity'),
    academicScorePercent: remote?.academicScorePercent ?? numAttr('academicScorePercent'),
    familyIncomeRange: remote?.familyIncomeRange ?? strAttr('familyIncomeRange'),
    annualHouseholdIncomeInr: remote?.annualHouseholdIncomeInr ?? numAttr('annualHouseholdIncomeInr'),
    familyCircumstances: remote?.familyCircumstances ?? remote?.eligibilityCategories ?? [],
    socialCategory: remote?.socialCategory ?? strAttr('socialCategory'),
    disabilityStatus: remote?.disabilityStatus ?? boolAttr('hasDisabilityCertificate'),
    disabilityPercent: remote?.disabilityPercent ?? numAttr('disabilityPercent'),
    scholarshipInterests: remote?.scholarshipInterests ?? [],
    documentReadiness: remote?.documentReadiness ?? {},
    consentGranted: Boolean(remote?.consentGranted),
    dataProcessingConsent: Boolean(remote?.dataProcessingConsent ?? remote?.consentGranted),
    aiAssistanceConsent: Boolean(remote?.aiAssistanceConsent),
    documentProcessingConsent: Boolean(remote?.documentProcessingConsent),
    guardianConsentGranted: Boolean(remote?.guardianConsentGranted),
    guardianRelation: remote?.guardianRelation ?? '',
  };
}

export function computeOnboardingCompletionPercent(draft: OnboardingDraft): number {
  let score = 0;
  if (draft.fullName.trim()) score += 5;
  if (draft.dateOfBirth.trim() || draft.age !== null) score += 5;
  if (draft.stateCode.trim()) score += 5;
  if (draft.district.trim()) score += 3;
  if (draft.preferredLanguage) score += 2;

  if (draft.educationLevel.trim()) score += 8;
  if (draft.institutionName.trim()) score += 5;
  if (draft.courseType.trim() || draft.courseName.trim()) score += 6;
  if (draft.academicYear.trim()) score += 3;
  if (draft.boardOrUniversity.trim() || draft.academicScorePercent !== null) score += 3;

  if (draft.familyIncomeRange.trim() || draft.annualHouseholdIncomeInr !== null) score += 10;
  if (
    draft.familyCircumstances.length > 0 ||
    draft.socialCategory.trim()
  ) {
    score += 10;
  }

  if (draft.scholarshipInterests.length > 0) score += 15;
  if (Object.keys(draft.documentReadiness).length > 0) score += 10;

  const effectiveAge = draft.age ?? deriveAgeFromDob(draft.dateOfBirth);
  const isMinor = effectiveAge !== null && effectiveAge < 18;
  const legalOk = draft.consentGranted && draft.dataProcessingConsent;
  const minorOk = !isMinor || draft.guardianConsentGranted;
  if (legalOk && minorOk) score += 10;

  return Math.min(100, Math.max(0, score));
}

export function validateOnboardingStep(step: number, draft: OnboardingDraft): string | null {
  if (step === 1) {
    if (draft.fullName.trim().length < 2) {
      return 'Please enter your full name (at least 2 characters).';
    }
    if (!draft.dateOfBirth && draft.age === null) {
      return 'Please provide your date of birth so age-specific scholarship rules match accurately.';
    }
    if (!draft.stateCode.trim()) {
      return 'Please select your domicile state/UT to match state-level schemes.';
    }
    if (draft.contactPhone.trim() && !/^\+?[0-9\s-]{8,18}$/.test(draft.contactPhone.trim())) {
      return 'Please enter a valid 8–18 digit phone number or leave Contact Phone blank.';
    }
  }
  if (step === 2) {
    if (!draft.educationLevel.trim()) {
      return 'Please select your current education level.';
    }
    if (!draft.institutionName.trim()) {
      return 'Please enter your current school, college, or university name.';
    }
    if (
      draft.academicScorePercent !== null &&
      (draft.academicScorePercent < 0 || draft.academicScorePercent > 100)
    ) {
      return 'Academic examination score must be between 0% and 100%.';
    }
  }
  if (step === 3) {
    if (!draft.familyIncomeRange && draft.annualHouseholdIncomeInr === null) {
      return 'Please select an applicable family income bracket so eligible schemes can be matched.';
    }
    if (!draft.consentGranted || !draft.dataProcessingConsent) {
      return 'Please enable data-processing consent below before saving family income, category, or voluntary disability details.';
    }
    const effectiveAge = draft.age ?? deriveAgeFromDob(draft.dateOfBirth);
    if (effectiveAge !== null && effectiveAge < 18 && !draft.guardianConsentGranted) {
      return 'Guardian consent is required for students under 18 before saving family or financial eligibility details.';
    }
  }
  if (step === 4) {
    if (draft.scholarshipInterests.length === 0) {
      return 'Please select at least one student goal so we can prioritize relevant opportunities.';
    }
  }
  if (step === 6) {
    if (!draft.consentGranted || !draft.dataProcessingConsent) {
      return 'Privacy Policy & Data Processing consent are required to activate personalized recommendations.';
    }
    const effectiveAge = draft.age ?? deriveAgeFromDob(draft.dateOfBirth);
    if (effectiveAge !== null && effectiveAge < 18 && !draft.guardianConsentGranted) {
      return 'Parental or legal guardian consent is required for users under 18.';
    }
  }
  return null;
}
