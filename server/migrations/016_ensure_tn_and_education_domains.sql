-- ANANTA AI — Migration 016: Idempotent Domain Allowlist Repair for Persistent Databases
-- Ensures Tamil Nadu & Ministry of Education official domains exist cleanly even if 015 ran prior to expansion.

UPDATE opportunity_sources
SET allowed_domains = array_cat(
    allowed_domains,
    ARRAY['tn.gov.in', 'tndce.tn.gov.in', 'adwelfare.tn.gov.in', 'naanmudhalvan.tn.gov.in', 'agritech.tnau.ac.in']
)
WHERE source_id = 'tn_pudhumai_penn' AND NOT ('adwelfare.tn.gov.in' = ANY(allowed_domains));

UPDATE opportunity_sources
SET allowed_domains = array_cat(allowed_domains, ARRAY['ncert.nic.in', 'dsel.education.gov.in'])
WHERE source_id = 'education_gov_in' AND NOT ('ncert.nic.in' = ANY(allowed_domains));
