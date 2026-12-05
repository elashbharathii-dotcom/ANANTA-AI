-- ANANTA AI 2.0 — Migration 022: Stage 4 National Source Registry Allowlist Expansion (500+ Verified Opportunities)
-- Safe, non-destructive, idempotent across Supabase PostgreSQL 15/16+ and local PGlite.

-- 1. Register verified corporate CSR, philanthropic trust & national loan portal sources
INSERT INTO opportunity_sources (
    source_id, organisation_name, official_url, allowed_domains, source_category,
    access_method, access_permission_and_terms, permission_verified_at,
    update_frequency, source_reliability_status, rate_limit_rpm
) VALUES
(
    'vidyalakshmi_jansamarth',
    'PM Vidyalaxmi & JanSamarth National Credit-Linked Education Loan Subsidy Portals',
    'https://www.jansamarth.in',
    ARRAY[
        'www.jansamarth.in', 'jansamarth.in', 'www.vidyalakshmi.co.in', 'pmvidyalaxmi.co.in',
        'nbcfdc.gov.in', 'nsfdc.nic.in', 'nstfdc.tribal.gov.in', 'nhfdc.nic.in'
    ],
    'government_scheme_portal',
    'manual_document',
    'Official Govt of India JanSamarth, Vidyalakshmi & National Development Finance Corporation education loan subsidy portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'ffe_india_foundation',
    'Foundation For Excellence (FFE) India Engineering & Medical Scholarships',
    'https://ffe.org',
    ARRAY['ffe.org', 'www.ffe.org'],
    'nonprofit_verified',
    'manual_document',
    'Official Foundation For Excellence India verified scholarship prospectus for BE/BTech/MBBS scholars.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'private_corporate_csr_india',
    'Verified Indian Philanthropic Trusts & Corporate CSR Foundations (JSW, Mahindra, Tata Trusts, Siemens, Hero, IDFC, Rolls-Royce, Inlaks)',
    'https://www.tatatrusts.org',
    ARRAY[
        'www.tatatrusts.org', 'tatatrusts.org', 'www.jsw.in', 'jsw.in',
        'www.mahindra.com', 'kcmet.org', 'www.kcmet.org', 'www.inlaksfoundation.org',
        'www.akdn.org', 'www.ramankantmunjalfoundation.org', 'new.siemens.com',
        'www.rolls-royce.com', 'www.idfcfirstbank.com', 'www.hdfcbank.com',
        'www.sbifoundation.in', 'www.infosys.com', 'www.tcs.com', 'www.hclfoundation.org',
        'www.swamidayanand.org', 'www.icicifoundation.org', 'www.axisbankfoundation.org',
        'www.citibank.co.in', 'www.virtusa.com'
    ],
    'nonprofit_verified',
    'manual_document',
    'Official verified corporate CSR & Indian philanthropic educational trust portals; zero credential scraping.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;

-- 2. Expand Central Research, Ministries & University official institutional allowlists cleanly
UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY[
        'csirhrdg.res.in', 'dbtindia.gov.in', 'dst.gov.in', 'icmr.gov.in', 'nidhi-prayas.in',
        'aim.gov.in', 'niti.gov.in', 'yuva.mygov.in', 'texmin.nic.in', 'tourism.gov.in',
        'depwd.gov.in', 'socialjustice.gov.in', 'tribal.gov.in', 'minorityaffairs.gov.in',
        'ddk.ddugky.gov.in', 'ddugky.gov.in', 'nabard.org'
    ]
)
WHERE source_id = 'education_gov_in' AND NOT ('csirhrdg.res.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY[
        'iitr.ac.in', 'iitg.ac.in', 'iith.ac.in', 'iima.ac.in', 'iimb.ac.in', 'iimcal.ac.in',
        'iiserpune.ac.in', 'iiserkol.ac.in', 'niser.ac.in', 'bits-pilani.ac.in', 'cusat.ac.in',
        'unom.ac.in', 'b-u.ac.in', 'mkuniversity.ac.in', 'osmania.ac.in', 'unipune.ac.in',
        'caluniv.ac.in', 'aiims.edu', 'jipmer.edu.in'
    ]
)
WHERE source_id = 'university_scholarship_pages' AND NOT ('iitr.ac.in' = ANY(allowed_domains));

-- 3. Expand State official `.gov.in` domains cleanly for Stage 4 schemes
UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY['dge.tn.gov.in', 'scd.tn.gov.in', 'bcmbcmw.tn.gov.in', 'tnsocialwelfare.tn.gov.in', 'tnadwelfare.tn.gov.in']
)
WHERE source_id = 'tn_pudhumai_penn' AND NOT ('dge.tn.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY['dce.kerala.gov.in', 'minoritywelfare.kerala.gov.in', 'kerala.gov.in']
)
WHERE source_id = 'kerala_egrantz' AND NOT ('dce.kerala.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY['kmdc.karnataka.gov.in', 'swdservices.karnataka.gov.in', 'karnataka.gov.in']
)
WHERE source_id = 'karnataka_ssp' AND NOT ('swdservices.karnataka.gov.in' = ANY(allowed_domains));
