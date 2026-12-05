-- ANANTA AI — Migration 014: Stage 3–8 National Official Sources, Progressive Onboarding & Document Intelligence Metadata
-- Safe & idempotent across both Supabase PostgreSQL 15/16+ and local embedded PGlite.

-- 1. Register Additional Official Government Ministries & Verified Corporate STEM CSR Portals
INSERT INTO opportunity_sources (
    source_id, organisation_name, official_url, allowed_domains, source_category,
    access_method, access_permission_and_terms, permission_verified_at,
    update_frequency, source_reliability_status, rate_limit_rpm
) VALUES
('moc_culture_india', 'Ministry of Culture & CCRT (Govt of India)', 'https://www.indiaculture.gov.in', ARRAY['www.indiaculture.gov.in','indiaculture.gov.in','ccrtindia.gov.in'], 'government_scheme_portal', 'manual_document', 'Official Ministry of Culture CCRT & Young Artists Scholarships.', NOW(), 'manual', 'manual_only', 10),
('moayush_india', 'Ministry of Ayush (Govt of India)', 'https://ayush.gov.in', ARRAY['ayush.gov.in','www.ayush.gov.in'], 'government_scheme_portal', 'manual_document', 'Official Ayush UG/PG medical & research fellowships.', NOW(), 'manual', 'manual_only', 10),
('drdo_isro_dae', 'DRDO / ISRO / DAE / ANRF Scientific Research Portals', 'https://www.drdo.gov.in', ARRAY['www.drdo.gov.in','www.isro.gov.in','www.iist.ac.in','barc.gov.in','www.tifr.res.in','moes.gov.in','moef.gov.in','wii.gov.in','nhai.gov.in','ipindia.gov.in','aim.gov.in','mymsme.gov.in','sanskrit.nic.in'], 'government_scheme_portal', 'manual_document', 'Official central scientific agency & ministry fellowships and internships.', NOW(), 'manual', 'manual_only', 10),
('bharti_airtel_foundation', 'Bharti Airtel Foundation', 'https://bhartifoundation.org', ARRAY['bhartifoundation.org','www.bhartifoundation.org'], 'nonprofit_verified', 'manual_document', 'Official Bharti Airtel Merit Tech Scholarship guidelines.', NOW(), 'manual', 'manual_only', 10),
('tata_steel_foundation', 'Tata Steel Foundation (Jyoti Fellowship)', 'https://www.tatasteelfoundation.org', ARRAY['www.tatasteelfoundation.org','tatasteelfoundation.org'], 'nonprofit_verified', 'manual_document', 'Official Tata Steel Jyoti Fellowship for SC/ST students.', NOW(), 'manual', 'manual_only', 10),
('corporate_stem_csr', 'Verified Corporate STEM & Banking CSR Foundations', 'https://www.federalbank.co.in', ARRAY['www.federalbank.co.in','www.loreal.com','www.amazonfutureengineer.in','www.legrand.co.in','www.schaeffler.co.in','www.bajajauto.com'], 'nonprofit_verified', 'manual_document', 'Official verified CSR & philanthropic STEM/Banking education grants.', NOW(), 'manual', 'manual_only', 10)
ON CONFLICT (source_id) DO NOTHING;

-- Expand Assam/NE & State allowlists cleanly for verified regional portals
UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['jbnsts.ac.in'])
WHERE source_id = 'wb_oasis_svmcm' AND NOT ('jbnsts.ac.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['sikkim.gov.in'])
WHERE source_id = 'assam_directorate' AND NOT ('sikkim.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['sarthi-maharashtragov.in','mahajyoti.org.in','barti.in','trti.maharashtra.gov.in'])
WHERE source_id = 'mahadbt_maharashtra' AND NOT ('sarthi-maharashtragov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['backwardclasses.karnataka.gov.in','kbocwwb.karnataka.gov.in'])
WHERE source_id = 'karnataka_ssp' AND NOT ('kbocwwb.karnataka.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['dcescholarship.kerala.gov.in','kerala.gov.in'])
WHERE source_id = 'kerala_egrantz' AND NOT ('kerala.gov.in' = ANY(allowed_domains));

-- 2. Stage 5 Auth Lifecycle & Progressive Onboarding Columns
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS email_verification_token_hash TEXT,
    ADD COLUMN IF NOT EXISTS password_reset_token_hash TEXT,
    ADD COLUMN IF NOT EXISTS password_reset_expires_at TIMESTAMPTZ;

ALTER TABLE student_profiles
    ADD COLUMN IF NOT EXISTS onboarding_step INTEGER NOT NULL DEFAULT 1 CHECK (onboarding_step >= 1 AND onboarding_step <= 5),
    ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS course_name TEXT,
    ADD COLUMN IF NOT EXISTS disability_type TEXT;

-- 3. Stage 8 Document Intelligence Confirmation & Extraction Metadata
ALTER TABLE student_document_metadata
    ADD COLUMN IF NOT EXISTS extracted_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS user_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS extraction_source TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS ocr_confidence NUMERIC(4,3);

CREATE OR REPLACE VIEW users_view AS SELECT * FROM users;
CREATE OR REPLACE VIEW student_profiles_view AS SELECT * FROM student_profiles;
