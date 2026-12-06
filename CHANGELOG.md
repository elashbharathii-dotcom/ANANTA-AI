# Changelog

All notable changes to **ANANTA AI** follow [Semantic Versioning](https://semver.org/).

## [1.0.0-hackathon.1] - 2026-12-05

### Added
- **Database & Schema (`001`–`029`)**: 29 idempotent SQL migrations across Supabase PostgreSQL & PGlite covering `47/47` RLS-enabled tables, `58` RLS policies, and `131` indexes (including `028_stage10_real_official_visuals.sql` for HTTPS official visuals and `029_ananta_4_real_application_engine.sql` for `not_started`, `in_progress`, and `eligibility_cannot_be_verified` states).
- **ANANTA AI 4.0 Real Application Engine**: Added `TnEdistrictSourceAdapter` + `/api/v1/sources/portals` + `/api/v1/sources/probe-live`, explicit `live` / `cached` / `expired` / `unverified` freshness classification, deterministic `eligibility_cannot_be_verified` and institution evaluation rules, inline application checklist + Vault upload + honest walkthrough in `ScholarshipApplicationModal`, `under_review` official confirmation guard, 9 exact tracker stage labels, and full 5-intent natural-language AI routing (`AutonomousScholarshipAgent`).
- **Official Visuals & Verification Honesty (ANANTA AI 3.0)**: Replaced stock/AI-generated scholarship card, avatar, promo, and discovery track photography with dynamic student initial monograms, vector category emblems, and `OfficialOrganizationVisual` institutional crest + official hostname headers (`scholarships.gov.in`, `aicte-india.org`, etc.), while ensuring unverified schemes display `"Verification pending"` instead of misleading `"Sample Fixture"` or unconfirmed `"Open"` badges.
- **Authentication & Onboarding**: Google OAuth 2.0 + Supabase Auth JWT bridge, session refresh/revocation, account deletion, minor guardian safeguards, and 6-step progressive student onboarding.
- **National Opportunity Catalog (`538` Records)**: Verified central, state (35 States/UTs), private, and nonprofit scholarships/schemes (`532` officially verified, `62/67` official sources covered, 100% HTTPS source links).
- **Deterministic Eligibility Engine**: 12-criterion rule evaluator (`eligible`, `possibly_eligible`, `more_information_required`, `not_eligible`) with automatic reassessment and immutable match history.
- **Google Gemini Intelligence Platform**: Unified `GeminiProvider` powering 8 specialized agents (`Stage6GeminiAgentHub`), prompt-injection sanitization, PII scrubbing, and audit logging.
- **Private Document Vault**: Private Supabase Storage + local fallback, magic-byte & malware scanning, signed short-lived URLs, expiry alerts, document replacement, and AI metadata confirmation gate.
- **8-Step Application & Submission Workflow**: Gemini personal statement & checklist preparation, mandatory student accuracy review, official API sandbox adapter / guided portal handoff, evidence capture, and 9-status tracking.
- **Smart Notification & Continuity System**: 9 alert categories, timezone-aware scheduling (`scheduled_notification_events`), idempotent background dispatch, deadline reverification, and full returning-student continuity snapshot.
- **Production Hardening & Repository Polish**: Logical SHA-256 backup/restore CLI (`server/src/db/backupRestoreCli.ts`), Vercel/Render/Docker deployment blueprints, GitHub Actions CI, governance docs, and branding suite.
