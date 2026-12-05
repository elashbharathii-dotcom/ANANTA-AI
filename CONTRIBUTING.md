# Contributing to ANANTA AI

Thank you for contributing to **ANANTA AI** (*Dream. Discover. Achieve.*).

## Ground Rules & Integrity Standards

1. **Zero Secret Leakage**: Never commit `.env`, `server/.env`, API keys, OAuth client secrets, or database passwords.
2. **Authoritative Scheme Data Only**: All scholarship and government scheme entries must cite official `https://` portals (e.g., NSP, Ministry of Education, AICTE, UGC, State scholarship portals, or official foundations). Never fabricate deadlines, award amounts, or eligibility predicates.
3. **Deterministic Eligibility First**: Google Gemini explains, prepares drafts, and compares opportunities using database facts — never allow LLM outputs to override deterministic rule evaluation (`server/src/engine/eligibilityEngine.ts`).
4. **No Portal Bypassing**: Never store student external portal passwords, OTPs, Aadhaar numbers, or implement CAPTCHA/anti-bot bypasses.

## Local Development Workflow

```bash
# 1. Install root & server dependencies
npm install
npm --prefix server install

# 2. Configure env templates
cp .env.example .env
cp server/.env.example server/.env

# 3. Apply database migrations (PostgreSQL or embedded PGlite)
npm --prefix server run migrate

# 4. Run full checks before opening a PR
npm run typecheck
npm --prefix server run typecheck
npm test
npm --prefix server test
npm run build
```

## Conventional Commit Format

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation improvement
- `security:` Security or privacy hardening
- `test:` Test coverage addition
- `ci:` GitHub Actions / workflow changes
- `perf:` Performance optimization
- `refactor:` Clean code refactor without behavior change
- `chore:` Maintenance updates
