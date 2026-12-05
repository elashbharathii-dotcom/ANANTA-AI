-- ANANTA AI — Initial Trusted Source Registry Seed
-- Reflects verified API/terms availability (no assumed open APIs, no fabricated opportunities).

INSERT INTO opportunity_sources (
    source_id,
    organisation_name,
    official_url,
    allowed_domains,
    source_category,
    access_method,
    access_permission_and_terms,
    permission_verified_at,
    update_frequency,
    source_reliability_status,
    rate_limit_rpm
) VALUES
(
    'data_gov_in',
    'Open Government Data (OGD) Platform India — NIC',
    'https://data.gov.in',
    ARRAY['data.gov.in', 'api.data.gov.in'],
    'open_government_data',
    'api',
    'Self-service Developer API key required (My Account); Government Open Data License - India (GODL) attribution mandatory.',
    NOW(),
    '0 */12 * * *',
    'trusted_active',
    30
),
(
    'data_tn_gov_in',
    'Tamil Nadu Open Government Data Portal (TNeGA)',
    'https://data.tn.gov.in',
    ARRAY['data.tn.gov.in'],
    'state_portal',
    'api',
    'Public OGD catalog APIs under GODL attribution terms for statistical & metadata datasets; TNSSP portal excluded from scraping.',
    NOW(),
    '0 0 * * *',
    'trusted_active',
    20
),
(
    'myscheme_gov_in',
    'myScheme — Digital India Corporation (MeitY)',
    'https://www.myscheme.gov.in',
    ARRAY['www.myscheme.gov.in', 'myscheme.gov.in', 'apisetu.gov.in'],
    'government_scheme_portal',
    'api',
    'Requires formal MeitY API Setu (apisetu.gov.in) Consumer onboarding/approval; links must resolve directly to myscheme.gov.in.',
    NOW(),
    '0 */12 * * *',
    'paused_terms_review',
    20
),
(
    'ncs_india',
    'National Career Service (Ministry of Labour & Employment)',
    'https://www.ncs.gov.in',
    ARRAY['www.ncs.gov.in', 'ncs.gov.in', 'apisetu.gov.in'],
    'employment_portal',
    'api',
    'No anonymous open feed; requires API Setu onboarding or formal MoU with Directorate General of Employment (diremp.dge@gov.in).',
    NOW(),
    '0 6 * * *',
    'paused_terms_review',
    20
),
(
    'nsp_india',
    'National Scholarship Portal (MeitY / NIC)',
    'https://scholarships.gov.in',
    ARRAY['scholarships.gov.in'],
    'scholarship_portal',
    'manual_document',
    'No public developer REST API; automated scraping prohibited under portal terms. Curated via official PDF guidelines or authorized NIC partnership.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'ugc_aicte_institutional',
    'University Grants Commission (UGC) & AICTE Official Circulars',
    'https://www.ugc.gov.in',
    ARRAY['www.ugc.gov.in', 'www.aicte-india.org'],
    'university_institutional',
    'manual_document',
    'No public scholarship API or RSS feed; GIGW policies restrict automated scraping. Curated from official published PDF circulars or explicit permission.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;
