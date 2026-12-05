import type { AuthUser, ProfileAttribute } from '../../domain/schemas';
import type { OpportunityAssessment } from '../../engine/continuity';
import { AIAssistantPanel } from './AIAssistantPanel';
import type { AppRouteTab } from './AppSidebar';
import { FeatureNavigation } from './FeatureNavigation';
import { HeroBanner } from './HeroBanner';
import { PromotionalCard } from './PromotionalCard';
import { ScholarshipSection } from './ScholarshipSection';
import { StatisticsOverview } from './StatisticsOverview';
import { StudentProfileCard } from './StudentProfileCard';

interface DashboardViewProps {
  assessments: OpportunityAssessment[];
  attributes: ProfileAttribute[];
  currentUser: AuthUser | null;
  sourceCount: number;
  onNavigate: (tab: AppRouteTab) => void;
  onOpenDetail: (opportunityId: string) => void;
  onOpenChat: (initialPrompt?: string) => void;
  onOpenGuidanceDrawer: () => void;
}

function readStr(attrs: ProfileAttribute[], key: string): string {
  const found = attrs.find((a) => a.key === key)?.value;
  return typeof found === 'string' ? found.trim() : '';
}

function readNum(attrs: ProfileAttribute[], key: string): number | null {
  const found = attrs.find((a) => a.key === key)?.value;
  return typeof found === 'number' ? found : null;
}

const REGION_DISPLAY: Record<string, string> = {
  IN: 'All India',
  'IN-TN': 'Tamil Nadu',
  'IN-KA': 'Karnataka',
  'IN-KL': 'Kerala',
  'IN-MH': 'Maharashtra',
  'IN-AP': 'Andhra Pradesh',
  'IN-TG': 'Telangana',
  'IN-UP': 'Uttar Pradesh',
  'IN-BR': 'Bihar',
  'IN-WB': 'West Bengal',
  'IN-OR': 'Odisha',
  'IN-RJ': 'Rajasthan',
  'IN-MP': 'Madhya Pradesh',
  'IN-GJ': 'Gujarat',
  'IN-AS': 'Assam',
  'IN-DL': 'Delhi NCR',
};

const INCOME_BRACKET_LABELS: Record<string, string> = {
  below_1_lakh: '< ₹1,00,000 / yr',
  '1_to_2_5_lakh': '₹1L – ₹2.5L',
  '2_5_to_5_lakh': '₹2.5L – ₹5L',
  '5_to_8_lakh': '₹5L – ₹8L',
  above_8_lakh: 'Above ₹8L',
};

