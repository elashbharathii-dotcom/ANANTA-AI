# National Scholarship Portal (NSP) application workflow

## What ANANTA AI can do

1. Discover scheme records that have been imported from a trusted source and marked `officially_verified`.
2. Compare the scheme's published eligibility rules with the student's saved profile.
3. Identify missing profile details and required documents.
4. Prepare a draft in the encrypted Document Vault.
5. Show the destination portal and the scheme's declarations for the student to review.
6. Open the official NSP website for the student to complete portal-only steps.
7. Save the official application/acknowledgement number entered by the student and track it inside ANANTA AI.

## What ANANTA AI must not claim

- The `data.gov.in` Pragati dataset configured in this project is historical beneficiary/amount data for FY 2021-22 to FY 2023-24. It is not a live scholarship catalogue and does not prove that a scheme is currently open.
- The project has no authorised NSP application-submission API adapter. The NSP source is deliberately seeded as `manual_document` / `manual_only`; do not change it to an API source or enable scraping without written permission from the portal operator.
- A prepared draft, a portal handoff, or a locally saved receipt is not proof of government submission. Mark an application as submitted only after the official portal provides an acknowledgement/receipt.
- Never automate or bypass OTP, CAPTCHA, Aadhaar/eKYC, biometric checks, or the student's acceptance of legal declarations.
- Never ask the student to paste their OTR password, OTP, Aadhaar number, or bank credentials into ANANTA AI chat. Authenticate only on the official portal.

## Student-facing NSP flow

1. Open the official NSP student portal: https://scholarships.gov.in/Students
2. Complete OTR first if the student does not already have it. NSP states that OTR is mandatory for applications.
3. Sign in on NSP using the official supported login method.
4. Review the live scheme list and eligibility on NSP. Scheme availability and dates must be checked on the portal, not inferred from historical datasets.
5. Complete the official form, upload documents, review every field and declaration, and submit on NSP.
6. Copy the acknowledgement/application reference shown by NSP into ANANTA AI's receipt field.
7. ANANTA AI can then track the recorded reference and reminders; it cannot independently query the NSP application status unless an authorised status API becomes available.

## Official references

- NSP student portal: https://scholarships.gov.in/Students
- NSP student FAQs: https://scholarships.gov.in/studentFAQs
- NSP OTR guidance: https://scholarships.gov.in/otrapplication/

## Developer acceptance criteria

- Only `officially_verified` and non-fixture opportunities can enter the application execution and receipt-recording paths.
- The UI must distinguish `draft prepared`, `portal handoff`, and `submitted with official receipt`.
- The guided handoff must leave the student in control of portal authentication and final submission.
- Any future live adapter requires written provider authorisation, a documented API contract, sandbox tests, idempotency, and a verified receipt response.
