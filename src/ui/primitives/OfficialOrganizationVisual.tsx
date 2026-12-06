import { useState } from 'react';
import { Award, Building2, Globe, GraduationCap, Landmark, ShieldCheck } from 'lucide-react';
import type { Opportunity } from '../../domain/schemas';
import { isSafeHttpUrl } from '../../engine/continuity';

interface OfficialOrganizationVisualProps {
  opportunity: Pick<
    Opportunity,
    | 'title'
    | 'provider'
    | 'sector'
    | 'category'
    | 'sourceUrl'
    | 'applicationUrl'
    | 'officialLogoUrl'
    | 'officialSchemeImageUrl'
    | 'verificationStatus'
  >;
  heightClass?: string;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'official-portal';
  }
}

function buildOrgMonogram(provider: string, domain: string): string {
  if (/scholarships\.gov\.in/i.test(domain)) return 'NSP';
  if (/aicte/i.test(provider) || /aicte/i.test(domain)) return 'AICTE';
  if (/ugc/i.test(provider) || /ugc/i.test(domain)) return 'UGC';
  if (/tamil nadu|\bTN\b/i.test(provider)) return 'GOV TN';
  if (/ministry of education|education/i.test(provider)) return 'MOE GOI';
  const words = provider
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['of', 'the', 'and', 'for', 'india', 'dept', 'department'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0]![0]}${words[1]![0]}${words[2]?.[0] ?? ''}`.toUpperCase();
  }
  return (words[0] ?? 'ORG').slice(0, 4).toUpperCase();
}

export function OfficialOrganizationVisual({
  opportunity,
  heightClass = 'h-[126px]',
}: OfficialOrganizationVisualProps) {
  const [imgError, setImgError] = useState(false);

  const remoteVisual =
    opportunity.officialSchemeImageUrl && isSafeHttpUrl(opportunity.officialSchemeImageUrl)
      ? opportunity.officialSchemeImageUrl
      : opportunity.officialLogoUrl && isSafeHttpUrl(opportunity.officialLogoUrl)
        ? opportunity.officialLogoUrl
        : null;

  const domain = extractDomain(opportunity.applicationUrl ?? opportunity.sourceUrl);
  const monogram = buildOrgMonogram(opportunity.provider, domain);

  const IconComponent =
    opportunity.sector === 'government'
      ? Landmark
      : opportunity.sector === 'private'
        ? Building2
        : opportunity.category === 'scholarship'
          ? GraduationCap
          : Award;

  const palette =
    opportunity.sector === 'government'
      ? 'from-[#E8F1FF] via-[#F2F7FF] to-[#E2ECFF] text-[#0F3C91]'
      : opportunity.sector === 'private'
        ? 'from-[#ECFDF5] via-[#F4FBF8] to-[#E0F2FE] text-[#065F46]'
        : 'from-[#F5F3FF] via-[#F9F8FF] to-[#EEF2FF] text-[#4338CA]';

  if (remoteVisual && !imgError) {
    return (
      <div className={`relative flex ${heightClass} w-full items-center justify-center overflow-hidden bg-gradient-to-br ${palette} p-4`}>
        <img
          src={remoteVisual}
          alt={`${opportunity.provider} official emblem`}
          onError={() => setImgError(true)}
          className="max-h-full max-w-[78%] object-contain"
        />
        <span className="absolute bottom-2 right-2.5 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#1E3A8A] shadow-xs">
          <Globe className="h-3 w-3" aria-hidden="true" />
          {domain}
        </span>
      </div>
    );
  }

  return (
    <div
      aria-label={`${opportunity.provider} (${domain})`}
      className={`relative flex ${heightClass} w-full flex-col justify-between overflow-hidden bg-gradient-to-br ${palette} px-3.5 pb-3 pt-10`}
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/95 shadow-xs ring-1 ring-black/5">
          <IconComponent className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-extrabold tracking-wide uppercase">
            {monogram}
          </p>
          <p className="truncate text-[11px] font-medium opacity-85">
            {opportunity.provider}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 text-[10px] font-semibold">
        <span className="inline-flex items-center gap-1 truncate rounded-full bg-white/88 px-2 py-0.5 text-[#1E293B]">
          <Globe className="h-3 w-3 shrink-0 text-[#1455E8]" aria-hidden="true" />
          <span className="truncate">{domain}</span>
        </span>
        {opportunity.verificationStatus === 'officially_verified' && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[#047857]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Official
          </span>
        )}
      </div>
    </div>
  );
}
