# Security notice for this project archive

The original archive contained `server/.env`. This cleaned archive intentionally excludes all `.env` files, local database files, build output, and dependency folders.

Before using the project again:
1. Treat every credential that was present in the uploaded `.env` as exposed.
2. Rotate/revoke the data.gov.in API key, API Setu credentials, AI provider key, database password/URL credentials, and admin token if they were populated.
3. Create a fresh `server/.env` from `server/.env.example` on your own computer and enter the newly rotated values locally.
4. Never commit or upload `server/.env`; keep it excluded by `.gitignore`.

Do not paste OTR passwords, OTPs, Aadhaar numbers, or bank credentials into source code, chat, logs, or ANANTA AI configuration.
