import type { SqlDatabase } from '../db/database.js';
import type { DraftOpportunityInput } from '../domain/contracts.js';
import { EducationStatisticsRepository } from '../repositories/educationStatisticsRepository.js';
import { computeContentHash, OpportunityRepository } from '../repositories/opportunityRepository.js';
import { ALL_STATES_AND_UT_SCHOLARSHIPS } from './catalogAllStatesAndUTs.js';
import { ADDITIONAL_VERIFIED_SCHOLARSHIPS, EXPANDED_REGIONAL_SCHOLARSHIPS } from './catalogAdditionalVerifiedSchemes.js';
import { CENTRAL_AND_MINISTRY_SCHOLARSHIPS } from './catalogCentralAndMinistries.js';
import { INTERNSHIP_AND_BENEFIT_SCHEMES } from './catalogInternshipsAndBenefits.js';
import { PRIVATE_FOUNDATION_SCHOLARSHIPS } from './catalogPrivateFoundations.js';
import { STAGE3_NATIONAL_SCHOLARSHIPS } from './catalogStage3NationalExpansion.js';
import { MASSIVE_NATIONAL_EXPANSION_SCHEMES } from './catalogMassiveNationalExpansion.js';
import { STAGE4_EXPANSION_SCHOLARSHIPS } from './catalogStage4Expansion.js';
import { COMPREHENSIVE_INDIA_SCHOLARSHIP_SEEDS } from './comprehensiveScholarships.js';

/**
 * Officially curated scholarship & scheme baseline catalog grounded in official government
 * and foundation guidelines (NSP, AICTE, UGC, Govt of Tamil Nadu, Reliance Foundation).
 *
 * Strictly distinct from `education_statistics` historical records and client `sample_fixture` records.
 * Where annual opening/closing windows change each cycle, `deadlineAtIso` is omitted (`null`)
 * and cycle guidance directs the user to verify current dates on the official portal.
 */
