# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities, exposed credentials, or Row Level Security (RLS) bypasses.
Instead, contact the maintainers privately through GitHub Security Advisories on `https://github.com/elashbharathii-dotcom/ANANTA-AI/security/advisories/new`.

## Implemented Security Architecture

1. **Row Level Security (RLS)**: `47/47` tables in PostgreSQL `public` schema enforce RLS with `58` ownership/access policies.
2. **Zero Credential Storage**: `assertNoCredentialFields()` blocks storage of portal passwords, OTPs, PINs, or CAPTCHA tokens (`HTTP 400 SECURITY_CREDENTIAL_STORAGE_BLOCKED`).
3. **Private Document Vault**: Student documents are encrypted/isolated in private storage (`public = false`), scanned against magic-byte mismatches and `EICAR`/executable/XSS payloads, and served strictly via short-lived HMAC-signed URLs.
4. **Minor Safeguards**: Students under 18 require verified guardian consent (`guardian_consent_granted`) before sensitive document processing.
5. **Transport & API Protection**: Helmet headers, strict HTTPS `CORS_ORIGIN`, global & per-route `@fastify/rate-limit`, SSRF URL validation, and `Cache-Control: no-store, private` on all authenticated routes.