export function DashboardView({
  assessments,
  attributes,
  currentUser,
  sourceCount,
  onNavigate,
  onOpenDetail,
  onOpenChat,
  onOpenGuidanceDrawer,
}: DashboardViewProps) {
  const realAssessments = assessments.filter((a) => !a.opportunity.isSampleFixture);
  const totalScholarships = realAssessments.length;
  const verifiedCount = realAssessments.filter(
    (a) => a.opportunity.verificationStatus === 'officially_verified',
  ).length;
  const matchedCount = realAssessments.filter(
    (a) =>
      a.eligibility.status === 'eligible' ||
      a.eligibility.status === 'possibly_eligible',
  ).length;
  const deadlinesCount = realAssessments.filter(
    (a) =>
      a.statusLabel === 'Closing soon' ||
      (a.daysUntilDeadline !== null && a.daysUntilDeadline >= 0 && a.daysUntilDeadline <= 45),
  ).length;

  const fullName =
    currentUser?.displayName || readStr(attributes, 'fullName') || 'Student Scholar';
  const firstName = fullName.split(/\s+/)[0] || 'Scholar';

  const courseName =
    readStr(attributes, 'courseName') ||
    (readStr(attributes, 'courseType')
      ? `${readStr(attributes, 'educationLevel') || 'UG'} · ${readStr(attributes, 'courseType')}`.replace(/_/g, ' ')
      : readStr(attributes, 'educationLevel').replace(/_/g, ' ') || 'Complete Academic Profile');

  const regionCode = readStr(attributes, 'regionCode');
  const district = readStr(attributes, 'district');
  const stateLabel = regionCode ? REGION_DISPLAY[regionCode] ?? regionCode : 'India (Select State)';
  const locationLabel = district ? `${district}, ${stateLabel}` : stateLabel;

  const incomeRangeKey = readStr(attributes, 'familyIncomeRange');
  const incomeInr = readNum(attributes, 'annualHouseholdIncomeInr');
  const incomeLabel = incomeRangeKey
    ? INCOME_BRACKET_LABELS[incomeRangeKey] ?? incomeRangeKey
    : incomeInr !== null
      ? `₹${incomeInr.toLocaleString('en-IN')}`
      : 'Not specified';

  const trackedProfileKeys = [
    'regionCode',
    'educationLevel',
    'courseType',
    'gender',
    'academicScorePercent',
    'annualHouseholdIncomeInr',
    'socialCategory',
    'institutionName',
    'district',
    'dateOfBirth',
  ];
  const filledKeys = trackedProfileKeys.filter((k) =>
    attributes.some((a) => a.key === k),
  ).length + (currentUser ? 2 : 0);
  const completionPercent = Math.min(100, Math.round((filledKeys / 12) * 100));

  return (
    <div className="space-y-4">
      {/* Row 1: Hero Banner (Left 9 Cols) + Student Profile Card (Right 3 Cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        <div className="lg:col-span-9">
          <HeroBanner
            onStartChat={() => onNavigate('chat')}
            onExploreScholarships={() => onNavigate('discover')}
          />
        </div>
        <div className="lg:col-span-3">
          <StudentProfileCard
            name={fullName}
            verified={Boolean(currentUser)}
            degreeCourse={courseName}
            completionPercent={completionPercent}
            locationLabel={locationLabel}
            incomeLabel={incomeLabel}
            onEditProfile={() => onNavigate('roles')}
          />
        </div>
      </div>

      {/* Row 2: Four Real-Data Statistics Cards */}
      <StatisticsOverview
        totalScholarships={totalScholarships}
        verifiedCount={verifiedCount}
        matchedCount={matchedCount}
        deadlinesCount={deadlinesCount}
        officialSourcesCount={sourceCount}
      />

      {/* Row 3 & 4: Top Scholarships + Bottom Feature Strip (Left 9 Cols) & AI Assistant + Promo Card (Right 3 Cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        <div className="flex flex-col justify-between gap-4 lg:col-span-9">
          <ScholarshipSection
            assessments={assessments}
            onViewAll={() => onNavigate('discover')}
            onOpenDetail={onOpenDetail}
          />
          <FeatureNavigation
            onSmartDiscovery={() => onNavigate('discover')}
            onEligibilityCheck={() =>
              onOpenChat('Check which verified scholarships I am eligible for and list missing criteria.')
            }
            onDocumentAnalysis={() => onNavigate('universal')}
            onApplicationGuide={onOpenGuidanceDrawer}
            onDeadlineAlerts={() => onNavigate('notifications')}
            onTrackProgress={() => onNavigate('hub')}
          />
        </div>

        <div className="flex flex-col justify-between gap-4 lg:col-span-3">
          <AIAssistantPanel
            studentFirstName={firstName}
            onFindScholarships={() =>
              onOpenChat('Find verified Indian scholarships and schemes matching my profile.')
            }
            onCheckEligibility={() =>
              onOpenChat('Run a 4-state eligibility check against my academic and household profile.')
            }
            onMyApplications={() => onNavigate('tracker')}
            onUploadDocuments={() => onNavigate('vault')}
            onOpenChat={() => onNavigate('chat')}
          />
          <PromotionalCard onClick={() => onNavigate('discover')} />
        </div>
      </div>
    </div>
  );
}
