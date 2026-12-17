# Project status

## Completed modules

- [x] 1. Next.js application, TypeScript, Tailwind CSS and development tooling.
- [x] 2. PostgreSQL schema, role policies, atomic inventory functions, private access tokens and activity logs.
- [x] 3. Supabase staff sign-in, five staff roles, profile management and permission checks.
- [x] 4. Staff dashboard backed by booking, capacity, payment and attendance records.
- [x] 5. Event, menu, schedule, FAQ, policy, artwork and ticket category management.
- [x] 6. Public landing page, published events, event countdown and mobile booking control.
- [x] 7. Guest checkout, shared counter and complimentary inventory, and private booking status.
- [x] 8. Manual UPI proof, staff review, duplicate checks, late-payment exceptions, refunds and cancellations.
- [x] 9. Private digital ticket page, PNG and PDF downloads, and landscape printable PDF.
- [x] 10. Browser QR entry, serial search, partial group admission and audited corrections.
- [x] 11. CSV and Excel reports with event, date and role restrictions.
- [x] 12. Local automated tests, browser walkthrough, responsive checks and production build.
- [x] Staff-assisted sales with a Guest list, one-screen booking, staff holds, private invitations and collection against an existing hold.

## Verification

| Check | Result |
| --- | --- |
| ESLint, TypeScript and Next.js production build | Passed locally. |
| Automated tests | 14 passed. Staff hold tests cover closed public sales, permissions, terms, guest proof, manual cash and UPI collection, and expiry. The earlier booking, payment, admission, reporting and ticket checks passed. |
| Native PostgreSQL 18 concurrency | Four checks passed, including a staff hold and a public reservation competing for the last pass. |
| Chromium browser walkthrough | Passed against local PostgreSQL data with test Auth and Storage endpoints. Desktop public landing, mobile checkout, private UPI QR, screenshot upload, status, ticket downloads, staff sign-in, dashboard and manual partial admission were exercised. Public routes passed width checks at 320, 390, 768 and 1440 pixels. |
| Chromium staff reservation walkthrough | Passed using local PostgreSQL fixtures. Verified the Guest list, a one-screen hold, a prepared WhatsApp message, guest terms, the protected QR, mobile proof upload, staff approval and the issued ticket. A separate cash test confirmed the original hold without creating a second booking. |
| PDF and PNG | Decoded the rendered entry QR, loaded the generated PDFs and verified the portrait digital and landscape print orientations. |
| Installed production dependencies | npm audit reported zero vulnerabilities at the time of testing. |

## Configuration pending

- No hosted Supabase project, API credentials, official UPI QR, account information or confirmed event data were supplied. Nothing has been deployed.
- The migrations seed New Year Celebration 2027 as a draft and leave online booking disabled. The initial hero is illustrative, generated artwork.
- Apply the [staff reservations migration](supabase/migrations/202612120006_staff_reservations.sql) before using staff holds. Private guest links need the restaurant’s UPI setup and a reachable HTTPS deployment when sent to guests.
- Hosted Supabase Auth and Storage, a real UPI reconciliation, physical printing and camera scanning on staff phones require an environment with the restaurant’s accounts and devices. Apply the launch checklist in [README.md](README.md).

## Known limits

- Uploads use the configured JPEG, PNG and WEBP size limit, capped at 3 MiB per image. Reports accept up to 25,000 rows and 4 MiB per export.
- Existing booking links retain the original UPI QR and receiving account information after a settings change.
- Reservations are calculated by hold expiry in the database. Customers and staff see the effective expired status without requiring a background job.

## Next development step

Configure a dedicated Supabase environment, apply the migrations, create the first administrator and enter the verified event and payment information. Complete the staging checks before enabling online bookings.
