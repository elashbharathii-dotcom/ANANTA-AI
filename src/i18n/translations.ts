import type { LocaleCode, LocalizedText, OpportunityCategory } from '../domain/schemas';

export const SUPPORTED_LOCALES: Array<{
  code: LocaleCode;
  label: string;
  nativeLabel: string;
  speechLang: string;
}> = [
  { code: 'en', label: 'English', nativeLabel: 'English', speechLang: 'en-IN' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', speechLang: 'ta-IN' },
];

export const PLANNED_INDIAN_LANGUAGES = [
  'Hindi (हिन्दी)',
  'Telugu (తెలుగు)',
  'Kannada (ಕನ್ನಡ)',
  'Malayalam (മലയാളം)',
  'Bengali (বাংলা)',
  'Marathi (मराठी)',
];

export interface UiDictionary {
  brandName: string;
  tagline: string;
  navDiscover: string;
  navHub: string;
  navVault: string;
  navRoles: string;
  navPrivacy: string;
  simpleMode: string;
  detailedMode: string;
  listenAloud: string;
  stopListening: string;
  voiceSearch: string;
  listeningNow: string;
  searchPlaceholder: string;
  savedTab: string;
  recentTab: string;
  allTab: string;
  recommendedTab: string;
  openForApplications: string;
  closingSoon: string;
  closed: string;
  notYetVerified: string;
  moreInfoNeeded: string;
  sampleFixtureLabel: string;
  officiallyVerifiedLabel: string;
  whoCanApply: string;
  benefits: string;
  eligibilityRequirements: string;
  requiredDocuments: string;
  applicationProcedure: string;
  importantDates: string;
  officialApplicationLink: string;
  sourceVerificationDetails: string;
  commonQuestions: string;
  saveOpportunity: string;
  savedOpportunity: string;
  checkMyEligibility: string;
  getHelpApplying: string;
  backToDiscovery: string;
  oneQuestionPrompt: string;
  categoryLabels: Record<string, string>;
}

export const DICTIONARIES: Record<LocaleCode, UiDictionary> = {
  en: {
    brandName: 'ANANTA AI',
    tagline: 'Infinite Possibilities. Intelligent Guidance.',
    navDiscover: 'Discover',
    navHub: 'Continuity Hub',
    navVault: 'Document Vault',
    navRoles: 'Roles & Profile',
    navPrivacy: 'Privacy & Backup',
    simpleMode: 'Simple Mode',
    detailedMode: 'Detailed Mode',
    listenAloud: 'Listen',
    stopListening: 'Stop',
    voiceSearch: 'Voice Search',
    listeningNow: 'Listening… Speak now',
    searchPlaceholder:
      'Search in plain words (e.g. college scholarship, farm drip subsidy, job training)',
    savedTab: 'Saved',
    recentTab: 'Recently Viewed',
    allTab: 'All Opportunities',
    recommendedTab: 'Recommended for You',
    openForApplications: 'Open for applications',
    closingSoon: 'Closing soon',
    closed: 'Closed',
    notYetVerified: 'Not yet verified',
    moreInfoNeeded: 'More information needed',
    sampleFixtureLabel: 'Sample Fixture',
    officiallyVerifiedLabel: 'Officially Verified',
    whoCanApply: 'Who can apply',
    benefits: 'Benefits',
    eligibilityRequirements: 'Eligibility requirements',
    requiredDocuments: 'Required documents',
    applicationProcedure: 'How to apply (Step by step)',
    importantDates: 'Important dates',
    officialApplicationLink: 'Official application portal',
    sourceVerificationDetails: 'Source verification & provenance',
    commonQuestions: 'Common questions',
    saveOpportunity: 'Save opportunity',
    savedOpportunity: 'Saved',
    checkMyEligibility: 'Check my eligibility',
    getHelpApplying: 'Get help applying',
    backToDiscovery: 'Back to Opportunity Discovery',
    oneQuestionPrompt: 'Quick Eligibility Check — One Question at a Time',
    categoryLabels: {
      scholarship: 'Scholarships',
      government_scheme: 'Government Schemes',
      private_scholarship: 'Private Scholarships',
      job: 'Jobs',
      internship: 'Internships',
      skill_development: 'Skill Development',
      business_grant: 'Business Grants',
      entrepreneurship: 'Entrepreneurship',
      agricultural_scheme: 'Agricultural Schemes',
      financial_assistance: 'Financial Assistance',
      training_programme: 'Training Programmes',
      other_verified: 'Other Verified',
    },
  },
  ta: {
    brandName: 'அனந்தா AI (ANANTA)',
    tagline: 'எல்லையற்ற வாய்ப்புகள். அறிவார்ந்த வழிகாட்டுதல்.',
    navDiscover: 'வாய்ப்புகள் தேடல்',
    navHub: 'தொடர் கண்காணிப்பு',
    navVault: 'ஆவணப் பெட்டகம்',
    navRoles: 'பங்குகள் & விவரம்',
    navPrivacy: 'தனியுரிமை & காப்பு',
    simpleMode: 'எளிய முறை',
    detailedMode: 'விரிவான முறை',
    listenAloud: 'கேட்கவும்',
    stopListening: 'நிறுத்து',
    voiceSearch: 'குரல் தேடல்',
    listeningNow: 'கேட்கிறது… பேசுங்கள்',
    searchPlaceholder:
      'எளிய தமிழில் அல்லது ஆங்கிலத்தில் தேடுங்கள் (உதா: உதவித்தொகை, விவசாயம், வேலை)',
    savedTab: 'சேமித்தவை',
    recentTab: 'சமீபத்தில் பார்த்தவை',
    allTab: 'அனைத்து வாய்ப்புகள்',
    recommendedTab: 'உங்களுக்குப் பொருத்தமானவை',
    openForApplications: 'விண்ணப்பிக்கத் திறந்துள்ளது',
    closingSoon: 'விரைவில் முடிவடைகிறது',
    closed: 'மூடப்பட்டது',
    notYetVerified: 'இன்னும் சரிபார்க்கப்படவில்லை',
    moreInfoNeeded: 'கூடுதல் தகவல் தேவை',
    sampleFixtureLabel: 'மாதிரி பதிவு',
    officiallyVerifiedLabel: 'அதிகாரப்பூர்வமாக சரிபார்க்கப்பட்டது',
    whoCanApply: 'யார் விண்ணப்பிக்கலாம்',
    benefits: 'கிடைக்கும் நன்மைகள்',
    eligibilityRequirements: 'தகுதி நிபந்தனைகள்',
    requiredDocuments: 'தேவையான ஆவணங்கள்',
    applicationProcedure: 'விண்ணப்பிக்கும் முறை (படிப்படியாக)',
    importantDates: 'முக்கிய தேதிகள்',
    officialApplicationLink: 'அதிகாரப்பூர்வ இணையதளம்',
    sourceVerificationDetails: 'ஆதார சரிபார்ப்பு விவரம்',
    commonQuestions: 'அடிக்கடி கேட்கப்படும் கேள்விகள்',
    saveOpportunity: 'வாய்ப்பைச் சேமி',
    savedOpportunity: 'சேமிக்கப்பட்டது',
    checkMyEligibility: 'என் தகுதியைச் சரிபார்',
    getHelpApplying: 'விண்ணப்பிக்க உதவி பெறு',
    backToDiscovery: 'வாய்ப்பு தேடலுக்குத் திரும்பு',
    oneQuestionPrompt: 'விரைவு தகுதி சரிபார்ப்பு — ஒரு நேரத்தில் ஒரு கேள்வி',
    categoryLabels: {
      scholarship: 'கல்வி உதவித்தொகை',
      government_scheme: 'அரசு திட்டங்கள்',
      private_scholarship: 'தனியார் உதவித்தொகை',
      job: 'வேலைவாய்ப்புகள்',
      internship: 'பயிற்சி வேலை',
      skill_development: 'திறன் மேம்பாடு',
      business_grant: 'தொழில் மானியங்கள்',
      entrepreneurship: 'தொழில்முனைவு',
      agricultural_scheme: 'விவசாயத் திட்டங்கள்',
      financial_assistance: 'நிதி உதவி & ஓய்வூதியம்',
      training_programme: 'பயிற்சித் திட்டங்கள்',
      other_verified: 'பிற சரிபார்க்கப்பட்டவை',
    },
  },
};

export function t(locale: LocaleCode): UiDictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES.en;
}

export function pickLocalized(
  text: LocalizedText | undefined,
  fallback: string,
  locale: LocaleCode,
): string {
  if (!text) return fallback;
  if (locale === 'ta' && text.ta) return text.ta;
  return text.en || fallback;
}

export const DISCOVERY_CATEGORIES: Array<{
  id: OpportunityCategory;
  aliases: OpportunityCategory[];
}> = [
  { id: 'scholarship', aliases: ['scholarship', 'admission'] },
  { id: 'government_scheme', aliases: ['government_scheme', 'welfare'] },
  { id: 'private_scholarship', aliases: ['private_scholarship'] },
  { id: 'job', aliases: ['job'] },
  { id: 'internship', aliases: ['internship'] },
  { id: 'skill_development', aliases: ['skill_development'] },
  { id: 'business_grant', aliases: ['business_grant', 'grant'] },
  { id: 'entrepreneurship', aliases: ['entrepreneurship', 'funding'] },
  { id: 'agricultural_scheme', aliases: ['agricultural_scheme', 'subsidy'] },
  { id: 'financial_assistance', aliases: ['financial_assistance', 'pension'] },
  { id: 'training_programme', aliases: ['training_programme'] },
  { id: 'other_verified', aliases: ['other_verified', 'custom'] },
];
