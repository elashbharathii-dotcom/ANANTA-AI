## Summary

<!-- Briefly describe your changes and why they are needed. -->

## Type of Change

- [ ] `feat:` New feature
- [ ] `fix:` Bug fix
- [ ] `security:` Security or privacy hardening
- [ ] `docs:` Documentation update
- [ ] `test:` Automated tests
- [ ] `chore:` Maintenance / CI

## Safety & Verification Checklist

- [ ] Confirmed zero `.env` files, API keys, or OAuth secrets are included
- [ ] No fabricated scholarship data, eligibility overrides, or submission receipts
- [ ] `npm run typecheck` and `npm --prefix server run typecheck` pass (`exit 0`)
- [ ] `npm test` and `npm --prefix server test` pass
- [ ] `npm run build` succeeds cleanly
