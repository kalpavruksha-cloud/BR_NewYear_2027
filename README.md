# Brindavan Resto Event Booking

Next.js App Router, TypeScript and Tailwind CSS serve the public booking site, staff portal and entry scanner. Supabase provides PostgreSQL, staff authentication and object storage. Guests book without an account. Staff reconcile UPI receipts with the restaurant’s account before the database issues an entry ticket.

The migrations create **New Year Celebration 2027** as a draft. Staff supply confirmed event timings, venue, capacity, prices, programmes, menus, contact details and the official UPI QR. The default hero is illustrative photography.

## Local development

Use Node.js 22 or newer, npm and a dedicated Supabase project or a local Supabase CLI stack with Docker.

1. Run `npm ci`.
2. Copy [.env.example](.env.example) to `.env.local` and set the four values below.
3. Apply the migrations and create the first administrator.
4. Run `npm run dev` and open `http://localhost:3000`. The staff sign-in page is `/admin/login`.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL, or the local API URL from `supabase status` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key, or the local anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase secret or legacy `service_role` key |
| `RATE_LIMIT_SECRET` | Random server-only value at least 32 characters long, shared by every instance of the same environment |

Generate a rate limit secret in a private terminal using `node -p "require('node:crypto').randomBytes(48).toString('hex')"`. Keep the actual values out of Git and shared logs.

### Supabase database and storage

Use a fresh project dedicated to this application. The migrations create the application tables in the public schema, server-only token tables in an unexposed schema, and three Storage buckets.

- **Local**. Run `npx supabase start` and `npx supabase migration up`. Use `npx supabase status` for local URLs and keys.
- **Hosted**. Run `npx supabase login`, then `npx supabase link --project-ref YOUR_PROJECT_REF` and `npx supabase db push`. The migrations can also be applied in filename order through the SQL editor for a new project. Use one migration workflow per project so the history stays consistent.

