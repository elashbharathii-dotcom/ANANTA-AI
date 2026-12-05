-- ANANTA AI — Migration 015: National Agriculture, Entrepreneurship/MSME, University, Skilling & State Welfare Portals
-- Idempotent across both Supabase PostgreSQL 15/16+ and local embedded PGlite.

INSERT INTO opportunity_sources (
    source_id, organisation_name, official_url, allowed_domains, source_category,
    access_method, access_permission_and_terms, permission_verified_at,
    update_frequency, source_reliability_status, rate_limit_rpm
) VALUES
(
    'agricoop_india',
    'Ministry of Agriculture & Farmers Welfare, Fisheries, Animal Husbandry & MNRE (Govt of India)',
    'https://agricoop.nic.in',
    ARRAY[
        'agricoop.nic.in', 'pmkisan.gov.in', 'pmfby.gov.in', 'pmksy.gov.in',
        'agriinfra.dac.gov.in', 'soilhealth.dac.gov.in', 'agrimachinery.nic.in',
        'enam.gov.in', 'mnre.gov.in', 'dof.gov.in', 'dahd.nic.in', 'icar.org.in', 'nabard.org'
    ],
    'government_scheme_portal',
    'manual_document',
    'Official Central agricultural, irrigation, crop insurance, fisheries & dairy subsidy portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'msme_startup_india',
    'Startup India (DPIIT), Ministry of MSME, KVIC, MoFPI & BIRAC',
    'https://www.startupindia.gov.in',
    ARRAY[
        'www.startupindia.gov.in', 'seedfund.startupindia.gov.in', 'www.mymsme.gov.in',
        'kviconline.gov.in', 'www.mofpi.gov.in', 'www.standupmitra.in', 'birac.nic.in',
        'www.udyamimitra.in', 'www.mudra.org.in', 'www.cgtmse.in', 'startuptn.in',
        'startupmission.kerala.gov.in', 'msme.gov.in'
    ],
    'government_scheme_portal',
    'manual_document',
    'Official Startup India, MSME, KVIC PMEGP, MUDRA, BIRAC & State Startup Mission grant portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'skill_india_mca',
    'Ministry of Skill Development & Entrepreneurship (Skill India / DGT / NIELIT / MCA)',
    'https://www.skillindiadigital.gov.in',
    ARRAY[
        'www.skillindiadigital.gov.in', 'pminternship.mca.gov.in', 'www.apprenticeshipindia.gov.in',
        'nats.education.gov.in', 'pmvishwakarma.gov.in', 'nielit.gov.in', 'dgt.gov.in',
        'www.ncdc.in', 'futureskillsprime.in'
    ],
    'employment_portal',
    'manual_document',
    'Official Skill India Digital Hub, DGT Craftsmen Training, NAPS/NATS, NIELIT & MCA internship portals.',
    NOW(),
    'manual',
    'manual_only',
    10
),
(
    'psu_csr_foundations',
    'Verified Maharatna PSU CSR & Corporate Education Portals (Coal India / SAIL / Vidyasaarathi / Kotak)',
    'https://www.vidyasaarathi.co.in',
    ARRAY[
        'www.vidyasaarathi.co.in', 'www.coalindia.in', 'sail.co.in', 'www.bhel.com',
        'wiprofoundation.org', 'www.wiprofoundation.org'
    ],
    'nonprofit_verified',
    'manual_document',
    'Official verified Indian PSU CSR and NSDL Vidyasaarathi education grant portals.',
    NOW(),
    'manual',
    'manual_only',
    10
)
ON CONFLICT (source_id) DO NOTHING;

-- Expand Central & State University official institutional domains
UPDATE opportunity_sources
SET allowed_domains = ARRAY[
    'www.ugc.gov.in', 'scholarships.gov.in', 'du.ac.in', 'annauniv.edu', 'iitm.ac.in',
    'iitb.ac.in', 'iitd.ac.in', 'iitk.ac.in', 'iitkgp.ac.in', 'iisc.ac.in',
    'www.nitt.edu', 'www.jnu.ac.in', 'www.bhu.ac.in', 'uohyd.ac.in', 'jaduniv.edu.in',
    'www.jmi.ac.in', 'www.amu.ac.in', 'tndce.tn.gov.in'
]
WHERE source_id = 'university_scholarship_pages';

-- Expand Tamil Nadu State welfare & education portals
UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY['tn.gov.in', 'tndce.tn.gov.in', 'adwelfare.tn.gov.in', 'naanmudhalvan.tn.gov.in', 'agritech.tnau.ac.in']
)
WHERE source_id = 'tn_pudhumai_penn' AND NOT ('adwelfare.tn.gov.in' = ANY(allowed_domains));

-- Expand Assam Chief Minister / Education & MSME/NCERT official domains cleanly
UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['ncert.nic.in', 'dsel.education.gov.in'])
WHERE source_id = 'education_gov_in' AND NOT ('ncert.nic.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['www.meity.gov.in', 'meity.gov.in', 'visvesvaraya.phd.dic.gov.in'])
WHERE source_id = 'drdo_isro_dae' AND NOT ('www.meity.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['highereducation.assam.gov.in'])
WHERE source_id = 'assam_directorate' AND NOT ('highereducation.assam.gov.in' = ANY(allowed_domains));
