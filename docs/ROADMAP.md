# ANANTA AI — Product & Engineering Roadmap

## Completed Hackathon Milestones (`v1.0.0`)
- [x] **Stages 1–3**: Supabase schema (`001`–`021`), RLS isolation, Google OAuth 2.0, 6-step student onboarding, reference glassmorphism UI
- [x] **Stage 4**: `538` national & state opportunity records (`532` verified across `35` States/UTs & `62/67` official portals)
- [x] **Stage 5**: Deterministic 12-criterion eligibility engine with match history & reassessment triggers
- [x] **Stage 6**: Unified Gemini 2.5 Flash provider powering 8 specialized agents with safety guardrails
- [x] **Stage 7**: Private Document Vault with malware scanning, signed URLs, expiry alerts & minor safeguards
- [x] **Stage 8**: 8-step scholarship application workflow, Gemini draft prep, accuracy gate & 9-status tracker
- [x] **Stage 9**: Smart notification scheduler (9 alert types, In-App/Email/Push, timezone support, deadline reverification & continuity snapshot)
- [x] **Stage 10**: Production hardening (`027`), SHA-256 backup CLI, Docker/Vercel/Render blueprints, GitHub Actions CI & complete repository documentation

## Next Releases (Post-Hackathon)
- [ ] **v1.1 — Bundle & Performance**: Route-level `React.lazy()` code splitting (`vite.config.ts` `manualChunks`) to reduce initial client JS below `500 kB`.
- [ ] **v1.2 — Official Portal Integrations**: Connect authorized read/status webhooks where NSP/State APIs grant partner credentials, plus DigiLocker certificate verification.
- [ ] **v1.3 — Multilingual & Offline Expansion**: Add full Hindi (`hi`) localization alongside English and Tamil, plus Playwright E2E CI browser checks.
- [ ] **v1.4 — Horizontal Scale**: Shared Redis store for `@fastify/rate-limit` across multi-instance backend deployments.