Keep `app_private` out of the Data API’s exposed schemas. In Supabase Auth settings, disable new-user sign-ups, including email sign-ups. Enable the email/password provider for administrator-created staff accounts. The local CLI configuration sets this up. Staff sign-in requires an active profile. [Supabase Auth settings](https://supabase.com/docs/guides/auth/general-configuration)

| Bucket | Access | Purpose |
| --- | --- | --- |
| `event-artwork` | Public object reads | Approved banners, logos, gallery and category images |
| `payment-qr` | Private | Official UPI QR. The booking-scoped endpoint serves it while the booking remains payable. |
| `payment-screenshots` | Private | Submitted proof. A staff route checks the session and database row permissions before serving it. |

Uploads accept JPEG, PNG and WEBP. The ceiling is 3 MiB per image and 4 MiB per form. A replacement UPI QR applies to future bookings. Existing bookings retain their original QR and instructions, so keep the old account available until its outstanding payments are reconciled.

### First administrator

Create a user in Supabase **Authentication → Users** with the actual work email, a unique strong password and a confirmed email. In the project owner’s SQL editor, link that user ID to an active profile. Replace the quoted placeholders before executing.

~~~sql
insert into public.staff_profiles (user_id, role, display_name, active)
select id, 'super_admin', '<staff display name>', true
from auth.users
where id = '<confirmed Auth user UUID>'::uuid
returning user_id, role;
~~~

Expect one row. Sign in at `/admin/login` and use **Staff management** to create individual accounts. Staff can change passwords under **Account**. A Supabase project owner can restore access through Supabase Auth or provision another administrator with the same SQL.

## Event preparation

1. In **Event settings**, upload the official restaurant logo and set the colours, phones, address, maps link and social links.
2. Open the draft under **Events**. Enter the actual entry opening time, event start and close, venue, capacity and approved terms. Add approved artwork, FAQ, schedule, entertainment and menu sections. Date and time fields use Asia/Kolkata.
3. Under **Ticket categories**, configure each pass, price, offer window, guest entitlements, category inventory and display order. Higher display-order numbers appear later. Set the adult and child entitlements for fixed breakdowns, or require guest counts for flexible passes in the event editor.
4. Preview the draft. **Published** makes event information visible. **Booking Open** requires a valid booking window. **Payment settings** must contain the official QR, UPI ID, account name and online enablement.
5. Use **Duplicate as a new draft** to reuse venue, policies, content, menu and pass categories. Enter new dates and review pricing and offers for the copy.

The database counts guests and pass quantities. Purchased prices, guest entitlements and inclusions are stored with each booking. An expired hold stops counting automatically and appears as expired in the booking register. On-time proof can extend the hold by the configured review duration. Turning off online booking stops new reservations while staff continue handling existing bookings.

## Staff workflows

| Role | Main work |
| --- | --- |
| Super administrator | All modules, staff access, payment settings, financial and customer exports, refunds, cancellations, entry corrections and audits |
| Event manager | Event and category setup, booking monitoring, ticket management and operational reports |
| Booking staff | Guest list, private holds, counter collections and sharing or printing tickets |
| Payment verification staff | Review submissions and private screenshots, verify received payments, request corrections and add notes |
| Entry staff | Scan or search tickets, record guest entry and see their relevant check-in history |

### Staff reservations for known guests

The Guest list is the landing page for sales staff. Use it to find an existing booking by mobile, name or reference. The On hold, Payment to verify, Confirmed and Expired views show which guests need attention.

1. Open **New booking**, choose the event, enter the guest’s name and mobile, and select passes. The screen shows guest count, price and current availability. Check the guest’s mobile against existing bookings if the sale may already have been entered.
2. Choose **Hold for payment** and set the deadline in IST. **Hold & share** saves the reservation against live inventory. From the booking, use **Share on WhatsApp** to open a prepared message or copy the private link. Staff send the message from their own device. Share links from the deployed HTTPS address so guests can open them.
3. The guest opens the invitation, checks their party and price, accepts the event terms and sees the restaurant’s QR. After paying, they submit their UTR and screenshot. Their original link tracks the status and opens the ticket once payment is verified.
4. For cash or UPI already received, choose **Payment received** on a new booking, or **Record a received payment** on the existing hold. Verify the collection and record the amount and UTR for UPI. Confirming issues the group ticket. Once a guest submits proof, authorise payment from **Payment verification**.
5. Share or print the group ticket. At entry, scan it and admit the number of guests who have arrived.

Private holds require the official UPI QR, ID and account name in **Payment settings**. They work while public online sales are disabled. The hold deadline defaults to the configured reservation duration and can be edited before saving. Holds take capacity immediately and release it at expiry. If payment arrives late, review the exception and recheck capacity before confirming it.

### Online UPI reconciliation

The customer selects passes, accepts the terms and saves a private booking link. They pay the displayed amount using the restaurant’s QR and submit a UTR and screenshot. A return from a UPI app does not affect confirmation.

In **Payment verification**, match the reference and amount in the receiving account. Enter the actual amount and optionally the received time, then attest to the independent check. Approval confirms the booking and issues one QR ticket atomically. The same verified UTR cannot be reused across online and counter bookings.

For unclear payment details, choose **Request correction** when enabled. The decision message is visible to the customer. Use the internal notes field for staff-only notes. Expired holds require explicit exception review and a fresh capacity check. A super administrator can record an unallocated receipt for manual refund reconciliation.

### Counter sales, tickets and refunds

- Use **Complimentary passes** to issue administrator-approved free tickets from the same inventory.
- The private ticket page offers downloadable PNG, PDF and a landscape print PDF. The landscape ticket is the first print page. Following pages contain pass details and terms.
- Share the private ticket link directly. WhatsApp sharing opens the standard sharing interface.
- At the venue, open `/entry` on HTTPS and allow camera access. Scan the entry QR or search by the printed `T-BR-…` serial. Enter the number of arriving guests and confirm. Repeat for later arrivals under the same ticket. The scan itself does not consume entry entitlement.
- A super administrator can adjust attendance with a signed guest count and a reason.
- To cancel, open the booking and enter the reason. A confirmed cancellation releases inventory only when the event policy permits it and no guest has entered. Process any refund manually, then record its amount, reference, time and reason. Partial refunds may be recorded up to the verified collection.

Reports support event and inclusive date filters in IST. Super administrators can export financial and customer records. Exports accept up to 25,000 rows and 4 MiB per request. Use date filters for larger registers. [Vercel Function limits](https://vercel.com/docs/functions/limitations)

## Vercel preparation

1. If using source control, commit the source and lockfile and keep `.env.local` and generated dependencies out of the repository.
2. Use Vercel’s Next.js framework preset, Node.js 22 or newer and the `npm run build` build command.
3. Add all four environment variables to the intended deployment environment. Use a separate Supabase project for previews or staging. Set the Supabase Auth site URL to the intended HTTPS origin and allow only the redirect URLs in use.
4. Run the launch checklist with the restaurant’s approved assets and staff accounts. Enable online booking once reconciliation and entry tests pass.

Image validation and ticket rendering use the Node runtime. A reverse proxy outside Vercel should replace forwarded client IP headers at ingress. The application uses these for rate limiting alongside per-mobile and per-booking limits. Reservation expiry requires no scheduled job.

## Test checklist

Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. The database suite applies the real migrations in PGlite using local Auth and Storage metadata fixtures. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for verification results.

To test actual concurrent transactions, set `POSTGRES_BIN` to a local PostgreSQL installation’s bin directory and run `npm run test:concurrency`. The script starts a disposable loopback-only database on an available port and exercises parallel final reservations, admissions and UPI approvals. Set `POSTGRES_TEST_ROOT` to a writable directory if PostgreSQL cannot initialise a cluster in the default temporary directory.

Before opening sales, run these on the configured Supabase environment with test guests and a separate test event.

- [ ] Confirm draft visibility and all five staff roles. Verify public and unauthorised access cannot retrieve staff data, private screenshots or report exports.
- [ ] Test booking and screenshot upload on Android and iPhone. Check the verified UPI recipient, QR download, UPI app link, file limits and private status link.
- [ ] Independently reconcile a controlled UPI payment. Check rejection, correction, duplicate reference, amount mismatch and late payments with and without capacity.
- [ ] Record cash, UPI and complimentary passes. Try to reserve the final pass concurrently from two devices and confirm one succeeds.
- [ ] With public booking disabled, create a staff hold from the Guest list, open the shared link on another device, accept the terms, submit proof and verify the same booking produces the ticket. Test a second hold paid at the counter and an expired hold whose capacity has been taken.
- [ ] Download PDF and PNG tickets, print the landscape ticket and scan it. Check valid, invalid, cancelled, partially used and fully used states.
- [ ] Attempt simultaneous admissions from two devices. Check the remaining count, audit trail and administrator correction.
- [ ] Test cancellation and manual refunds. Inspect booking, revenue, attendance and customer exports with the intended roles.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No public event appears | Verify the database configuration and event publication. The New Year event starts as a draft. |
| Event shows passes but booking is closed | Check the event status, IST booking window, online toggle and guest and category inventory. |
| A Supabase user cannot open the staff portal | Check for an active application profile with the intended role. |
| Payment image fails to upload | Check the file type and size, configured cap and private bucket. Convert HEIC photos to JPEG, PNG or WEBP. |
| UPI QR or ticket files do not load | Check variables, object paths and Storage availability. The payment QR requires a valid link and payable hold. |
| Payment approval shows an exception | Verify amount and UTR, review the expired hold and recheck capacity. Use the exception-receipt flow when money arrived but a ticket cannot be issued. |
| Camera cannot start | Use HTTPS, grant permission and check if another app is using the camera. Use manual serial search as a fallback. |
| Report exceeds the export limit | Narrow the event or date range and export the remaining periods separately. |

## Default photography

The [site hero](public/evening-at-brindavan.webp) was generated with the built-in image tool and optimised for web delivery. The scene is illustrative. Upload approved restaurant or event photography through the event editor.

Image prompt

> Use case: photorealistic-natural. Create a cinematic ultra-wide landscape editorial hospitality photograph for the top of a premium Indian restaurant's celebration booking website. A sophisticated garden pavilion dinner at dusk, polished glasses, natural cream linens, small flickering candles, green tropical foliage and warm understated golden string lights, with a few warmly illuminated architectural arches in the distance. Beautiful realistic texture and natural low-light depth. Dark, soft, emerald-toned low detail on the left third for white website typography; visual interest concentrated center-right with a candlelit fully set table visible in the right foreground. Palette of deep forest green, amber, antique gold and warm ivory. No people, no signage, no logos, no text, no watermarks, no identifiable real venue, no food closeups. The photo should suggest generous hospitality, with a moody sophisticated magazine aesthetic. Wide landscape ratio.
#   B R _ N e w Y e a r _ 2 0 2 7  
 