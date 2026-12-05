# Recommended GitHub Branch Protection Settings (`main`)

To protect code integrity without altering live GitHub settings automatically, maintainers should configure these rules under **GitHub Repository Settings -> Branches -> Branch protection rules (`main`)**:

1. **Require a pull request before merging** (`>= 1` approval when collaborating in a team).
2. **Require status checks to pass before merging**:
   - `CI — TypeScript & Production Build / validate-and-build`
   - `Tests — Frontend & Backend Suites / test-suite`
3. **Require branches to be up to date before merging**.
4. **Do not allow bypassing the above settings** (enforce for administrators once team CI stabilizes).
5. **Enable Secret Scanning & Push Protection** under **GitHub Security -> Code security and analysis** so accidental `.env` or API key commits are blocked at push time.
