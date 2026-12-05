-- ANANTA AI — National Scale Expansion, Deduplication Audit & Deadline Change Tracking
-- Preserves all existing data, audit trails, and zero-PII isolation.

-- 1. Non-destructive duplicate archiving & change hashes on opportunities
ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS archived_duplicate_of UUID REFERENCES opportunities(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS eligibility_hash TEXT,
    ADD COLUMN IF NOT EXISTS deadline_hash TEXT,
    ADD COLUMN IF NOT EXISTS last_change_detected_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_opportunities_archived_dup ON opportunities (archived_duplicate_of);

-- 2. Deadline renewal date, source & verification timestamp
ALTER TABLE deadlines
    ADD COLUMN IF NOT EXISTS renewal_deadline_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deadline_source TEXT,
    ADD COLUMN IF NOT EXISTS deadline_verified_at TIMESTAMPTZ;

-- 3. Extend source_sync_logs with retry, rate-limit, and latency metrics
ALTER TABLE source_sync_logs
    ADD COLUMN IF NOT EXISTS duration_ms INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rate_limited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS response_snippet TEXT;

-- 4. Duplicate Resolution Immutable Audit Log (never auto-deletes without audit trail)
CREATE TABLE IF NOT EXISTS duplicate_resolution_logs (
    log_id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    primary_opportunity_id   UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    duplicate_opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    provider                 TEXT NOT NULL,
    scheme_key               TEXT NOT NULL,
    normalized_title         TEXT NOT NULL,
    official_url             TEXT NOT NULL,
    match_method             TEXT NOT NULL CHECK (match_method IN ('exact_key', 'provider_title_url', 'normalized_similarity')),
    similarity_score         NUMERIC(5,4) NOT NULL DEFAULT 1.0,
    resolution_action        TEXT NOT NULL CHECK (resolution_action IN ('flagged', 'archived_duplicate', 'false_positive_cleared')),
    resolved_by              TEXT NOT NULL,
    details                  TEXT,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dup_res_logs_primary ON duplicate_resolution_logs (primary_opportunity_id, created_at DESC);

-- 5. Opportunity Change Audit Logs (deadlines, eligibility rules, expiry)
CREATE TABLE IF NOT EXISTS opportunity_change_logs (
    change_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id  UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    change_type     TEXT NOT NULL CHECK (change_type IN (
        'deadline_changed', 'eligibility_changed', 'benefit_changed', 'expired', 'source_reverified'
    )),
    field_name      TEXT NOT NULL,
    previous_value  TEXT,
    new_value       TEXT,
    detected_by     TEXT NOT NULL,
    detected_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opp_change_logs_time ON opportunity_change_logs (opportunity_id, detected_at DESC);

-- 6. Refresh Public Grounded Discovery View (excludes archived duplicates)
DROP VIEW IF EXISTS v_verified_opportunities_public;
CREATE VIEW v_verified_opportunities_public AS
SELECT
    o.id,
    o.external_source_key,
    o.source_id,
    o.title,
    o.simple_title,
    o.provider,
    o.department,
    o.sector,
    o.category,
    o.scholarship_sub_category,
    o.academic_year,
    o.application_status,
    o.data_completeness_score,
    o.region_code,
    o.geographic_scope_type,
    o.geographic_scope,
    o.domicile_required,
    o.target_roles,
    o.eligible_groups,
    o.who_can_apply,
    o.summary,
    o.simple_summary,
    o.benefit_summary,
    o.benefit_amount_text,
    o.award_amount_min_inr,
    o.award_amount_max_inr,
    o.payment_frequency,
    o.min_family_income_inr,
    o.max_family_income_inr,
    o.min_marks_percent,
    o.disability_percent_min,
    o.allowed_genders,
    o.allowed_categories,
    o.course_types,
    o.education_levels,
    o.canonical_source_url,
    COALESCE(o.application_url, o.canonical_source_url) AS application_url,
    o.notification_url,
    o.published_at,
    o.integration_mode,
    o.application_schema,
    o.verification_status,
    o.last_verified_at,
    o.last_url_check_at,
    o.last_url_http_status,
    o.renewal_conditions,
    o.steps,
    o.simple_steps,
    o.common_questions,
    o.provenance,
    o.search_tsv,
    s.organisation_name AS source_organisation_name,
    s.source_reliability_status,
    er.predicate_json AS eligibility_predicate,
    d.cycle_label,
    d.opens_at,
    d.deadline_at,
    d.renewal_deadline_at,
    d.deadline_source,
    d.deadline_verified_at,
    d.renewal_cycle_days,
    d.is_rolling
FROM opportunities o
JOIN opportunity_sources s ON s.source_id = o.source_id
LEFT JOIN LATERAL (
    SELECT predicate_json
    FROM eligibility_rules er_inner
    WHERE er_inner.opportunity_id = o.id AND er_inner.is_active = TRUE
    ORDER BY er_inner.rule_version DESC
    LIMIT 1
) er ON TRUE
LEFT JOIN LATERAL (
    SELECT cycle_label, opens_at, deadline_at, renewal_deadline_at, deadline_source, deadline_verified_at, renewal_cycle_days, is_rolling
    FROM deadlines d_inner
    WHERE d_inner.opportunity_id = o.id AND d_inner.is_current_cycle = TRUE
    ORDER BY d_inner.created_at DESC
    LIMIT 1
) d ON TRUE
WHERE o.verification_status <> 'rejected'
  AND o.archived_duplicate_of IS NULL;

-- 7. National Coverage: All Official Indian State/UT Portals, Research Agencies & Verified Foundations
INSERT INTO opportunity_sources (
    source_id, organisation_name, official_url, allowed_domains, source_category,
    access_method, access_permission_and_terms, permission_verified_at,
    update_frequency, source_reliability_status, rate_limit_rpm
) VALUES
('up_scholarship', 'Social Welfare & Minority Welfare Dept, Govt of Uttar Pradesh', 'https://scholarship.up.gov.in', ARRAY['scholarship.up.gov.in','up.gov.in'], 'state_portal', 'manual_document', 'Official UP Scholarship Portal Pre/Post-Matric circulars.', NOW(), 'manual', 'manual_only', 10),
('bihar_pms', 'Education & Backward Classes Dept, Govt of Bihar (PMS Online)', 'https://www.pmsonline.bih.nic.in', ARRAY['www.pmsonline.bih.nic.in','pmsonline.bih.nic.in','medhasoft.bih.nic.in'], 'state_portal', 'manual_document', 'Official Bihar Post-Matric Scholarship & Mukhyamantri Kanya Utthan portals.', NOW(), 'manual', 'manual_only', 10),
('wb_oasis_svmcm', 'Higher Education & Backward Classes Dept, Govt of West Bengal', 'https://svmcm.wbhed.gov.in', ARRAY['svmcm.wbhed.gov.in','oasis.gov.in','wbkanyashree.gov.in','wbmdfcscholarship.in'], 'state_portal', 'manual_document', 'Official WB SVMCM, Oasis SC/ST/OBC, Aikyashree & Kanyashree portals.', NOW(), 'manual', 'manual_only', 10),
('odisha_state_portal', 'Odisha State Scholarship Portal (Govt of Odisha)', 'https://scholarship.odisha.gov.in', ARRAY['scholarship.odisha.gov.in','odisha.gov.in'], 'state_portal', 'manual_document', 'Official Odisha unified State Scholarship Portal.', NOW(), 'manual', 'manual_only', 10),
('rajasthan_sje', 'Social Justice & Empowerment / Higher Edu Dept, Govt of Rajasthan', 'https://sje.rajasthan.gov.in', ARRAY['sje.rajasthan.gov.in','hte.rajasthan.gov.in','sso.rajasthan.gov.in'], 'state_portal', 'manual_document', 'Official Rajasthan SJE & HTE Scholarship circulars.', NOW(), 'manual', 'manual_only', 10),
('mp_mptaas', 'Dept of Higher Edu & Tribal Affairs, Govt of Madhya Pradesh (MPTAAS)', 'https://www.tribal.mp.gov.in', ARRAY['www.tribal.mp.gov.in','scholarshipportal.mp.nic.in','mphighereducation.nic.in'], 'state_portal', 'manual_document', 'Official MP Scholarship Portal 2.0 & MPTAAS schemes.', NOW(), 'manual', 'manual_only', 10),
('digital_gujarat', 'Social Justice & Higher Education Dept, Govt of Gujarat', 'https://www.digitalgujarat.gov.in', ARRAY['www.digitalgujarat.gov.in','mysy.guj.nic.in','scholarships.gujarat.gov.in'], 'state_portal', 'manual_document', 'Official Digital Gujarat & MYSY portal circulars.', NOW(), 'manual', 'manual_only', 10),
('kerala_egrantz', 'Dept of Collegiate & SC/ST/OBC Welfare, Govt of Kerala (e-Grantz)', 'https://egrantz.kerala.gov.in', ARRAY['egrantz.kerala.gov.in','dcescholarship.kerala.gov.in'], 'state_portal', 'manual_document', 'Official Kerala e-Grantz & DCE scholarship portals.', NOW(), 'manual', 'manual_only', 10),
('telangana_epass', 'Telangana ePASS — Welfare Departments, Govt of Telangana', 'https://telanganaepass.cgg.gov.in', ARRAY['telanganaepass.cgg.gov.in','telangana.gov.in'], 'state_portal', 'manual_document', 'Official Telangana ePASS PMS/RTF/Ambedkar Overseas portal.', NOW(), 'manual', 'manual_only', 10),
('ap_jnanabhumi', 'Andhra Pradesh Jnanabhumi Scholarship Portal, Govt of AP', 'https://jnanabhumi.ap.gov.in', ARRAY['jnanabhumi.ap.gov.in','ap.gov.in'], 'state_portal', 'manual_document', 'Official AP Post-Matric & Jagananna Vidya/Vasathi Deevena guidelines.', NOW(), 'manual', 'manual_only', 10),
('delhi_edistrict', 'Dept for Welfare of SC/ST/OBC & Higher Edu, Govt of NCT Delhi', 'https://edistrict.delhigovt.nic.in', ARRAY['edistrict.delhigovt.nic.in','delhi.gov.in','scstwelfare.delhi.gov.in'], 'state_portal', 'manual_document', 'Official Delhi e-District & Higher Education scholarship schemes.', NOW(), 'manual', 'manual_only', 10),
('haryana_scholarships', 'Department of Higher Education, Govt of Haryana (Har-Chhatravritti)', 'https://harchhatravritti.highereduhry.ac.in', ARRAY['harchhatravritti.highereduhry.ac.in','highereduhry.ac.in'], 'state_portal', 'manual_document', 'Official Haryana Centralized Har-Chhatravritti portal.', NOW(), 'manual', 'manual_only', 10),
('punjab_scholarships', 'Dept of Social Justice & School Education, Govt of Punjab', 'https://scholarships.punjab.gov.in', ARRAY['scholarships.punjab.gov.in','punjab.gov.in'], 'state_portal', 'manual_document', 'Official Dr. Ambedkar Scholarships Punjab portal.', NOW(), 'manual', 'manual_only', 10),
('hp_epass', 'Directorate of Higher Education, Govt of Himachal Pradesh', 'https://hpepass.cgg.gov.in', ARRAY['hpepass.cgg.gov.in','scholarships.gov.in','education.hp.gov.in'], 'state_portal', 'manual_document', 'Official HP ePASS & NSP State schemes.', NOW(), 'manual', 'manual_only', 10),
('uk_scholarships', 'Social Welfare Department, Govt of Uttarakhand', 'https://scholarships.uk.gov.in', ARRAY['scholarships.uk.gov.in','uk.gov.in','scholarships.gov.in'], 'state_portal', 'manual_document', 'Official Uttarakhand scholarship schemes on NSP/State portal.', NOW(), 'manual', 'manual_only', 10),
('jharkhand_ekalyan', 'e-Kalyan Jharkhand (Scheduled Tribe/SC/BC Dept)', 'https://ekalyan.cgg.gov.in', ARRAY['ekalyan.cgg.gov.in','jharkhand.gov.in'], 'state_portal', 'manual_document', 'Official e-Kalyan Jharkhand Post-Matric Scholarship portal.', NOW(), 'manual', 'manual_only', 10),
('cg_postmatric', 'Dept of Tribal & SC Development, Govt of Chhattisgarh', 'https://postmatric-scholarship.cg.nic.in', ARRAY['postmatric-scholarship.cg.nic.in','cg.gov.in'], 'state_portal', 'manual_document', 'Official Chhattisgarh Post-Matric Scholarship portal.', NOW(), 'manual', 'manual_only', 10),
('assam_directorate', 'Directorate of Higher & Technical Education, Govt of Assam / NE States', 'https://directorateofhighereducation.assam.gov.in', ARRAY['directorateofhighereducation.assam.gov.in','assam.gov.in','scholarships.gov.in','meghalaya.gov.in','manipur.gov.in','mizoram.gov.in','nagaland.gov.in','tripura.gov.in','arunachalpradesh.gov.in','sikkim.gov.in'], 'state_portal', 'manual_document', 'Official North-East State scholarship notifications.', NOW(), 'manual', 'manual_only', 10),
('goa_ut_portals', 'Goa & Union Territory (J&K, Ladakh, Chandigarh, Puducherry, Islands) Education Portals', 'https://cmscholarship.goa.gov.in', ARRAY['cmscholarship.goa.gov.in','scholarships.gov.in','jkscholarships.gov.in','ladakh.gov.in','chdeducation.gov.in','py.gov.in','andaman.gov.in','lakshadweep.gov.in'], 'state_portal', 'manual_document', 'Official Goa & Union Territory educational scholarship notices.', NOW(), 'manual', 'manual_only', 10),
('csir_hrdg', 'Council of Scientific & Industrial Research (CSIR HRDG)', 'https://csirhrdg.res.in', ARRAY['csirhrdg.res.in','www.csirhrdg.res.in'], 'government_scheme_portal', 'manual_document', 'Official CSIR-NET JRF/SRF, Shyama Prasad Mukherjee & Research Fellowships.', NOW(), 'manual', 'manual_only', 10),
('dbt_india', 'Department of Biotechnology (Ministry of Science & Technology)', 'https://dbtindia.gov.in', ARRAY['dbtindia.gov.in','rcb.res.in'], 'government_scheme_portal', 'manual_document', 'Official DBT-JRF BET, Ramalingaswami & Biotechnology fellowships.', NOW(), 'manual', 'manual_only', 10),
('pmrf_india', 'Prime Minister Research Fellows (PMRF — Ministry of Education)', 'https://www.pmrf.in', ARRAY['www.pmrf.in','pmrf.in'], 'government_scheme_portal', 'manual_document', 'Official PMRF doctoral fellowship guidelines at IITs/IISc/NITs/IISERs.', NOW(), 'manual', 'manual_only', 10),
('kendra_defence_railways', 'Kendriya Sainik Board / CAPF / Indian Railways Welfare', 'https://ksb.gov.in', ARRAY['ksb.gov.in','scholarships.gov.in','indianrailways.gov.in'], 'government_scheme_portal', 'manual_document', 'Official Prime Minister Scholarship Scheme (PMSS) for Armed Forces/CAPF/Railways.', NOW(), 'manual', 'manual_only', 10),
('tata_trusts', 'Tata Trusts & JN Tata Endowment Education Grants', 'https://www.tatatrusts.org', ARRAY['www.tatatrusts.org','jntataendowment.org'], 'nonprofit_verified', 'manual_document', 'Official Tata Trusts Medical, Education & JN Tata Endowment guidelines.', NOW(), 'manual', 'manual_only', 10),
('kotak_education', 'Kotak Education Foundation (Kotak Kanya)', 'https://kotakeducation.org', ARRAY['kotakeducation.org','www.buddy4study.com'], 'nonprofit_verified', 'manual_document', 'Official Kotak Kanya Scholarship for meritorious girl students.', NOW(), 'manual', 'manual_only', 10),
('aditya_birla', 'Aditya Birla Group Scholarship Programme', 'https://www.adityabirlascholars.net', ARRAY['www.adityabirlascholars.net'], 'nonprofit_verified', 'manual_document', 'Official Aditya Birla merit scholarship for IIT, BITS, IIM, XLRI & NLU.', NOW(), 'manual', 'manual_only', 10),
('jindal_foundation', 'Sitaram Jindal Foundation Scholarship', 'https://www.sitaramjindalfoundation.org', ARRAY['www.sitaramjindalfoundation.org'], 'nonprofit_verified', 'manual_document', 'Official Sitaram Jindal Foundation scholarship scheme.', NOW(), 'manual', 'manual_only', 10),
('faea_india', 'Foundation for Academic Excellence and Access (FAEA)', 'https://www.faeaindia.org', ARRAY['www.faeaindia.org'], 'nonprofit_verified', 'manual_document', 'Official FAEA undergraduate scholarship for disadvantaged students.', NOW(), 'manual', 'manual_only', 10),
('lic_india', 'Life Insurance Corporation (LIC Golden Jubilee Scholarship)', 'https://licindia.in', ARRAY['licindia.in','www.licindia.in'], 'nonprofit_verified', 'manual_document', 'Official LIC Golden Jubilee Foundation scholarship guidelines.', NOW(), 'manual', 'manual_only', 10),
('infosys_azim_psu', 'Infosys Foundation, Azim Premji Foundation & Maharatna PSU CSR (IOCL/NTPC/GAIL)', 'https://www.infosys.org', ARRAY['www.infosys.org','azimpremjifoundation.org','iocl.com','www.ntpc.co.in','gailonline.com','www.nsek.org','www.kcmet.org'], 'nonprofit_verified', 'manual_document', 'Official philanthropic & PSU CSR scholarship notifications.', NOW(), 'manual', 'manual_only', 10)
ON CONFLICT (source_id) DO NOTHING;

-- Also expand existing domain allowlists cleanly so authentic Central/State links validate strictly
UPDATE opportunity_sources
SET allowed_domains = ARRAY['www.ugc.gov.in', 'www.aicte-india.org', 'scholarships.gov.in', 'frg.ugc.ac.in', 'ugcnet.nta.ac.in', 'csirnet.nta.ac.in']
WHERE source_id = 'ugc_aicte_institutional';

UPDATE opportunity_sources
SET allowed_domains = ARRAY['www.education.gov.in', 'education.gov.in', 'scholarships.gov.in', 'aicte-india.org', 'www.aicte-india.org', 'www.pmrf.in']
WHERE source_id = 'education_gov_in';

UPDATE opportunity_sources
SET allowed_domains = ARRAY['penkalvi.tn.gov.in', 'www.tn.gov.in', 'ssp.tn.gov.in', 'bcmbcmw.tn.gov.in', 'adw.tn.gov.in']
WHERE source_id = 'tn_pudhumai_penn';
