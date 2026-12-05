import type {
  Opportunity,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from './schemas';

const DAY_MS = 86_400_000;

export function createInitialRoles(now = Date.now()): UserRole[] {
  const definitions: Array<{
    slug: string;
    label: string;
    description: string;
    isActive?: boolean;
  }> = [
    {
      slug: 'student',
      label: 'Student',
      description: 'Scholarships, admissions, fellowships, and academic stipends.',
    },
    {
      slug: 'job_seeker',
      label: 'Job Seeker',
      description: 'Public exams, skill grants, apprenticeships, and career openings.',
    },
    {
      slug: 'employee',
      label: 'Employee',
      description: 'Upskilling reimbursements, tax-saving benefits, and social security.',
    },
    {
      slug: 'farmer',
      label: 'Farmer',
      description: 'Crop insurance, irrigation subsidies, Kisan credit, and agri-grants.',
    },
    {
      slug: 'entrepreneur',
      label: 'Entrepreneur',
      description: 'MSME subsidies, seed grants, credit guarantees, and incubator funding.',
    },
    {
      slug: 'senior_citizen',
      label: 'Senior Citizen',
      description: 'Pensions, healthcare coverage, tax exemptions, and transit concessions.',
    },
    {
      slug: 'parent_guardian',
      label: 'Parent / Guardian',
      description: 'Child education support, family health schemes, and guardian benefits.',
    },
    {
      slug: 'person_with_disability',
      label: 'Person with Disability',
      description: 'Assistive device grants, disability pensions, and reserved opportunities.',
    },
    {
      slug: 'homemaker',
      label: 'Homemaker',
      description: 'Micro-enterprise credit, vocational training, and household welfare.',
    },
    {
      slug: 'general_citizen',
      label: 'General Citizen',
      description: 'Universal civic rights, housing support, and health insurance.',
      isActive: true,
    },
  ];

  return definitions.map((item, idx) => ({
    id: `role_${item.slug}`,
    slug: item.slug,
    label: item.label,
    description: item.description,
    isCustom: false,
    isActive: Boolean(item.isActive),
    priority: idx + 1,
    updatedAt: now,
  }));
}

export const PROFILE_ATTRIBUTE_CATALOG: Array<{
  key: string;
  label: string;
  simpleQuestion: { en: string; ta: string };
  category: ProfileAttribute['category'];
  sensitivity: ProfileAttribute['sensitivity'];
  valueType: 'number' | 'string' | 'boolean';
  placeholder: string;
  options?: string[];
}> = [
  {
    key: 'fullName',
    label: 'Full Name',
    simpleQuestion: {
      en: 'What is your full name as on official academic records?',
      ta: 'அதிகாரப்பூர்வ கல்வி ஆவணங்களில் உள்ள உங்கள் முழுப் பெயர் என்ன?',
    },
    category: 'demographics',
    sensitivity: 'pii_restricted',
    valueType: 'string',
    placeholder: 'e.g. Ananya Ramesh',
  },
  {
    key: 'email',
    label: 'Email Address',
    simpleQuestion: {
      en: 'What is your primary email for scholarship alerts?',
      ta: 'உதவித்தொகை அறிவிப்புகளுக்கான உங்கள் மின்னஞ்சல் முகவரி என்ன?',
    },
    category: 'demographics',
    sensitivity: 'pii_restricted',
    valueType: 'string',
    placeholder: 'student@example.edu',
  },
  {
    key: 'dateOfBirth',
    label: 'Date of Birth (YYYY-MM-DD)',
    simpleQuestion: {
      en: 'What is your date of birth (YYYY-MM-DD)?',
      ta: 'உங்கள் பிறந்த தேதி என்ன (YYYY-MM-DD)?',
    },
    category: 'demographics',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: '2005-06-15',
  },
  {
    key: 'age',
    label: 'Age (Years)',
    simpleQuestion: {
      en: 'How old are you (in years)?',
      ta: 'உங்கள் வயது என்ன (ஆண்டுகளில்)?',
    },
    category: 'demographics',
    sensitivity: 'public_predicate',
    valueType: 'number',
    placeholder: 'e.g. 21',
  },
  {
    key: 'regionCode',
    label: 'Country / State Region',
    simpleQuestion: {
      en: 'Which region or state do you live in?',
      ta: 'நீங்கள் எந்த பகுதி அல்லது மாநிலத்தில் வசிக்கிறீர்கள்?',
    },
    category: 'demographics',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'e.g. IN-TN',
    options: [
      'IN',
      'IN-TN',
      'IN-KA',
      'IN-KL',
      'IN-MH',
      'IN-AS',
      'IN-AR',
      'IN-MN',
      'IN-ML',
      'IN-MZ',
      'IN-NL',
      'IN-SK',
      'IN-TR',
      'US',
      'UK',
      'GLOBAL',
    ],
  },
  {
    key: 'gender',
    label: 'Gender',
    simpleQuestion: {
      en: 'What is your gender (used for women-specific schemes like AICTE Pragati / Pudhumai Penn)?',
      ta: 'உங்கள் பாலினம் என்ன (பிரகதி / புதுமைப் பெண் போன்ற திட்டங்களுக்கு)?',
    },
    category: 'demographics',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'Select gender',
    options: ['female', 'male', 'other'],
  },
  {
    key: 'annualHouseholdIncomeInr',
    label: 'Annual Family Income (INR ₹)',
    simpleQuestion: {
      en: 'What is your total annual family income in Indian Rupees (₹)?',
      ta: 'உங்கள் குடும்பத்தின் ஆண்டு மொத்த வருமானம் (₹ ரூபாய்)?',
    },
    category: 'financial',
    sensitivity: 'pii_restricted',
    valueType: 'number',
    placeholder: 'e.g. 350000',
  },
  {
    key: 'familyIncomeRange',
    label: 'Annual Family Income Range',
    simpleQuestion: {
      en: 'Which annual household income bracket applies to your family?',
      ta: 'உங்கள் குடும்பத்தின் ஆண்டு வருமான வரம்பு எது?',
    },
    category: 'financial',
    sensitivity: 'pii_restricted',
    valueType: 'string',
    placeholder: 'Select income range',
    options: ['below_1_lakh', '1_to_2_5_lakh', '2_5_to_5_lakh', '5_to_8_lakh', 'above_8_lakh'],
  },
  {
    key: 'annualHouseholdIncomeUsd',
    label: 'Annual Household Income (USD equiv.)',
    simpleQuestion: {
      en: 'What is your total yearly family income (approx. USD equivalent)?',
      ta: 'உங்கள் குடும்பத்தின் ஆண்டு வருமானம் எவ்வளவு (USD மதிப்பில்)?',
    },
    category: 'financial',
    sensitivity: 'pii_restricted',
    valueType: 'number',
    placeholder: 'e.g. 4500',
  },
  {
    key: 'educationLevel',
    label: 'Current / Highest Education',
    simpleQuestion: {
      en: 'What is your current or highest education level?',
      ta: 'உங்கள் தற்போதைய அல்லது உயர்ந்த கல்வித் தகுதி என்ன?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'Select education level',
    options: ['high_school', 'undergraduate', 'diploma', 'postgraduate', 'doctoral', 'vocational', 'other'],
  },
  {
    key: 'courseName',
    label: 'Specific Course / Degree Name',
    simpleQuestion: {
      en: 'What is the exact degree or course name you are enrolled in?',
      ta: 'நீங்கள் படிக்கும் பட்டப்படிப்பு அல்லது பாடப்பிரிவின் பெயர் என்ன?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'e.g. B.E. Computer Science',
  },
  {
    key: 'courseType',
    label: 'Course / Stream Type',
    simpleQuestion: {
      en: 'Which stream or course type are you pursuing?',
      ta: 'நீங்கள் எந்தப் பிரிவு அல்லது பாடத்திட்டத்தைப் படிக்கிறீர்கள்?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'Select course type',
    options: [
      'engineering',
      'technical_degree',
      'diploma',
      'undergraduate',
      'medical',
      'arts_science',
      'commerce',
      'iti',
    ],
  },
  {
    key: 'attendedGovtSchool',
    label: 'Studied Class 6–12 in Govt School',
    simpleQuestion: {
      en: 'Did you study Class 6 to Class 12 in a Government school (for Pudhumai Penn)?',
      ta: 'நீங்கள் 6 முதல் 12-ஆம் வகுப்பு வரை அரசுப் பள்ளியில் பயின்றீர்களா?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'boolean',
    placeholder: '',
  },
  {
    key: 'isOrphanOrDefenseWard',
    label: 'Orphan / COVID or Armed Forces Ward',
    simpleQuestion: {
      en: 'Are you eligible under orphan, COVID-deceased parent, or Armed Forces/CAPF ward category?',
      ta: 'பெற்றோரை இழந்தவர் அல்லது வீரமரணமடைந்த வீரர்களின் குழந்தை பிரிவில் வருகிறீர்களா?',
    },
    category: 'demographics',
    sensitivity: 'pii_restricted',
    valueType: 'boolean',
    placeholder: '',
  },
  {
    key: 'hasDisabilityCertificate',
    label: 'Holds Valid Disability Certificate',
    simpleQuestion: {
      en: 'Do you have an official disability / UDID certificate?',
      ta: 'உங்களிடம் அதிகாரப்பூர்வ மாற்றுத்திறனாளி / UDID சான்றிதழ் உள்ளதா?',
    },
    category: 'accessibility',
    sensitivity: 'pii_restricted',
    valueType: 'boolean',
    placeholder: '',
  },
  {
    key: 'ownsAgriculturalLand',
    label: 'Cultivates / Owns Agricultural Land',
    simpleQuestion: {
      en: 'Do you farm or own agricultural land?',
      ta: 'நீங்கள் விவசாயம் செய்கிறீர்களா அல்லது விவசாய நிலம் வைத்துள்ளீர்களா?',
    },
    category: 'livelihood',
    sensitivity: 'public_predicate',
    valueType: 'boolean',
    placeholder: '',
  },
  {
    key: 'isRegisteredMsme',
    label: 'Registered Micro / Small Enterprise',
    simpleQuestion: {
      en: 'Do you run a registered small business or MSME?',
      ta: 'நீங்கள் பதிவுசெய்யப்பட்ட சிறு தொழில் (MSME) நடத்துகிறீர்களா?',
    },
    category: 'livelihood',
    sensitivity: 'public_predicate',
    valueType: 'boolean',
    placeholder: '',
  },
  {
    key: 'institutionName',
    label: 'School / College / University Name',
    simpleQuestion: {
      en: 'Which school, college, or university are you enrolled in?',
      ta: 'நீங்கள் எந்த பள்ளி, கல்லூரி அல்லது பல்கலைக்கழகத்தில் படிக்கிறீர்கள்?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'e.g. Anna University, Chennai',
  },
  {
    key: 'academicScorePercent',
    label: 'Latest Academic Percentage (%)',
    simpleQuestion: {
      en: 'What was your latest qualifying exam percentage (0–100)?',
      ta: 'உங்கள் சமீபத்திய தேர்வு மதிப்பெண் சதவீதம் (0–100) என்ன?',
    },
    category: 'education',
    sensitivity: 'public_predicate',
    valueType: 'number',
    placeholder: 'e.g. 78',
  },
  {
    key: 'district',
    label: 'District of Residence',
    simpleQuestion: {
      en: 'Which district do you live in?',
      ta: 'நீங்கள் எந்த மாவட்டத்தில் வசிக்கிறீர்கள்?',
    },
    category: 'demographics',
    sensitivity: 'public_predicate',
    valueType: 'string',
    placeholder: 'e.g. Chennai',
  },
  {
    key: 'socialCategory',
    label: 'Community / Social Category',
    simpleQuestion: {
      en: 'Which applicable social category applies to your household?',
      ta: 'உங்கள் குடும்பத்திற்கு பொருந்தும் சமூகப் பிரிவு எது?',
    },
    category: 'demographics',
    sensitivity: 'pii_restricted',
    valueType: 'string',
    placeholder: 'Select category',
    options: ['General', 'OBC', 'SC', 'ST', 'EWS', 'Minority'],
  },
  {
    key: 'bankPassbookReady',
    label: 'Aadhaar-Seeded Bank Account Ready',
    simpleQuestion: {
      en: 'Do you have an active personal/student bank account for direct benefit transfer?',
      ta: 'நேரடி பணப் பரிமாற்றத்திற்கு செயலில் உள்ள வங்கி கணக்கு உள்ளதா?',
    },
    category: 'financial',
    sensitivity: 'pii_restricted',
    valueType: 'boolean',
    placeholder: '',
  },
];

export function createSeedOpportunities(now = Date.now()): Opportunity[] {
  return [
    {
      id: 'opp_merit_scholarship_2026',
      title: 'National Merit & Means Higher Education Scholarship',
      simpleTitle: {
        en: 'College Tuition & Monthly Study Support Scholarship',
        ta: 'உயர்கல்வி உதவித்தொகை மற்றும் கல்விக்கட்டண உதவி',
      },
      provider: 'Department of Higher Education (Sample Fixture)',
      sector: 'government',
      category: 'scholarship',
      regionCode: 'IN',
      geographicScope: {
        countryCode: 'IN',
        stateCode: null,
        district: null,
        label: 'All India (Sample Fixture)',
      },
      targetRoles: ['student', 'parent_guardian'],
      eligibleGroups: ['High school pass-outs', 'Undergraduate students', 'Postgraduate students'],
      whoCanApply: {
        en: 'College or high-school learners aged 17+ from lower-to-middle income families.',
        ta: '17 வயதுக்கு மேற்பட்ட பள்ளி / கல்லூரி மாணவர்கள் (குறைந்த/நடுத்தர வருமான குடும்பம்).',
      },
      summary:
        'Illustrative fixture: annual tuition and living stipend for undergraduate and postgraduate learners from low-to-middle income households.',
      simpleSummary: {
        en: 'Helps pay your college fees and monthly living expenses each year while you study.',
        ta: 'கல்லூரி கட்டணம் மற்றும் மாதாந்திர படிப்பு செலவுகளை செலுத்த உதவும் மாதிரி உதவித்தொகை.',
      },
      benefitSummary: 'Tuition support + annual living stipend (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://scholarships.gov.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: now - 10 * DAY_MS,
      deadlineAt: now + 18 * DAY_MS,
      renewalCycleDays: 365,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_age_min',
            field: 'age',
            operator: 'gte',
            value: 17,
            label: 'Applicant age is at least 17 years',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_edu',
            field: 'educationLevel',
            operator: 'in',
            value: ['high_school', 'undergraduate', 'postgraduate'],
            label: 'Enrolled in or completed high school / university education',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_income',
            field: 'annualHouseholdIncomeUsd',
            operator: 'lte',
            value: 10000,
            label: 'Annual household income within scheme ceiling (<= $10,000 equiv.)',
            isHardRequirement: true,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'identity_proof',
          label: 'Government Photo ID',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'income_certificate',
          label: 'Valid Household Income Certificate',
          mandatory: true,
          maxAgeDays: 365,
        },
        {
          docType: 'academic_transcript',
          label: 'Latest Academic Marksheet / Enrollment Proof',
          mandatory: true,
          maxAgeDays: 365,
        },
      ],
      steps: [
        'Verify latest income certificate is less than 12 months old.',
        'Gather academic marksheet and institution bonafide letter.',
        'Verify actual open dates and submit on the official NSP portal.',
        'Save submission receipt in Vault and set renewal reminder.',
      ],
      simpleSteps: [
        {
          en: 'Check that your family income certificate is less than 1 year old.',
          ta: 'உங்கள் குடும்ப வருமானச் சான்றிதழ் 1 வருடத்திற்குள் எடுக்கப்பட்டதா என சரிபார்க்கவும்.',
        },
        {
          en: 'Keep your latest marksheet and photo ID ready in Document Vault.',
          ta: 'உங்கள் மதிப்பெண் பட்டியல் மற்றும் அடையாள அட்டையை ஆவணப் பெட்டகத்தில் தயாராக வைக்கவும்.',
        },
        {
          en: 'Open the official portal link below and apply before the closing date.',
          ta: 'கீழே உள்ள அதிகாரப்பூர்வ இணையதளத்தில் கடைசி தேதிக்குள் விண்ணப்பிக்கவும்.',
        },
      ],
      commonQuestions: [
        {
          q: {
            en: 'Is this a live government scholarship?',
            ta: 'இது நேரடி அரசு உதவித்தொகையா?',
          },
          a: {
            en: 'No — this entry is a Sample Fixture for demonstration. Check scholarships.gov.in for live official schemes.',
            ta: 'இல்லை — இது விளக்கத்திற்கான மாதிரி பதிவு. நேரடி திட்டங்களுக்கு scholarships.gov.in பார்க்கவும்.',
          },
        },
      ],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-01',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
    {
      id: 'opp_msme_green_grant',
      title: 'MSME Digital & Clean-Tech Modernization Grant',
      simpleTitle: {
        en: 'Small Business Tools & Equipment Support Grant',
        ta: 'சிறு தொழில் கருவிகள் மற்றும் நவீனமயமாக்கல் மானியம்',
      },
      provider: 'Small Enterprise Innovation Fund (Sample Fixture)',
      sector: 'government',
      category: 'business_grant',
      regionCode: 'GLOBAL',
      geographicScope: {
        countryCode: 'GLOBAL',
        stateCode: null,
        district: null,
        label: 'Multi-Region (Sample Fixture)',
      },
      targetRoles: ['entrepreneur', 'homemaker'],
      eligibleGroups: ['Micro & Small Businesses', 'Women Entrepreneurs', 'Home-based makers'],
      whoCanApply: {
        en: 'Adults (18+) running a registered micro or small business.',
        ta: 'பதிவுசெய்யப்பட்ட சிறு தொழில் நடத்தும் 18 வயதுக்கு மேற்பட்டவர்கள்.',
      },
      summary:
        'Illustrative fixture: matching equipment and software adoption grant for micro and small businesses upgrading operations.',
      simpleSummary: {
        en: 'Supports small business owners with part of the cost of new tools, machines, or billing software.',
        ta: 'சிறு தொழில் உரிமையாளர்கள் புதிய இயந்திரங்கள் மற்றும் மென்பொருள் வாங்க உதவும் மாதிரி மானியம்.',
      },
      benefitSummary: 'Capital subsidy on approved tooling & software (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://udyamregistration.gov.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: now - 15 * DAY_MS,
      deadlineAt: now + 32 * DAY_MS,
      renewalCycleDays: null,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_adult',
            field: 'age',
            operator: 'gte',
            value: 18,
            label: 'Applicant is 18 years or older',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_msme',
            field: 'isRegisteredMsme',
            operator: 'eq',
            value: true,
            label: 'Business holds valid micro/small enterprise registration',
            isHardRequirement: true,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'business_registration',
          label: 'Enterprise / Udyam Registration Certificate',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'bank_passbook',
          label: 'Business Bank Account Verification',
          mandatory: true,
          maxAgeDays: 180,
        },
      ],
      steps: [
        'Confirm enterprise registration certificate is uploaded in Vault.',
        'Prepare vendor quotation for modernization equipment.',
        'Verify official program availability on Udyam portal before applying.',
      ],
      simpleSteps: [
        {
          en: 'Upload your business / Udyam registration paper into Document Vault.',
          ta: 'உங்கள் தொழில் பதிவு (Udyam) சான்றிதழை பெட்டகத்தில் சேமிக்கவும்.',
        },
        {
          en: 'Keep your business bank passbook copy ready.',
          ta: 'உங்கள் தொழில் வங்கி கணக்கு புத்தக நகலை தயாராக வைக்கவும்.',
        },
      ],
      commonQuestions: [],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-02',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
    {
      id: 'opp_farmer_climate_subsidy',
      title: 'Precision Irrigation & Climate Resilience Subsidy',
      simpleTitle: {
        en: 'Farm Drip Irrigation & Crop Protection Support',
        ta: 'சொட்டு நீர் பாசனம் மற்றும் பயிர் பாதுகாப்பு விவசாய உதவி',
      },
      provider: 'Agriculture & Farmers Welfare (Sample Fixture)',
      sector: 'government',
      category: 'agricultural_scheme',
      regionCode: 'IN-TN',
      geographicScope: {
        countryCode: 'IN',
        stateCode: 'IN-TN',
        district: null,
        label: 'Tamil Nadu / India (Sample Fixture)',
      },
      targetRoles: ['farmer'],
      eligibleGroups: ['Small & Marginal Farmers', 'Land cultivators'],
      whoCanApply: {
        en: 'Adult farmers (18+) who cultivate or own agricultural land.',
        ta: 'விவசாய நிலம் வைத்திருக்கும் அல்லது சாகுபடி செய்யும் 18 வயதுக்கு மேற்பட்ட விவசாயிகள்.',
      },
      summary:
        'Illustrative fixture: subsidy covering micro-irrigation installation and weather-indexed crop insurance enrollment.',
      simpleSummary: {
        en: 'Helps farmers reduce water costs by installing drip or sprinkler irrigation on their land.',
        ta: 'விவசாய நிலத்தில் சொட்டு நீர் பாசனம் அமைக்க மானியம் பெற உதவும் மாதிரி திட்டம்.',
      },
      benefitSummary: 'Drip/sprinkler irrigation subsidy support (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://pmksy.gov.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: now - 5 * DAY_MS,
      deadlineAt: now + 11 * DAY_MS,
      renewalCycleDays: 365,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_land',
            field: 'ownsAgriculturalLand',
            operator: 'eq',
            value: true,
            label: 'Applicant cultivates or owns agricultural land',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_age_farmer',
            field: 'age',
            operator: 'gte',
            value: 18,
            label: 'Applicant is an adult landholder/cultivator (18+)',
            isHardRequirement: true,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'land_record',
          label: 'Cultivation / Land Record Extract (Patta / Chitta)',
          mandatory: true,
          maxAgeDays: 365,
        },
        {
          docType: 'identity_proof',
          label: 'Government Photo ID',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'bank_passbook',
          label: 'DBT-Linked Bank Passbook',
          mandatory: true,
          maxAgeDays: null,
        },
      ],
      steps: [
        'Verify land record extract is current.',
        'Confirm bank account is DBT-enabled.',
        'Check official PMKSY / State Agriculture office for real enrollment.',
      ],
      simpleSteps: [
        {
          en: 'Keep your latest land patta/record and photo ID ready.',
          ta: 'உங்கள் நில ஆவணம் (பட்டா/சிட்டா) மற்றும் அடையாள அட்டையை தயாராக வைக்கவும்.',
        },
        {
          en: 'Confirm your bank account can receive direct transfers.',
          ta: 'நேரடி வங்கி வரவு (DBT) வசதி உள்ள வங்கி கணக்கை சரிபார்க்கவும்.',
        },
      ],
      commonQuestions: [],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-03',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
    {
      id: 'opp_senior_care_pension',
      title: 'Senior Dignity Pension & Preventive Health Shield',
      simpleTitle: {
        en: 'Monthly Senior Citizen Pension & Health Checkup Support',
        ta: 'மூத்த குடிமக்கள் மாதாந்திர ஓய்வூதியம் மற்றும் மருத்துவ உதவி',
      },
      provider: 'Citizen Welfare Directorate (Sample Fixture)',
      sector: 'government',
      category: 'financial_assistance',
      regionCode: 'GLOBAL',
      geographicScope: {
        countryCode: 'GLOBAL',
        stateCode: null,
        district: null,
        label: 'Multi-Region (Sample Fixture)',
      },
      targetRoles: ['senior_citizen', 'parent_guardian'],
      eligibleGroups: ['Seniors aged 60+', 'Low-income elders'],
      whoCanApply: {
        en: 'Adults aged 60 years or older.',
        ta: '60 வயது மற்றும் அதற்கு மேற்பட்ட மூத்த குடிமக்கள்.',
      },
      summary:
        'Illustrative fixture: monthly indexed pension plus annual preventive health checkup coverage.',
      simpleSummary: {
        en: 'Provides monthly living support and yearly health checkups for elders aged 60 and above.',
        ta: '60 வயதுக்கு மேற்பட்டவர்களுக்கு மாதாந்திர உதவி மற்றும் வருடாந்திர மருத்துவ பரிசோதனை.',
      },
      benefitSummary: 'Monthly pension + preventive health support (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://nsap.nic.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: null,
      deadlineAt: null,
      renewalCycleDays: 365,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_senior_age',
            field: 'age',
            operator: 'gte',
            value: 60,
            label: 'Applicant is 60 years or older',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_senior_income',
            field: 'annualHouseholdIncomeUsd',
            operator: 'lte',
            value: 8000,
            label: 'Household income qualifies under senior welfare threshold',
            isHardRequirement: false,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'age_proof',
          label: 'Verified Age Proof',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'bank_passbook',
          label: 'Pension Disbursement Bank Account Proof',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'residency_proof',
          label: 'Local Residency Proof',
          mandatory: true,
          maxAgeDays: 730,
        },
      ],
      steps: [
        'Confirm age and residency proofs in Vault.',
        'Enroll for annual life-certificate renewal reminder.',
        'Verify official NSAP / State social welfare portal before applying.',
      ],
      simpleSteps: [
        {
          en: 'Keep your age proof and local address proof ready.',
          ta: 'உங்கள் வயது சான்று மற்றும் முகவரி சான்றை தயாராக வைக்கவும்.',
        },
        {
          en: 'Visit your local citizen service center or check the official portal.',
          ta: 'அருகிலுள்ள இ-சேவை மையம் அல்லது அதிகாரப்பூர்வ இணையதளத்தில் விண்ணப்பிக்கவும்.',
        },
      ],
      commonQuestions: [],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-04',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
    {
      id: 'opp_accessible_assistive_grant',
      title: 'Assistive Technology & Career Mobility Fellowship',
      simpleTitle: {
        en: 'Assistive Tools & Skill Voucher for Persons with Disability',
        ta: 'மாற்றுத்திறனாளிகளுக்கான உதவி கருவிகள் மற்றும் திறன் பயிற்சி உதவி',
      },
      provider: 'Inclusive Futures Foundation (Sample Fixture)',
      sector: 'nonprofit',
      category: 'training_programme',
      regionCode: 'GLOBAL',
      geographicScope: {
        countryCode: 'GLOBAL',
        stateCode: null,
        district: null,
        label: 'Multi-Region (Sample Fixture)',
      },
      targetRoles: ['person_with_disability', 'job_seeker', 'employee', 'student'],
      eligibleGroups: ['Persons with Disability (16+)', 'Remote job seekers'],
      whoCanApply: {
        en: 'Individuals aged 16+ holding a valid disability / UDID certificate.',
        ta: 'செல்லுபடியாகும் மாற்றுத்திறனாளி / UDID சான்றிதழ் உள்ள 16+ வயதினர்.',
      },
      summary:
        'Illustrative fixture: covers adaptive hardware, screen-reader tools, and remote-work certification stipends.',
      simpleSummary: {
        en: 'Helps pay for helpful work/study devices and skill training courses.',
        ta: 'படிப்பு மற்றும் வேலைக்கு உதவும் கருவிகள் மற்றும் பயிற்சி கட்டணம் பெற உதவுகிறது.',
      },
      benefitSummary: 'Assistive gear & certification support (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://www.swavlambancard.gov.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: now - 3 * DAY_MS,
      deadlineAt: now + 25 * DAY_MS,
      renewalCycleDays: null,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_pwd_cert',
            field: 'hasDisabilityCertificate',
            operator: 'eq',
            value: true,
            label: 'Holds valid disability / UDID certificate',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_pwd_age',
            field: 'age',
            operator: 'gte',
            value: 16,
            label: 'Applicant is 16 years or older',
            isHardRequirement: true,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'disability_certificate',
          label: 'Official Disability / UDID Certificate',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'identity_proof',
          label: 'Government Photo ID',
          mandatory: true,
          maxAgeDays: null,
        },
      ],
      steps: [
        'Attach valid disability certificate in encrypted Vault.',
        'Select assistive device or certification track.',
        'Verify official portal details before submitting externally.',
      ],
      simpleSteps: [
        {
          en: 'Save your disability / UDID certificate in Document Vault.',
          ta: 'உங்கள் மாற்றுத்திறனாளி / UDID சான்றிதழை பெட்டகத்தில் சேமிக்கவும்.',
        },
      ],
      commonQuestions: [],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-05',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
    {
      id: 'opp_workforce_reskilling_fellowship',
      title: 'AI & Green Skills Career Transition Apprenticeship',
      simpleTitle: {
        en: 'Paid Job Training & Apprenticeship in Digital & Solar Skills',
        ta: 'வேலைவாய்ப்புக்கான டிஜிட்டல் மற்றும் சோலார் திறன் பயிற்சி',
      },
      provider: 'National Workforce Skills Alliance (Sample Fixture)',
      sector: 'private',
      category: 'skill_development',
      regionCode: 'GLOBAL',
      geographicScope: {
        countryCode: 'GLOBAL',
        stateCode: null,
        district: null,
        label: 'Multi-Region (Sample Fixture)',
      },
      targetRoles: ['job_seeker', 'employee', 'homemaker', 'general_citizen'],
      eligibleGroups: ['Job seekers', 'Career switchers', 'Homemakers returning to work'],
      whoCanApply: {
        en: 'Adults aged 18+ seeking paid reskilling and job placement support.',
        ta: 'திறன் பயிற்சி மற்றும் வேலைவாய்ப்பு தேடும் 18 வயதுக்கு மேற்பட்டவர்கள்.',
      },
      summary:
        'Illustrative fixture: employer-backed apprenticeship & reskilling track with exam fee waiver.',
      simpleSummary: {
        en: 'Learn job-ready digital or solar energy skills with training support.',
        ta: 'வேலைக்கு உதவும் கணினி மற்றும் சோலார் தொழில்நுட்ப பயிற்சி.',
      },
      benefitSummary: 'Paid apprenticeship + exam fee waiver (Sample Fixture)',
      benefitAmountText: null,
      sourceUrl: 'https://www.skillindia.gov.in/',
      verificationStatus: 'sample_fixture',
      isSampleFixture: true,
      lastVerifiedAt: null,
      opensAt: now - 12 * DAY_MS,
      deadlineAt: now + 9 * DAY_MS,
      renewalCycleDays: null,
      eligibilityRule: {
        type: 'and',
        rules: [
          {
            type: 'rule',
            id: 'r_work_age_min',
            field: 'age',
            operator: 'gte',
            value: 18,
            label: 'Applicant is at least 18 years old',
            isHardRequirement: true,
          },
          {
            type: 'rule',
            id: 'r_work_age_max',
            field: 'age',
            operator: 'lte',
            value: 58,
            label: 'Applicant is within active workforce age bracket (<= 58)',
            isHardRequirement: false,
          },
        ],
      },
      requiredDocuments: [
        {
          docType: 'identity_proof',
          label: 'Government Photo ID',
          mandatory: true,
          maxAgeDays: null,
        },
        {
          docType: 'academic_transcript',
          label: 'Highest Qualification Certificate',
          mandatory: false,
          maxAgeDays: null,
        },
      ],
      steps: [
        'Confirm ID proof is ready in Vault.',
        'Select preferred career track (Digital Operations or Solar Tech).',
        'Verify live batches on official Skill India portal.',
      ],
      simpleSteps: [
        {
          en: 'Make sure your photo ID is saved in Document Vault.',
          ta: 'உங்கள் புகைப்பட அடையாள அட்டையை பெட்டகத்தில் சேமிக்கவும்.',
        },
      ],
      commonQuestions: [],
      provenance: {
        connectorId: 'dev-sample-seed',
        sourceType: 'dev_fixture',
        sourceRecordId: 'seed-06',
        fetchedAt: now,
        verifiedBy: 'none',
        termsRespected: true,
      },
    },
  ];
}

export function createSampleIntents(now = Date.now()): UserIntent[] {
  return [
    {
      id: 'intent_continuity_starter',
      title: 'Discover eligible opportunities & close document gaps',
      category: 'financial_assistance',
      notes: 'Baseline continuity goal: identify high-confidence matches and prevent missed deadlines.',
      status: 'active',
      linkedRoleSlugs: ['general_citizen'],
      targetDate: now + 30 * DAY_MS,
      createdAt: now,
      updatedAt: now,
    },
  ];
}