export const VERIFIED_SCHOLARSHIP_SEEDS: DraftOpportunityInput[] = [
  {
    externalSourceKey: 'nsp_csss_college_university_2025',
    sourceId: 'nsp_india',
    title: 'PM-USP Central Sector Scheme of Scholarship for College and University Students (CSSS)',
    simpleTitle: {
      en: 'PM-USP Central Sector College & University Scholarship (NSP)',
      ta: 'PM-USP மத்திய அரசின் கல்லூரி & பல்கலைக்கழகத் திறன் உதவித்தொகை (NSP)',
    },
    provider: 'Department of Higher Education, Ministry of Education (NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: {
      countryCode: 'IN',
      stateCode: null,
      district: null,
      label: 'All India (National Scholarship Portal)',
    },
    targetRoles: ['student'],
    eligibleGroups: ['Class 12 >= 80th percentile', 'Regular UG/PG students', 'Income <= ₹4.5L'],
    whoCanApply: {
      en: 'Meritorious students above the 80th percentile in Class XII Board Exams (no gap year) pursuing regular full-time UG/PG/professional degree courses with gross annual family income up to ₹4.5 Lakh.',
      ta: '12-ஆம் வகுப்புத் தேர்வில் 80-ஆவது சதவீதத்திற்கு மேல் பெற்ற, குடும்ப ஆண்டு வருமானம் ₹4.5 லட்சத்திற்குள் உள்ள நேரடி பட்டப்படிப்பு மாணவர்கள்.',
    },
    summary:
      'PM-USP Central Sector Scheme of Scholarship (CSSS) administered by the Department of Higher Education, Ministry of Education via National Scholarship Portal (scholarships.gov.in). Awards up to 82,000 fresh scholarships annually for regular degree/PG students above the 80th Class 12 percentile.',
    simpleSummary: {
      en: 'PM-USP merit scholarship on NSP for top Class 12 performers enrolled in regular degree courses.',
      ta: 'நிரந்தர பட்டப்படிப்பில் சேர்ந்துள்ள தகுதியான 12-ஆம் வகுப்பு மாணவர்களுக்கான தேசிய உதவித்தொகை.',
    },
    benefitSummary: '₹12,000/year during first 3 years of UG (₹1,000/mo x 10 mo); ₹20,000/year at PG/4th-5th year',
    benefitAmountText: '₹12,000 – ₹20,000 / year',
    awardAmountMinInr: 12000,
    awardAmountMaxInr: 20000,
    maxFamilyIncomeInr: 450000,
    minMarksPercent: 80,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['undergraduate', 'postgraduate', 'engineering', 'medical', 'arts_science'],
    educationLevels: ['undergraduate', 'postgraduate'],
    canonicalSourceUrl: 'https://scholarships.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: {
      schemeCode: 'PM_USP_CSSS',
      portalName: 'National Scholarship Portal (scholarships.gov.in)',
      termsAllowAutomation: false,
      declarations: [
        'I passed Class XII without taking a gap year, am enrolled in a regular full-time course (not distance/correspondence), and am not receiving any other central/state scholarship.',
        'I understand ANANTA AI prepares my details and documents only; I will personally complete OTR FaceAuth, OTP verification, and final submission on scholarships.gov.in.',
      ],
      fields: [
        { fieldKey: 'fullName', label: 'Applicant Full Name (as per Class X/XII & Aadhaar)', profileKey: 'fullName', fieldType: 'text', required: true, sensitive: false },
        { fieldKey: 'dateOfBirth', label: 'Date of Birth (Class X Certificate)', profileKey: 'dateOfBirth', fieldType: 'date', required: true, sensitive: false },
        { fieldKey: 'otrId', label: 'NSP 14-Digit One Time Registration (OTR) ID', profileKey: 'otrId', fieldType: 'text', pattern: '^[A-Za-z0-9-]{8,24}$', required: true, sensitive: true },
        { fieldKey: 'regionCode', label: 'Domicile State / UT Code (e.g. IN-TN)', profileKey: 'regionCode', fieldType: 'text', required: true, sensitive: false },
        { fieldKey: 'educationLevel', label: 'Regular Full-Time Degree Level', profileKey: 'educationLevel', fieldType: 'select', options: ['undergraduate', 'postgraduate'], required: true, sensitive: false },
        { fieldKey: 'courseOrStream', label: 'Course / Stream (Regular UG/PG/Professional)', profileKey: 'courseType', fieldType: 'text', required: true, sensitive: false },
        { fieldKey: 'institutionName', label: 'Recognized College / University Name', profileKey: 'institutionName', fieldType: 'text', required: true, sensitive: false },
        { fieldKey: 'academicScorePercent', label: 'Class XII Qualifying Score (>= 80%)', profileKey: 'academicScorePercent', fieldType: 'number', required: true, sensitive: false },
        { fieldKey: 'annualHouseholdIncomeInr', label: 'Annual Family Income in INR (<= 450000)', profileKey: 'annualHouseholdIncomeInr', fieldType: 'number', required: true, sensitive: true },
        { fieldKey: 'bankPassbookReady', label: 'NPCI / Aadhaar-Seeded Bank Account Ready', profileKey: 'bankPassbookReady', fieldType: 'boolean', required: true, sensitive: true },
      ],
    },
    steps: [
      'Register on scholarships.gov.in (One Time Registration) or via NSP OTR App using mobile OTP + Aadhaar/EID to get your Reference Number.',
      'Complete eKYC Face Authentication using the official NSP OTR App & AadhaarFaceRD mobile apps to generate your 14-digit OTR ID.',
      'Log in at scholarships.gov.in with your 14-digit OTR ID & password, select "Apply Fresh" -> "PM-USP Central Sector Scheme of Scholarship (DoHE)".',
      'Enter Class XII board roll number, college bonafide details, revenue-officer Income Certificate details, and Aadhaar-seeded bank passbook.',
      'Upload mandatory certificates, verify all fields yourself, and click Final Submit on scholarships.gov.in to obtain your NSP Application ID.',
      'Coordinate with your College/University Institute Nodal Officer (INO) for online bonafide & State Nodal Officer (SNO) verification before DBT payout.',
    ],
    simpleSteps: [
      { en: 'Generate 14-digit OTR via Aadhaar FaceAuth on scholarships.gov.in & NSP OTR App.' },
      { en: 'Select PM-USP CSSS under Apply Fresh, upload Class 12 & Income certificates, submit, and record your NSP Application ID.' },
    ],
    commonQuestions: [
      {
        q: { en: 'Does NSP offer a direct auto-submit API for ANANTA AI?' },
        a: { en: 'No. NSP restricts automated third-party submissions and mandates applicant 14-digit OTR Login + AadhaarFaceRD Face Authentication directly on scholarships.gov.in.' },
      },
      {
        q: { en: 'Can students enrolled via distance/correspondence mode apply?' },
        a: { en: 'No. Only regular full-time courses in recognized colleges/universities without a Class 12 gap year are eligible.' },
      },
    ],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'csss_edu', field: 'educationLevel', operator: 'in', value: ['undergraduate', 'postgraduate'], label: 'Enrolled in regular full-time UG or PG degree', isHardRequirement: true },
        { type: 'rule', id: 'csss_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 450000, label: 'Gross annual family income <= ₹4,50,000', isHardRequirement: true },
        { type: 'rule', id: 'csss_marks', field: 'academicScorePercent', operator: 'gte', value: 80, label: 'Class 12 qualifying score >= 80th percentile (~80%)', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'Department of Higher Education PM-USP CSSS Guidelines (education.gov.in & scholarships.gov.in)',
    maxAnnualIncomeInr: 450000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar Card & 14-Digit NSP OTR Verification', mandatory: true, maxAgeDays: null },
      { docType: 'academic_transcript', label: 'Class XII Marksheet (>= 80th Percentile) & Class X DOB Certificate', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Family Income Certificate (<= ₹4.5L, Competent Authority)', mandatory: true, maxAgeDays: 365 },
      { docType: 'enrollment_proof', label: 'Institute Bonafide Student Certificate / Admission Proof', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded / NPCI-Linked Bank Account Passbook', mandatory: true, maxAgeDays: null },
      { docType: 'caste_or_category_certificate', label: 'Community / Caste Certificate (SC/ST/OBC, if applicable)', mandatory: false, maxAgeDays: null },
      { docType: 'disability_certificate', label: 'UDID / Disability Certificate (PwD >= 40%, if applicable)', mandatory: false, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP Academic Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'nsp_csss_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'aicte_pragati_degree_2025',
    sourceId: 'aicte_india',
    title: 'AICTE Pragati Scholarship Scheme for Girl Students (Degree)',
    simpleTitle: {
      en: 'AICTE Pragati Scholarship for Girl Students (Technical Degree)',
      ta: 'AICTE பிரகதி மாணவிகளுக்கான தொழில்நுட்பக் கல்வி உதவித்தொகை',
    },
    provider: 'All India Council for Technical Education (AICTE via NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (AICTE Approved Institutions)' },
    targetRoles: ['student'],
    eligibleGroups: ['Girl students', 'AICTE 1st Year / Lateral 2nd Year Degree', 'Family income < ₹8L'],
    whoCanApply: {
      en: 'Girl students admitted to 1st year (or 2nd year lateral entry) of an AICTE-approved Degree course, maximum two girls per family, with family income below ₹8 Lakh/year.',
      ta: 'AICTE அங்கீகரிக்கப்பட்ட பொறியியல்/தொழில்நுட்பப் பட்டப்படிப்பு முதலாம் ஆண்டில் சேர்ந்துள்ள, குடும்ப வருமானம் ₹8 லட்சத்திற்குக் குறைவான மாணவிகள்.',
    },
    summary:
      'AICTE flagship empowerment scholarship providing ₹50,000 per annum towards tuition and incidental expenses for girl students pursuing AICTE-approved technical degrees, applied on the National Scholarship Portal.',
    simpleSummary: {
      en: '₹50,000/year AICTE scholarship on NSP for girl students in technical degree courses.',
      ta: 'தொழில்நுட்பப் பட்டப்படிப்பு பயிலும் மாணவிகளுக்கு ஆண்டுக்கு ₹50,000 உதவித்தொகை.',
    },
    benefitSummary: '₹50,000 per annum for every year of study (max 4 years first-year / 3 years lateral)',
    benefitAmountText: '₹50,000 / year',
    awardAmountMinInr: 50000,
    awardAmountMaxInr: 50000,
    maxFamilyIncomeInr: 800000,
    minMarksPercent: null,
    allowedGenders: ['female'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['engineering', 'technical_degree', 'diploma', 'undergraduate'],
    educationLevels: ['undergraduate', 'diploma'],
    canonicalSourceUrl: 'https://www.aicte-india.org/schemes/students-development-schemes/Pragati/General-Instructions',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: {
      schemeCode: 'AICTE_PRAGATI_DEGREE',
      portalName: 'National Scholarship Portal (scholarships.gov.in)',
      termsAllowAutomation: false,
      declarations: [
        'I am admitted to an AICTE-approved Degree programme and not more than two girl children in my family are claiming Pragati.',
      ],
      fields: [
        { fieldKey: 'otrId', label: 'NSP OTR ID', profileKey: 'otrId', fieldType: 'text', required: true, sensitive: true },
        { fieldKey: 'institutionName', label: 'AICTE Institution Name', profileKey: 'institutionName', fieldType: 'text', required: true, sensitive: false },
        { fieldKey: 'annualHouseholdIncomeInr', label: 'Annual Family Income (INR)', profileKey: 'annualHouseholdIncomeInr', fieldType: 'number', required: true, sensitive: false },
      ],
    },
    steps: [
      'Register/login on scholarships.gov.in using OTR (Aadhaar/APAAR).',
      'Select AICTE Pragati Scholarship Scheme (Degree) under Apply Fresh.',
      'Upload Class 10/12 marksheets, Parent Income Certificate (< ₹8L), Admission/Bonafide letter, and declaration of up to two girls per family.',
      'Obtain Institute Nodal Officer verification before portal cut-off.',
    ],
    simpleSteps: [
      { en: 'Login to scholarships.gov.in and choose AICTE Pragati (Degree).' },
      { en: 'Upload income certificate, admission proof & marksheets and submit for college verification.' },
    ],
    commonQuestions: [
      {
        q: { en: 'Does ANANTA also have historical AICTE Pragati disbursement figures?' },
        a: { en: 'Yes — verified Rajya Sabha data from data.gov.in (2021-22 to 2023-24) is available in the AI Assistant and Data Intelligence panel.' },
      },
    ],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'pragati_gender', field: 'gender', operator: 'eq', value: 'female', label: 'Applicant must be a girl student (female)', isHardRequirement: true },
        { type: 'rule', id: 'pragati_course', field: 'courseType', operator: 'in', value: ['engineering', 'technical_degree', 'diploma', 'undergraduate'], label: 'Enrolled in AICTE Degree / Diploma course', isHardRequirement: true },
        { type: 'rule', id: 'pragati_income', field: 'annualHouseholdIncomeInr', operator: 'lt', value: 800000, label: 'Annual family income < ₹8,00,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'AICTE Pragati Scholarship Scheme Guidelines (aicte-india.org)',
    maxAnnualIncomeInr: 800000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar / OTR ID Proof', mandatory: true, maxAgeDays: null },
      { docType: 'academic_transcript', label: 'Class 10 & Class 12 / Diploma Marksheets', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Competent Authority Income Certificate (< ₹8L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'enrollment_proof', label: 'Admission Letter & Fee Receipt / Bonafide', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Student Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP / AICTE Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'aicte_pragati_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'aicte_saksham_2025',
    sourceId: 'aicte_india',
    title: 'AICTE Saksham Scholarship Scheme for Specially Abled Students',
    simpleTitle: {
      en: 'AICTE Saksham Scholarship (Specially Abled Students)',
      ta: 'மாற்றுத்திறனாளி மாணவர்களுக்கான AICTE சக்ஷம் உதவித்தொகை',
    },
    provider: 'All India Council for Technical Education (AICTE via NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (AICTE Approved Institutions)' },
    targetRoles: ['student'],
    eligibleGroups: ['Differently-abled (>= 40% disability)', 'AICTE Degree/Diploma 1st Year', 'Income < ₹8L'],
    whoCanApply: {
      en: 'Specially-abled students with at least 40% disability admitted to 1st year (or lateral 2nd year) of an AICTE-approved Degree/Diploma course with family income below ₹8 Lakh.',
      ta: 'குறைந்தது 40% மாற்றுத்திறன் சான்றிதழ் பெற்ற, AICTE தொழில்நுட்பப் படிப்பில் சேர்ந்துள்ள மாணவர்கள் (குடும்ப வருமானம் ₹8 லட்சத்திற்குள்).',
    },
    summary:
      'AICTE support programme encouraging differently-abled students to pursue technical education in AICTE-approved institutions with ₹50,000 annual financial assistance.',
    simpleSummary: {
      en: '₹50,000/year AICTE scholarship for differently-abled technical degree/diploma students.',
      ta: 'மாற்றுத்திறனாளி தொழில்நுட்ப மாணவர்களுக்கு ஆண்டுக்கு ₹50,000 உதவித்தொகை.',
    },
    benefitSummary: '₹50,000 per annum as lump-sum assistance for college fees, computer, books, and equipment',
    benefitAmountText: '₹50,000 / year',
    awardAmountMinInr: 50000,
    awardAmountMaxInr: 50000,
    maxFamilyIncomeInr: 800000,
    minMarksPercent: null,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority', 'pwd'],
    courseTypes: ['engineering', 'technical_degree', 'diploma', 'undergraduate'],
    educationLevels: ['undergraduate', 'diploma'],
    canonicalSourceUrl: 'https://www.aicte-india.org/schemes/students-development-schemes/Saksham/General-Instructions',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Ensure valid UDID / Disability Certificate (>= 40% disability) is issued by a competent Medical Authority.',
      'Login on scholarships.gov.in via OTR and select AICTE Saksham Scholarship Scheme.',
      'Upload disability certificate, income certificate, marksheets, and institute bonafide certificate.',
      'Track Institute Nodal Officer and AICTE verification status on NSP.',
    ],
    simpleSteps: [
      { en: 'Keep >=40% Disability / UDID certificate and income certificate ready.' },
      { en: 'Apply on scholarships.gov.in under AICTE Saksham and complete college verification.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'saksham_pwd', field: 'hasDisabilityCertificate', operator: 'eq', value: true, label: 'Valid Disability / UDID Certificate (>= 40%)', isHardRequirement: true },
        { type: 'rule', id: 'saksham_course', field: 'courseType', operator: 'in', value: ['engineering', 'technical_degree', 'diploma', 'undergraduate'], label: 'AICTE Degree or Diploma course', isHardRequirement: true },
        { type: 'rule', id: 'saksham_income', field: 'annualHouseholdIncomeInr', operator: 'lt', value: 800000, label: 'Annual family income < ₹8,00,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'AICTE Saksham Scholarship Guidelines (aicte-india.org)',
    maxAnnualIncomeInr: 800000,
    requiredDocuments: [
      { docType: 'disability_certificate', label: 'UDID / Disability Certificate (>= 40%)', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Family Income Certificate (< ₹8L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'academic_transcript', label: 'Class 10 / 12 / Diploma Marksheets', mandatory: true, maxAgeDays: null },
      { docType: 'enrollment_proof', label: 'AICTE Institute Admission / Bonafide Proof', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP / AICTE Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'aicte_saksham_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'aicte_swanath_2025',
    sourceId: 'aicte_india',
    title: 'AICTE Swanath Scholarship Scheme',
    simpleTitle: {
      en: 'AICTE Swanath Scholarship (Orphans / Armed Forces & COVID Wards)',
      ta: 'AICTE ஸ்வநாத் உதவித்தொகை (பெற்றோரை இழந்த / ராணுவ வீரர்களின் குழந்தைகள்)',
    },
    provider: 'All India Council for Technical Education (AICTE via NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (AICTE Approved Institutions)' },
    targetRoles: ['student'],
    eligibleGroups: ['Orphans', 'Parents died due to COVID-19', 'Wards of Armed Forces / CAPF martyred in action'],
    whoCanApply: {
      en: 'Orphans, students whose parents died due to COVID-19, or wards of Armed Forces / Central Paramilitary Forces martyred in action, studying in any year (1st–4th) of an AICTE Degree/Diploma course with family income <= ₹8 Lakh.',
      ta: 'தாய்-தந்தையை இழந்த மாணவர்கள் அல்லது COVID-19 / ராணுவப் பணியில் உயிரிழந்தவர்களின் குழந்தைகள் (AICTE பட்டப்படிப்பு/டிப்ளோமா).',
    },
    summary:
      'AICTE humanitarian scholarship supporting orphaned students and wards of Armed Forces/CAPF martyrs or COVID-19 deceased parents enrolled in AICTE-approved Degree or Diploma courses.',
    simpleSummary: {
      en: '₹50,000/year AICTE support for orphans and wards of COVID-19 / Armed Forces martyrs.',
      ta: 'பெற்றோரை இழந்த மற்றும் வீரமரணமடைந்த வீரர்களின் குழந்தைகளுக்கு ஆண்டுக்கு ₹50,000.',
    },
    benefitSummary: '₹50,000 per annum across study years in AICTE Degree or Diploma courses',
    benefitAmountText: '₹50,000 / year',
    awardAmountMinInr: 50000,
    awardAmountMaxInr: 50000,
    maxFamilyIncomeInr: 800000,
    minMarksPercent: null,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['engineering', 'technical_degree', 'diploma', 'undergraduate'],
    educationLevels: ['undergraduate', 'diploma'],
    canonicalSourceUrl: 'https://www.aicte-india.org/schemes/students-development-schemes/Swanath/General-Instructions',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Gather death/martyrdom certificate or orphan verification issued by the competent authority.',
      'Apply via OTR on scholarships.gov.in under AICTE Swanath Scholarship Scheme.',
      'Upload family income certificate (<= ₹8L) and institute bonafide verification.',
    ],
    simpleSteps: [
      { en: 'Prepare official eligibility/death certificate and income proof.' },
      { en: 'Apply under AICTE Swanath on scholarships.gov.in and verify via your college.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'swanath_status', field: 'isOrphanOrDefenseWard', operator: 'eq', value: true, label: 'Orphan, COVID-deceased parent ward, or Armed Forces/CAPF martyr ward', isHardRequirement: true },
        { type: 'rule', id: 'swanath_course', field: 'courseType', operator: 'in', value: ['engineering', 'technical_degree', 'diploma', 'undergraduate'], label: 'AICTE Degree or Diploma course', isHardRequirement: true },
        { type: 'rule', id: 'swanath_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 800000, label: 'Annual family income <= ₹8,00,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'AICTE Swanath Scholarship Guidelines (aicte-india.org)',
    maxAnnualIncomeInr: 800000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar / Death / Martyrdom / Orphan Certificate', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Family Income Certificate (<= ₹8L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'enrollment_proof', label: 'AICTE Institute Bonafide Certificate', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP / AICTE Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'aicte_swanath_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'ugc_ishan_uday_ner_2025',
    sourceId: 'ugc_aicte_institutional',
    title: 'UGC Ishan Uday Special Scholarship Scheme for North Eastern Region',
    simpleTitle: {
      en: 'UGC Ishan Uday Scholarship (North Eastern Region)',
      ta: 'வடகிழக்கு மாநில மாணவர்களுக்கான UGC இஷான் உதய் உதவித்தொகை',
    },
    provider: 'University Grants Commission (UGC via NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN-AS',
    geographicScopeType: 'state',
    geographicScope: {
      countryCode: 'IN',
      stateCode: 'IN-AS',
      district: null,
      label: 'North Eastern Region (AS, AR, MN, ML, MZ, NL, SK, TR)',
    },
    targetRoles: ['student'],
    eligibleGroups: ['NER Domicile Students', '1st Year Regular UG', 'Family income <= ₹4.5L'],
    whoCanApply: {
      en: 'Students domiciled in North Eastern Region states (Assam, Arunachal Pradesh, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura) passing Class 12 from NER and entering 1st year of a regular UG degree with family income <= ₹4.5 Lakh.',
      ta: 'வடகிழக்கு மாநிலங்களைச் சேர்ந்த முதலாம் ஆண்டு பட்டப்படிப்பு மாணவர்கள் (குடும்ப வருமானம் ₹4.5 லட்சத்திற்குள்).',
    },
    summary:
      'UGC special initiative promoting higher education enrollment across the 8 North Eastern Region states with monthly scholarships for general, technical, medical, and professional degree students.',
    simpleSummary: {
      en: '₹5,400–₹7,800/month UGC scholarship for North Eastern Region undergraduates.',
      ta: 'வடகிழக்கு மாநில இளங்கலை மாணவர்களுக்கு மாதம் ₹5,400–₹7,800 உதவித்தொகை.',
    },
    benefitSummary: '₹5,400/month for General Degree courses; ₹7,800/month for Technical/Medical/Professional/Paramedical courses',
    benefitAmountText: '₹5,400 – ₹7,800 / month',
    awardAmountMinInr: 64800,
    awardAmountMaxInr: 93600,
    maxFamilyIncomeInr: 450000,
    minMarksPercent: null,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['undergraduate', 'engineering', 'medical', 'arts_science'],
    educationLevels: ['undergraduate'],
    canonicalSourceUrl: 'https://www.ugc.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Confirm NER domicile certificate and Class 12 completion from a recognized board within NER.',
      'Apply on scholarships.gov.in under UGC -> Ishan Uday Special Scholarship Scheme.',
      'Submit income certificate (<= ₹4.5L) and college joining verification.',
    ],
    simpleSteps: [
      { en: 'Verify NER domicile & 1st-year regular UG admission.' },
      { en: 'Apply under UGC schemes on scholarships.gov.in.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'ishan_region', field: 'regionCode', operator: 'in', value: ['IN-AS', 'IN-AR', 'IN-MN', 'IN-ML', 'IN-MZ', 'IN-NL', 'IN-SK', 'IN-TR'], label: 'Domicile in North Eastern Region state', isHardRequirement: true },
        { type: 'rule', id: 'ishan_edu', field: 'educationLevel', operator: 'eq', value: 'undergraduate', label: '1st year regular Undergraduate course', isHardRequirement: true },
        { type: 'rule', id: 'ishan_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 450000, label: 'Annual family income <= ₹4,50,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'UGC Ishan Uday Special Scholarship Scheme Guidelines (ugc.gov.in)',
    maxAnnualIncomeInr: 450000,
    requiredDocuments: [
      { docType: 'residency_proof', label: 'NER State Domicile Certificate', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Family Income Certificate (<= ₹4.5L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'academic_transcript', label: 'Class XII Marksheet (NER Board)', mandatory: true, maxAgeDays: null },
      { docType: 'enrollment_proof', label: 'College Joining / Bonafide Certificate', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual UGC / NSP Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'ugc_ishan_uday_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'tn_pudhumai_penn_2025',
    sourceId: 'tn_pudhumai_penn',
    title: 'Tamil Nadu Pudhumai Penn Scheme (Moovalur Ramamirtham Higher Education Assurance)',
    simpleTitle: {
      en: 'TN Pudhumai Penn Scheme — ₹1,000/Month for Girl Students',
      ta: 'தமிழ்நாடு புதுமைப் பெண் திட்டம் (மாதம் ₹1,000 கல்வி உதவித்தொகை)',
    },
    provider: 'Department of Social Welfare & Women Empowerment, Govt of Tamil Nadu',
    sector: 'government',
    category: 'government_scheme',
    regionCode: 'IN-TN',
    geographicScopeType: 'state',
    geographicScope: { countryCode: 'IN', stateCode: 'IN-TN', district: null, label: 'Tamil Nadu State' },
    targetRoles: ['student'],
    eligibleGroups: ['Tamil Nadu girl students', 'Studied Class 6–12 in Govt schools', 'UG / Diploma / ITI'],
    whoCanApply: {
      en: 'Girl students in Tamil Nadu who studied Class 6 to Class 12 in Government schools and are enrolled in recognized Undergraduate, Diploma, or ITI courses.',
      ta: 'தமிழ்நாட்டில் 6 முதல் 12-ஆம் வகுப்பு வரை அரசுப் பள்ளிகளில் பயின்று கல்லூரி/டிப்ளோமா/ஐடிஐ படிப்பில் சேர்ந்துள்ள மாணவிகள்.',
    },
    summary:
      'Government of Tamil Nadu state welfare assurance scheme depositing ₹1,000 per month directly into eligible girl students’ bank accounts until completion of their higher education degree, diploma, or ITI course.',
    simpleSummary: {
      en: '₹1,000/month direct bank support from Tamil Nadu Govt for Govt-school girl graduates in college.',
      ta: 'அரசுப் பள்ளியில் பயின்ற தமிழ்நாடு கல்லூரி மாணவிகளுக்கு மாதம் ₹1,000 நேரடி வங்கி உதவி.',
    },
    benefitSummary: '₹1,000 per month transferred directly via DBT until completion of UG/Diploma/ITI course',
    benefitAmountText: '₹1,000 / month (₹12,000 / year)',
    awardAmountMinInr: 12000,
    awardAmountMaxInr: 12000,
    maxFamilyIncomeInr: null,
    minMarksPercent: null,
    allowedGenders: ['female'],
    allowedCategories: ['general', 'obc', 'mbc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['undergraduate', 'diploma', 'engineering', 'medical', 'arts_science', 'iti'],
    educationLevels: ['undergraduate', 'diploma', 'vocational'],
    canonicalSourceUrl: 'https://penkalvi.tn.gov.in',
    applicationUrl: 'https://penkalvi.tn.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Confirm EMIS school enrollment records covering Class 6 to Class 12 in Tamil Nadu Government schools.',
      'Submit application through your College Nodal Officer / EMIS verification on penkalvi.tn.gov.in.',
      'Ensure Aadhaar-linked active student bank account for monthly ₹1,000 DBT transfer.',
    ],
    simpleSteps: [
      { en: 'Keep Class 6–12 Government school EMIS details and Aadhaar-linked bank account ready.' },
      { en: 'Verify application through your college nodal officer on penkalvi.tn.gov.in.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'pp_gender', field: 'gender', operator: 'eq', value: 'female', label: 'Applicant must be a girl student (female)', isHardRequirement: true },
        { type: 'rule', id: 'pp_region', field: 'regionCode', operator: 'eq', value: 'IN-TN', label: 'Tamil Nadu state higher education student (IN-TN)', isHardRequirement: true },
        { type: 'rule', id: 'pp_govtschool', field: 'attendedGovtSchool', operator: 'eq', value: true, label: 'Studied Class 6–12 in Government school', isHardRequirement: true },
        { type: 'rule', id: 'pp_edu', field: 'educationLevel', operator: 'in', value: ['undergraduate', 'diploma', 'vocational'], label: 'Enrolled in UG / Diploma / ITI', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'Tamil Nadu Social Welfare & Women Empowerment Dept — penkalvi.tn.gov.in',
    maxAnnualIncomeInr: null,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar Card & EMIS Student Number', mandatory: true, maxAgeDays: null },
      { docType: 'academic_transcript', label: 'Class 6–12 Government School Bonafide / Marksheet', mandatory: true, maxAgeDays: null },
      { docType: 'enrollment_proof', label: 'College UG / Diploma / ITI Enrollment Proof', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Ongoing Tamil Nadu Higher Education Verification Cycle',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: true,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'state_govt',
      sourceRecordId: 'tn_pudhumai_penn_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'reliance_foundation_ug_2025',
    sourceId: 'reliance_foundation',
    title: 'Reliance Foundation Undergraduate Scholarship',
    simpleTitle: {
      en: 'Reliance Foundation Undergraduate Scholarship (Up to ₹2,00,000)',
      ta: 'ரிலையன்ஸ் அறக்கட்டளை இளங்கலை கல்வி உதவித்தொகை (₹2,00,000 வரை)',
    },
    provider: 'Reliance Foundation',
    sector: 'private',
    category: 'private_scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (All Undergraduate Streams)' },
    targetRoles: ['student'],
    eligibleGroups: ['Indian Citizen', '1st Year Full-Time UG (Any Stream)', 'Class 12 >= 60%', 'Income <= ₹15L'],
    whoCanApply: {
      en: 'Indian resident citizens enrolled in the 1st year of a full-time UG degree in any stream, having >= 60% in Class 12 and household income up to ₹15 Lakh (preference for < ₹2.5 Lakh), subject to online Aptitude Test.',
      ta: '12-ஆம் வகுப்பில் 60% மதிப்பெண்ணுடன் எந்தவொரு முழுநேர இளங்கலை முதலாம் ஆண்டுப் படிப்பிலும் சேர்ந்துள்ள இந்திய மாணவர்கள் (குடும்ப வருமானம் ₹15 லட்சத்திற்குள்).',
    },
    summary:
      'Merit-cum-means private foundation scholarship awarding up to ₹2,00,000 across the duration of a full-time undergraduate degree in any discipline across India, plus alumni network mentoring.',
    simpleSummary: {
      en: 'Up to ₹2,00,000 private scholarship across UG studies (requires online aptitude test).',
      ta: 'இளங்கலை பட்டப்படிப்பிற்கு மொத்தம் ₹2,00,000 வரை தனியார் கல்வி உதவித்தொகை.',
    },
    benefitSummary: 'Up to ₹2,00,000 total award across the undergraduate degree duration',
    benefitAmountText: 'Up to ₹2,00,000 total',
    awardAmountMinInr: 50000,
    awardAmountMaxInr: 200000,
    maxFamilyIncomeInr: 1500000,
    minMarksPercent: 60,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['undergraduate', 'engineering', 'medical', 'arts_science', 'commerce'],
    educationLevels: ['undergraduate'],
    canonicalSourceUrl: 'https://scholarships.reliancefoundation.org',
    applicationUrl: 'https://scholarships.reliancefoundation.org',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Register on scholarships.reliancefoundation.org and fill personal, academic, and household income details.',
      'Upload Class 12 marksheet, college admission proof, and family income proof.',
      'Complete the mandatory 60-minute online Aptitude Test within the scheduled test window.',
    ],
    simpleSteps: [
      { en: 'Register on scholarships.reliancefoundation.org and upload Class 12 & income documents.' },
      { en: 'Appear for the mandatory online Aptitude Test.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'rf_edu', field: 'educationLevel', operator: 'eq', value: 'undergraduate', label: '1st year full-time Undergraduate student', isHardRequirement: true },
        { type: 'rule', id: 'rf_marks', field: 'academicScorePercent', operator: 'gte', value: 60, label: 'Class 12 qualifying marks >= 60%', isHardRequirement: true },
        { type: 'rule', id: 'rf_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 1500000, label: 'Household income <= ₹15,00,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'Reliance Foundation Undergraduate Scholarship Guidelines (scholarships.reliancefoundation.org)',
    maxAnnualIncomeInr: 1500000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Government Photo ID / Aadhaar', mandatory: true, maxAgeDays: null },
      { docType: 'academic_transcript', label: 'Class XII Marksheet (>= 60%)', mandatory: true, maxAgeDays: null },
      { docType: 'enrollment_proof', label: '1st Year UG Bonafide / Fee Receipt', mandatory: true, maxAgeDays: 365 },
      { docType: 'income_certificate', label: 'Household Income Proof (<= ₹15L)', mandatory: true, maxAgeDays: 365 },
    ],
    cycleLabel: 'Annual Reliance Foundation Cycle (Verify dates on scholarships.reliancefoundation.org)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'authorized_private',
      sourceRecordId: 'reliance_ug_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'aicte_pragati_diploma_2025',
    sourceId: 'aicte_india',
    title: 'AICTE Pragati Scholarship Scheme for Girl Students (Technical Diploma)',
    simpleTitle: {
      en: 'AICTE Pragati Scholarship for Girl Students (Diploma)',
      ta: 'AICTE பிரகதி மாணவிகளுக்கான டிப்ளோமா கல்வி உதவித்தொகை',
    },
    provider: 'All India Council for Technical Education (AICTE via NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (AICTE Approved Diploma Institutions)' },
    targetRoles: ['student'],
    eligibleGroups: ['Girl students', 'AICTE 1st Year / Lateral 2nd Year Diploma', 'Family income <= ₹8L'],
    whoCanApply: {
      en: 'Girl students admitted to 1st year (or 2nd year lateral entry) of an AICTE-approved Diploma course, maximum two girls per family, with family income up to ₹8 Lakh/year.',
      ta: 'AICTE அங்கீகரிக்கப்பட்ட டிப்ளோமா படிப்பு முதலாம் ஆண்டில் சேர்ந்துள்ள, குடும்ப வருமானம் ₹8 லட்சத்திற்குள் உள்ள மாணவிகள்.',
    },
    summary:
      'AICTE empowerment scholarship providing ₹50,000 per annum towards tuition and incidental expenses for girl students pursuing AICTE-approved technical diploma courses via NSP.',
    simpleSummary: {
      en: '₹50,000/year AICTE scholarship on NSP for girl students in technical diploma courses.',
      ta: 'தொழில்நுட்ப டிப்ளோமா மாணவிகளுக்கு ஆண்டுக்கு ₹50,000 உதவித்தொகை.',
    },
    benefitSummary: '₹50,000 per annum for up to 3 years (first-year entry) or 2 years (lateral entry)',
    benefitAmountText: '₹50,000 / year',
    awardAmountMinInr: 50000,
    awardAmountMaxInr: 50000,
    maxFamilyIncomeInr: 800000,
    minMarksPercent: null,
    allowedGenders: ['female'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: ['diploma'],
    educationLevels: ['diploma'],
    canonicalSourceUrl: 'https://www.aicte-india.org/schemes/students-development-schemes/Pragati/General-Instructions',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Register/login on scholarships.gov.in via OTR (Aadhaar/APAAR).',
      'Select AICTE Pragati Scholarship Scheme (Diploma) under Apply Fresh.',
      'Upload qualifying Class 10/12 marksheet, Income Certificate (<= ₹8L), and Diploma admission/bonafide proof.',
      'Obtain Institute Nodal Officer verification on NSP.',
    ],
    simpleSteps: [
      { en: 'Login to scholarships.gov.in and choose AICTE Pragati (Diploma).' },
      { en: 'Upload income certificate and diploma admission proof for institute verification.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'pragati_dip_gender', field: 'gender', operator: 'eq', value: 'female', label: 'Applicant must be a girl student (female)', isHardRequirement: true },
        { type: 'rule', id: 'pragati_dip_edu', field: 'educationLevel', operator: 'eq', value: 'diploma', label: 'Enrolled in AICTE Technical Diploma course', isHardRequirement: true },
        { type: 'rule', id: 'pragati_dip_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 800000, label: 'Annual family income <= ₹8,00,000', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'AICTE Pragati Diploma Scholarship Scheme Guidelines (aicte-india.org)',
    maxAnnualIncomeInr: 800000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar / OTR ID Proof', mandatory: true, maxAgeDays: null },
      { docType: 'academic_transcript', label: 'Class 10 / 12 Qualifying Marksheet', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Competent Authority Income Certificate (<= ₹8L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'enrollment_proof', label: 'AICTE Diploma Admission Letter / Bonafide', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Student Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP / AICTE Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'aicte_pragati_diploma_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  {
    externalSourceKey: 'nsp_nmmss_school_2025',
    sourceId: 'nsp_india',
    title: 'National Means-cum-Merit Scholarship Scheme (NMMSS — Class IX to XII)',
    simpleTitle: {
      en: 'National Means-cum-Merit School Scholarship (₹12,000/yr on NSP)',
      ta: 'தேசிய வருவாய் வழி மற்றும் திறன் படிப்பு உதவித்தொகை (NMMSS — ₹12,000/ஆண்டு)',
    },
    provider: 'Department of School Education & Literacy, Ministry of Education (NSP)',
    sector: 'government',
    category: 'scholarship',
    regionCode: 'IN',
    geographicScopeType: 'national',
    geographicScope: { countryCode: 'IN', stateCode: null, district: null, label: 'All India (Govt / Aided / Local Body Schools)' },
    targetRoles: ['student'],
    eligibleGroups: ['Class 9–12 regular students', 'Govt/Aided/Local body schools', 'Parental income <= ₹3.5L', 'Class 7 >= 55%'],
    whoCanApply: {
      en: 'Regular students in Government, Government-aided, or local body schools entering Class IX (renewable to Class XII) who passed the state NMMS exam with parental income <= ₹3.5 Lakh and >= 55% in Class VII (50% for SC/ST).',
      ta: 'அரசு / அரசு உதவி பெறும் பள்ளிகளில் 9 முதல் 12-ஆம் வகுப்பு வரை பயிலும், பெற்றோர் வருமானம் ₹3.5 லட்சத்திற்குள் உள்ள மற்றும் NMMS தேர்வில் தேர்ச்சி பெற்ற மாணவர்கள்.',
    },
    summary:
      'Central government merit scholarship supporting meritorious school students from economically weaker sections studying in Government, Government-aided, and local body schools (excluding KVS/JNV/private schools) via NSP.',
    simpleSummary: {
      en: '₹12,000/year central school scholarship via NSP for Govt/Aided school NMMS qualifiers.',
      ta: 'அரசுப் பள்ளி NMMS தேர்ச்சி பெற்ற மாணவர்களுக்கு ஆண்டுக்கு ₹12,000 உதவித்தொகை.',
    },
    benefitSummary: '₹12,000 per annum (₹1,000/month) via DBT from Class IX to Class XII',
    benefitAmountText: '₹12,000 / year',
    awardAmountMinInr: 12000,
    awardAmountMaxInr: 12000,
    maxFamilyIncomeInr: 350000,
    minMarksPercent: 55,
    allowedGenders: ['female', 'male', 'other'],
    allowedCategories: ['general', 'obc', 'sc', 'st', 'ews', 'minority'],
    courseTypes: [],
    educationLevels: ['high_school'],
    canonicalSourceUrl: 'https://scholarships.gov.in',
    applicationUrl: 'https://scholarships.gov.in',
    integrationMode: 'guided_portal',
    applicationSchema: null,
    steps: [
      'Qualify the State-level NMMS examination conducted during Class VIII (MAT & SAT).',
      'Register/login on scholarships.gov.in via OTR with Aadhaar/APAAR.',
      'Submit parental income certificate (<= ₹3.5L) and Govt/Aided school Class 8/9 enrollment details.',
      'Obtain Head of Institution verification on NSP.',
    ],
    simpleSteps: [
      { en: 'Pass State NMMS exam in Class VIII and login on scholarships.gov.in.' },
      { en: 'Upload parental income certificate (<= ₹3.5L) & Govt/Aided school bonafide.' },
    ],
    commonQuestions: [],
    eligibilityRule: {
      type: 'and',
      rules: [
        { type: 'rule', id: 'nmmss_edu', field: 'educationLevel', operator: 'eq', value: 'high_school', label: 'Regular student in High School (Class IX–XII)', isHardRequirement: true },
        { type: 'rule', id: 'nmmss_school', field: 'attendedGovtSchool', operator: 'eq', value: true, label: 'Studying in Govt / Govt-aided / local body school', isHardRequirement: true },
        { type: 'rule', id: 'nmmss_income', field: 'annualHouseholdIncomeInr', operator: 'lte', value: 350000, label: 'Parental income <= ₹3,50,000/year', isHardRequirement: true },
        { type: 'rule', id: 'nmmss_marks', field: 'academicScorePercent', operator: 'gte', value: 55, label: 'Qualifying marks >= 55% (50% SC/ST)', isHardRequirement: true },
      ],
    },
    ruleSourceCitation: 'Department of School Education & Literacy NMMSS Guidelines via NSP (scholarships.gov.in)',
    maxAnnualIncomeInr: 350000,
    requiredDocuments: [
      { docType: 'identity_proof', label: 'Aadhaar / OTR & NMMS Roll Number', mandatory: true, maxAgeDays: null },
      { docType: 'income_certificate', label: 'Parental Income Certificate (<= ₹3.5L)', mandatory: true, maxAgeDays: 365 },
      { docType: 'academic_transcript', label: 'Previous Class Marksheet', mandatory: true, maxAgeDays: null },
      { docType: 'enrollment_proof', label: 'Govt / Aided School Bonafide Certificate', mandatory: true, maxAgeDays: 365 },
      { docType: 'bank_passbook', label: 'Aadhaar-Seeded Student Bank Passbook', mandatory: true, maxAgeDays: null },
    ],
    cycleLabel: 'Annual NSP NMMSS Cycle (Verify dates on scholarships.gov.in)',
    opensAtIso: null,
    deadlineAtIso: null,
    renewalCycleDays: 365,
    isRolling: false,
    provenance: {
      connectorId: 'curated_official_baseline',
      sourceType: 'central_govt',
      sourceRecordId: 'nsp_nmmss_2025',
      fetchedAt: Date.now(),
      verifiedBy: 'human_reviewer',
      termsRespected: true,
    },
  },
  ...COMPREHENSIVE_INDIA_SCHOLARSHIP_SEEDS,
  ...CENTRAL_AND_MINISTRY_SCHOLARSHIPS,
  ...ALL_STATES_AND_UT_SCHOLARSHIPS,
  ...PRIVATE_FOUNDATION_SCHOLARSHIPS,
  ...ADDITIONAL_VERIFIED_SCHOLARSHIPS,
  ...EXPANDED_REGIONAL_SCHOLARSHIPS,
  ...INTERNSHIP_AND_BENEFIT_SCHEMES,
  ...STAGE3_NATIONAL_SCHOLARSHIPS,
  ...MASSIVE_NATIONAL_EXPANSION_SCHEMES,
  ...STAGE4_EXPANSION_SCHOLARSHIPS,
];

const LEGACY_SUBCATEGORY_MAP: Record<string, string> = {
  nsp_csss_college_university_2025: 'ug_merit',
  aicte_pragati_degree_2025: 'engineering_diploma',
  aicte_saksham_2025: 'disability',
  aicte_swanath_2025: 'financial_assistance',
  ugc_ishan_uday_ner_2025: 'ug_merit',
  tn_pudhumai_penn_2025: 'girl_child',
  reliance_foundation_ug_2025: 'private_foundation',
  aicte_pragati_diploma_2025: 'engineering_diploma',
  nsp_nmmss_school_2025: 'pre_matric',
};

export async function seedVerifiedScholarships(db: SqlDatabase): Promise<{
  inserted: number;
  updated: number;
  unchanged: number;
  verified: number;
}> {
  const repo = new OpportunityRepository(db);
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let verified = 0;

  const existingResult = await db.query<{
    id: string;
    source_id: string;
    external_source_key: string;
    content_hash: string;
    verification_status: string;
    scholarship_sub_category: string | null;
  }>(
    `SELECT id, source_id, external_source_key, content_hash, verification_status, scholarship_sub_category
     FROM opportunities
     WHERE archived_duplicate_of IS NULL`,
  );
  const existingMap = new Map(
    existingResult.rows.map((r) => [`${r.source_id}::${r.external_source_key}`, r]),
  );

  for (const rawDraft of VERIFIED_SCHOLARSHIP_SEEDS) {
    const draft: DraftOpportunityInput = {
      ...rawDraft,
      scholarshipSubCategory:
        rawDraft.scholarshipSubCategory ?? LEGACY_SUBCATEGORY_MAP[rawDraft.externalSourceKey] ?? null,
    };
    const existing = existingMap.get(`${draft.sourceId}::${draft.externalSourceKey}`);
    if (
      existing &&
      existing.content_hash === computeContentHash(draft) &&
      existing.verification_status === 'officially_verified'
    ) {
      if (draft.scholarshipSubCategory && !existing.scholarship_sub_category) {
        await db.query(
          `UPDATE opportunities SET scholarship_sub_category = $2 WHERE id = $1 AND scholarship_sub_category IS NULL`,
          [existing.id, draft.scholarshipSubCategory],
        );
      }
      unchanged += 1;
      continue;
    }

    const outcome = await repo.upsertIngestedDraft(draft, {
      mode: 'manual_document_import',
      actorId: 'ananta_official_baseline_curator',
    });
    if (draft.scholarshipSubCategory) {
      await db.query(
        `UPDATE opportunities SET scholarship_sub_category = $2 WHERE id = $1 AND scholarship_sub_category IS NULL`,
        [outcome.opportunityId, draft.scholarshipSubCategory],
      );
    }
    if (outcome.action === 'inserted') inserted += 1;
    else if (outcome.action === 'updated') updated += 1;
    else unchanged += 1;

    if (outcome.verificationStatus !== 'officially_verified') {
      await repo.verifyOrRejectOpportunity(outcome.opportunityId, {
        decision: 'officially_verified',
        actorId: 'ananta_official_baseline_curator',
        evidenceUrl: draft.canonicalSourceUrl,
        notes: `Officially grounded against ${draft.ruleSourceCitation}`,
      });
      verified += 1;
    }
  }

  return { inserted, updated, unchanged, verified };
}

export async function seedHistoricalPragatiBaseline(db: SqlDatabase) {
  const statsRepo = new EducationStatisticsRepository(db);
  const resourceId = 'a689cec4-0da9-4af1-bf3d-928837bdf640';
  const datasetTitle =
    'Year-wise Number of Beneficiaries and Amount Released in Respect of the AICTE Pragati Scholarship Scheme (Degree) for Girl Students from 2021-22 to 2023-24';
  const officialDatasetUrl =
    'https://www.data.gov.in/resource/year-wise-number-beneficiaries-and-amount-released-respect-aicte-pragati-scholarship';
  const originalSourceDoc = 'Rajya Sabha Unstarred Question No. 3577, answered 2 April 2025.';

  const rows = [
    { fy: '2021-22', degBen: 9371, degCr: 43.32, dipBen: 7444, dipCr: 34.93 },
    { fy: '2022-23', degBen: 12164, degCr: 58.5, dipBen: 11174, dipCr: 55.87 },
    { fy: '2023-24', degBen: 13457, degCr: 67.28, dipBen: 11775, dipCr: 58.87 },
  ];

  return statsRepo.upsertHistoricalStatsBatch(
    rows.map((r) => ({
      sourceId: 'data_gov_in',
      resourceId,
      datasetTitle,
      publisher: 'Ministry of Education / AICTE (Rajya Sabha Session 267 Q 3577)',
      officialDatasetUrl,
      originalSourceDoc,
      originalSourceDocUrl: 'https://sansad.in/rs/questions/questions-and-answers',
      publicationDate: '2025-04-02',
      financialYear: r.fy,
      schemeName: 'AICTE Pragati Scholarship Scheme',
      degreeBeneficiaries: r.degBen,
      degreeAmountCrore: r.degCr,
      diplomaBeneficiaries: r.dipBen,
      diplomaAmountCrore: r.dipCr,
      verificationStatus: 'officially_verified',
      rawRecord: {
        financial_year: r.fy,
        degree_beneficiaries: r.degBen,
        degree_amount_crore: r.degCr,
        diploma_beneficiaries: r.dipBen,
        diploma_amount_crore: r.dipCr,
      },
    })),
  );
}
