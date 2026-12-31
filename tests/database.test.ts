import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { unzipSync, strFromU8 } from 'fflate';
import { csv, excel, reports, type ReportRow } from '../src/lib/reports';
import type { Entry } from '../src/lib/domain';
import { categoryBookingDetails } from '../src/lib/validation';

const db = new PGlite();
const staff = {
  admin: randomUUID(), fullAdmin: randomUUID(), manager: randomUUID(), desk: randomUUID(), verifier: randomUUID(), gate: randomUUID(), outsider: randomUUID(),
};
let driver: Pick<PGlite, 'query'> = db;
let sequence = 0;

async function scalar<T>(sql: string, parameters: unknown[] = []): Promise<T> {
  const result = await driver.query<{ value: T }>(sql, parameters);
  return result.rows[0].value;
}

async function asRole<T>(role: 'anon' | 'authenticated' | 'service_role', id: string | null, fn: () => Promise<T>) {
  return db.transaction(async (tx: Transaction) => {
    driver = tx;
    try {
      await tx.exec('set local role ' + role);
      if (id) await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
      return await fn();
    } finally { driver = db; }
  });
}

type Fixture = { id: string; slug: string; category: string; terms: string };
type Reservation = { reference: string; token: string };
type Lookup = { id: string; status: string; payment_status: string; ticket_token: string | null; can_submit: boolean;
  staff_reservation: boolean; terms_accepted: boolean; terms: string | null; terms_version: string | null;
  payment: { upi_id: string | null; qr_path: string | null; display_name: string };
  items: { name: string; inclusions: string[]; unit_paise: number }[] };
type Desk = { id: string; reference: string };

before(async () => {
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls;" +
    "create schema auth; create schema storage; create table auth.users(id uuid primary key,email text);" +
    "create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;" +
    "create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);" +
    "create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));",
  );
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
  const reservedRoles = ['super_admin','admin','event_manager','booking_staff','payment_verifier','entry_staff'];
  for (const [index, [name, id]] of Object.entries(staff).entries()) {
    await db.query('insert into auth.users(id,email) values($1,$2)', [id, name + '@example.test']);
    if (reservedRoles[index]) await db.query('insert into public.staff_profiles(user_id,role,display_name) values($1,$2,$3)', [id,reservedRoles[index],name]);
  }
  await db.exec("insert into storage.objects values('payment-qr','restaurant/test.png')");
  await asRole('authenticated', staff.admin, () => scalar("select public.save_settings('payment',$1) value", [JSON.stringify({
    qr_path: 'restaurant/test.png', upi_id: 'devfixture@example', display_name: 'TEST FIXTURE', online_enabled: true,
    reservation_minutes: 5, review_hold_minutes: 15,
  })]));
}, { timeout: 120000 });

after(async () => db.close());

async function fixture(capacity: number, guestCount = 2, categoryLimit?: number): Promise<Fixture> {
  const slug = 'fixture-' + ++sequence;
  const patch = {
    slug, name: 'Development test event ' + sequence, reference_prefix: 'BR-TEST', description: 'Automated test fixture',
    starts_at: new Date(Date.now() + 3600000).toISOString(), ends_at: new Date(Date.now() + 10800000).toISOString(),
    entry_opens_at: new Date(Date.now() - 900000).toISOString(), venue: 'TEST VENUE', terms: 'TEST TERMS',
    capacity, booking_opens_at: new Date(Date.now() - 3600000).toISOString(),
    booking_closes_at: new Date(Date.now() + 1800000).toISOString(), status: 'booking_open',
    require_guest_breakdown: true, allow_corrections: true, release_on_cancel: true,
  };
  const id = await asRole('authenticated', staff.fullAdmin, () => scalar<string>(
    "select public.save_event(null,$1,'[]','[]') value", [JSON.stringify(patch)],
  ));
  const category = await asRole('authenticated', staff.fullAdmin, () => scalar<string>("select public.save_category($1,null,$2) value", [
    id, JSON.stringify({ name: 'Development pass', price_paise: 110000, offer_paise: 100000, guests_per_ticket: guestCount,
      adults_per_ticket: guestCount, inclusions: ['Fixture inclusion'], inventory_limit: categoryLimit }),
  ]));
  const { terms_version: terms } = await scalar<{ terms_version: string }>("select public.published_event($1) value", [slug]);
  return { id, slug, category, terms };
}

function order(event: Fixture, opts = {}) {
  return { name: 'Development guest', mobile: '9000000000', whatsapp: '', email: '', items: [{ category_id: event.category, quantity: 1 }],
    terms_accepted: true, terms_version: event.terms, expected_paise: 100000, ...opts };
}
function reserve(event: Fixture, options?: Record<string, unknown>, token = randomBytes(32).toString('hex')) {
  return scalar<Reservation>("select public.reserve_booking($1,$2,$3) value", [event.slug, JSON.stringify(order(event, options)), token]);
}
function lookup(reservation: Reservation, token = reservation.token) {
  return scalar<Lookup | null>('select public.booking_lookup($1,$2) value', [reservation.reference, token]);
}
async function submit(reservation: Reservation, utr: string) {
  const row = await lookup(reservation);
  assert.ok(row);
  const objectPath = row.id + '/' + randomUUID() + '.png';
  await db.query("insert into storage.objects values('payment-screenshots',$1)", [objectPath]);
  return scalar<{ submission_id: string; late: boolean }>('select public.submit_payment($1,$2,$3,$4) value', [reservation.reference,reservation.token,utr,objectPath]);
}
function review(submission: string, decision = 'verified', amount = 100000, verified = true, exception = false) {
  return asRole('authenticated', staff.verifier, () => scalar<{ booking_id: string; ticket_id: string | null }>(
    'select public.review_payment($1,$2,$3,$4,$5,$6) value', [submission,decision,amount,verified,exception,'Development review notes'],
  ));
}
function desk(event: Fixture, mode: 'cash' | 'upi' | 'complimentary', utr?: string, request = randomUUID()) {
  return asRole('authenticated', mode === 'complimentary' ? staff.admin : staff.desk, () => scalar<Desk>(
    'select public.counter_booking($1,$2,$3,$4) value', [event.id,JSON.stringify(order(event, {
      mode, utr, independently_verified: true, received_paise: 100000, expected_paise: mode === 'complimentary' ? 0 : 100000,
    })),mode === 'complimentary',request],
  ));
}

function staffHold(event: Fixture, request = randomUUID(), deadline = new Date(Date.now() + 1800000).toISOString()) {
  return asRole('authenticated', staff.desk, () => scalar<Desk>('select public.staff_reserve_booking($1,$2,$3) value', [
    event.id, JSON.stringify(order(event, { hold_until: deadline, terms_accepted: false })), request,
  ]));
}

async function invitation(booking: Desk): Promise<Reservation> {
  const token = await asRole('authenticated', staff.desk, () =>
    scalar<string>('select public.staff_reservation_link($1) value', [booking.id]));
  assert.match(token, /^[a-f0-9]{64}$/);
  return { reference: booking.reference, token };
}

function acceptInvite(reservation: Reservation, version: string, token = reservation.token) {
  return asRole('service_role', null, () => scalar('select public.accept_staff_reservation_terms($1,$2,$3) value', [
    reservation.reference, token, version,
  ]));
}

function collectHold(booking: Desk, mode = 'cash', amount = 100000, utr: string | null = null, late = false) {
  return asRole('authenticated', staff.admin, () => scalar<string>(
    'select public.confirm_staff_reservation($1,$2,$3,$4,true,$5) value', [booking.id, mode, amount, utr, late],
  ));
}

test('draft remains private and guest and staff permissions protect data and functions', async () => {
  const publicCatalog = await asRole('service_role', null, () =>
    scalar<{ events: unknown[] }>('select public.catalog() value'),
  );
  assert.deepEqual(publicCatalog.events, []);
  assert.equal(await scalar("select public.published_event('new-year-2027') value"), null);
  await assert.rejects(asRole('anon', null, () => scalar("select count(*) value from public.customers")), /permission denied/);
  await assert.rejects(asRole('anon', null, () => scalar("select public.booking_lookup('BR-TEST-000001','guess') value")), /permission denied/);
  await assert.rejects(asRole('authenticated', staff.gate, () => scalar("select public.save_settings('payment','{}') value")), /FORBIDDEN/);
  assert.equal(await asRole('authenticated', staff.outsider, () => scalar("select public.has_permission('event_write') value")), false);
  assert.equal(await scalar("select public value from storage.buckets where id='payment-screenshots'"), false);
});

test('category saves accept flexible guest counts and explain pricing, date and allowance conflicts', async () => {
  const event = await fixture(8);
  const form = new FormData();
  form.set('price_paise', '0');
  form.set('guests_per_ticket', '2');
  assert.throws(() => categoryBookingDetails(form), /Enter a regular price between/);

  form.set('price_paise', '999.50');
  form.set('offer_paise', '999.50');
  assert.throws(() => categoryBookingDetails(form), /below the regular price/);

  form.set('offer_paise', '899.50');
  form.set('offer_starts_at', '2026-12-30T18:00');
  form.set('offer_ends_at', '2026-12-30T17:00');
  assert.throws(() => categoryBookingDetails(form), /Offer ends to a time after Offer starts/);

  form.set('offer_ends_at', '2026-12-30T19:00');
  form.set('adults_per_ticket', '2');
  form.set('children_per_ticket', '1');
  assert.throws(() => categoryBookingDetails(form), /total fits within Guests per ticket/);

  form.set('adults_per_ticket', '');
  form.set('children_per_ticket', '');
  const details = categoryBookingDetails(form);
  assert.deepEqual([details.guests_per_ticket, details.adults_per_ticket, details.children_per_ticket], [2, 0, 0]);
  const save = (category: string | null) => asRole('authenticated', staff.fullAdmin, () => scalar<string>(
    'select public.save_category($1,$2,$3) value', [event.id, category, JSON.stringify({ name: 'Flexible pass', ...categoryBookingDetails(form) })],
  ));
  const category = await save(null);
  form.set('adults_per_ticket', '1');
  assert.equal(await save(category), category);
  assert.deepEqual(await scalar('select array[price_paise,offer_paise,guests_per_ticket,adults_per_ticket,children_per_ticket] value from public.ticket_categories where id=$1',
    [category]), [99950, 89950, 2, 1, 0]);
});

test('removing a pass deletes unused categories and keeps existing reservations payable', async () => {
  const event = await fixture(8);
  const unused = await asRole('authenticated', staff.admin, () => scalar<string>(
    'select public.save_category($1,null,$2) value', [event.id, JSON.stringify({name:'Unused pass',price_paise:99900,guests_per_ticket:1})],
  ));
  const remove = (id: string, actor = staff.admin) => asRole('authenticated', actor, () => scalar(
    'select public.remove_ticket_category($1,$2) value', [event.id,id],
  ));
  const hold = await staffHold(event);
  await assert.rejects(remove(unused, staff.manager), /FORBIDDEN/);
  await remove(unused);
  await remove(event.category);
  await remove(event.category);
  assert.equal(await scalar('select count(*)::int value from public.ticket_categories where id=$1', [unused]), 0);
  assert.equal(await scalar('select archived_at is not null and not active value from public.ticket_categories where id=$1', [event.category]), true);
  await assert.rejects(staffHold(event), /INVALID_SELECTION/);
  await assert.rejects(asRole('authenticated', staff.admin, () => scalar(
    'select public.save_category($1,$2,$3) value', [event.id,event.category,JSON.stringify({active:true})],
  )), /CATEGORY_REMOVED/);
  const duplicated = await asRole('authenticated', staff.admin, () => scalar<string>(
    'select public.duplicate_event($1,$2,$3,$4) value', [event.id,'Category copy','category-copy-' + sequence,'BR-TEST'],
  ));
  assert.equal(await scalar('select count(*)::int value from public.ticket_categories where event_id=$1', [duplicated]), 0);
  await collectHold(hold);
  assert.equal(await scalar('select count(*)::int value from public.tickets where booking_id=$1', [hold.id]), 1);
});

test('deleting a customer record preserves booking, payment and ticket snapshots', async () => {
  const event = await fixture(8);
  const mobile = '9000000099';
  const booking = await asRole('authenticated', staff.desk, () => scalar<Desk>(
    'select public.counter_booking($1,$2,false,$3) value', [event.id,JSON.stringify(order(event, {
      mobile, mode:'cash', independently_verified:true, received_paise:100000,
    })),randomUUID()],
  ));
  const oldId = await scalar<string>('select customer_id value from public.bookings where id=$1', [booking.id]);
  const remove = (actor: string) => asRole('authenticated', actor, () => scalar('select public.delete_customer_record($1) value', [oldId]));
  await assert.rejects(remove(staff.desk), /FORBIDDEN/);
  await remove(staff.admin);
  await remove(staff.admin);
  assert.equal(await scalar('select count(*)::int value from public.customers where id=$1', [oldId]), 0);
  assert.deepEqual(await scalar('select jsonb_build_object(\'customer_id\',customer_id,\'mobile\',mobile,\'status\',status) value from public.bookings where id=$1', [booking.id]),
    {customer_id:null,mobile,status:'confirmed'});
  assert.equal(await scalar('select count(*)::int value from public.payments where booking_id=$1', [booking.id]), 1);
  assert.equal(await scalar('select count(*)::int value from public.tickets where booking_id=$1', [booking.id]), 1);
  await reserve(event, { mobile });
  assert.notEqual(await scalar('select id value from public.customers where mobile=$1', [mobile]), oldId);
});

test('staff context and booking options preserve permission boundaries and staff emails stay admin-only', async () => {
  const event = await fixture(6);
  const access = (id: string) => asRole('authenticated', id, () =>
    scalar<{ user_id: string; permissions: string[] }>('select public.staff_access() value'));
  assert.deepEqual((await access(staff.fullAdmin)).permissions.sort(), (await access(staff.admin)).permissions.sort());
  const email = await asRole('authenticated', staff.fullAdmin, () => scalar('select email value from public.staff_accounts() where user_id=$1', [staff.desk]));
  assert.equal(email, 'desk@example.test');
  await asRole('authenticated', staff.fullAdmin, () => scalar("select public.save_staff($1,'Admin fixture','admin',true) value", [staff.fullAdmin]));
  await assert.rejects(asRole('authenticated', staff.fullAdmin, () => scalar(
    "select public.save_staff($1,'Admin fixture','booking_staff',true) value", [staff.fullAdmin],
  )), /CANNOT_REMOVE_SELF/);
  const draft = await asRole('authenticated', staff.admin, () => scalar<string>("select public.save_event(null,$1,'[]','[]') value", [
    JSON.stringify({ name: 'Private role test draft', slug: 'role-test-private-draft', reference_prefix: 'BR-TEST', status: 'draft' }),
  ]));
  for (const id of [staff.manager, staff.desk]) {
    const asOperator = <T>(fn: () => Promise<T>) => asRole('authenticated', id, fn);
    const operator = await access(id);
    assert.equal(operator.user_id, id);
    assert.deepEqual(operator.permissions.sort(), ['bookings_read','desk_book','payments_review']);
    await assert.rejects(asOperator(() => scalar('select count(*) value from public.staff_accounts()')), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.save_staff($1,'Restricted','admin',true) value", [id])), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.save_settings('organisation','{}') value")), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.save_event($1,'{}','[]','[]') value", [event.id])), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.save_category($1,$2,'{}') value", [event.id,event.category])), /FORBIDDEN/);
    assert.equal(await asOperator(() => scalar('select count(*)::int value from public.activity_logs')), 0);
    assert.equal(await asOperator(() => scalar('select count(*)::int value from public.events where id=$1', [draft])), 0);
    const events = await asOperator(() => scalar<string[]>(
      "select array(select id from public.events where status in ('published','booking_open','booking_closed') and archived_at is null and ends_at>now()) value",
    ));
    assert.ok(events.includes(event.id));
    const bookingPage = await asOperator(() => scalar<{ selected_id: string; view: { available_guests: number } }>(
      'select public.staff_booking_page($1,false) value', [event.id],
    ));
    assert.equal(bookingPage.selected_id, event.id);
    assert.equal(bookingPage.view.available_guests, 6);
    await assert.rejects(asOperator(() => scalar('select public.staff_booking_page($1,true) value', [event.id])), /FORBIDDEN/);
  }
  assert.equal(await asRole('authenticated', staff.outsider, () => scalar('select public.staff_access() value')), null);
  await assert.rejects(asRole('anon', null, () => scalar('select public.staff_access() value')), /permission denied/);
});

test('online reservation snapshots the order, payment is manually verified and the ticket is issued once', async () => {
  const event = await fixture(8);
  await assert.rejects(reserve(event, { expected_paise: 99 }), /PRICE_CHANGED/);
  await assert.rejects(reserve(event, { terms_version: 'old' }), /TERMS_CHANGED/);
  const reservation = await reserve(event);
  assert.deepEqual(await reserve(event, undefined, reservation.token), reservation);
  assert.equal(await lookup(reservation, randomBytes(32).toString('hex')), null);
  const initial = await lookup(reservation);
  assert.ok(initial);
  assert.equal(initial.status, 'payment_pending');
  assert.equal(initial.ticket_token, null);
  const submission = await submit(reservation,'TESTUTR00001');
  assert.equal((await lookup(reservation))?.status,'under_verification');
  assert.equal((await lookup(reservation))?.ticket_token, null);
  await assert.rejects(review(submission.submission_id, 'verified', 100000, false), /VERIFY_FIRST/);
  await assert.rejects(review(submission.submission_id, 'verified', 99999), /AMOUNT_MISMATCH/);
  await assert.rejects(asRole('authenticated',staff.gate,() => scalar(
    "select public.review_payment($1,'verified',100000,true,false,null) value", [submission.submission_id],
  )), /FORBIDDEN/);
  const approval = await review(submission.submission_id);
  assert.ok(approval.ticket_id);
  const final = await lookup(reservation);
  assert.equal(final?.status, 'confirmed');
  assert.match(final?.ticket_token ?? '', /^[a-f0-9]{64}$/);
  await assert.rejects(review(submission.submission_id), /ALREADY_REVIEWED/);
  await asRole('authenticated',staff.fullAdmin,() => scalar('select public.save_category($1,$2,$3) value', [
    event.id,event.category,JSON.stringify({ name: 'Changed test name', price_paise: 120000, inclusions: [] }),
  ]));
  assert.equal((await lookup(reservation))?.items[0].name, 'Development pass');
  assert.equal((await lookup(reservation))?.items[0].unit_paise, 100000);
  assert.deepEqual((await lookup(reservation))?.items[0].inclusions, ['Fixture inclusion']);
  assert.equal(await asRole('authenticated',staff.gate,() => scalar<number>('select count(*)::int value from public.bookings')), 0);
  await assert.rejects(asRole('authenticated',staff.desk,() => scalar(
    "select public.report_rows('revenue','{}',0,25) value",
  )), /FORBIDDEN/);
});

test('requested corrections retain history and transaction references cannot be reused', async () => {
  const event = await fixture(8);
  const first = await reserve(event);
  const bad = await submit(first,'CORRECTION001');
  await review(bad.submission_id,'correction');
  assert.equal((await lookup(first))?.status,'payment_rejected');
  assert.equal((await lookup(first))?.can_submit,true);
  const good = await submit(first,'CORRECTION002');
  await review(good.submission_id);
  assert.equal(await scalar<number>('select count(*)::int value from public.payment_submissions where booking_id=(select id from public.bookings where reference=$1)',[first.reference]),2);
  const second = await reserve(event);
  const duplicate = await submit(second,'correction002');
  assert.equal(await scalar<boolean>('select duplicate_reference value from public.payment_submissions where id=$1',[duplicate.submission_id]),true);
  await assert.rejects(review(duplicate.submission_id), /DUPLICATE_UTR/);
  await assert.rejects(desk(event,'upi','CORRECTION002'), /DUPLICATE_UTR/);
  await review(duplicate.submission_id,'rejected');
  assert.equal((await lookup(second))?.can_submit,false);
});

test('counter, UPI and complimentary bookings share capacity and a retry does not duplicate a sale', async () => {
  const event = await fixture(6,2);
  const request = randomUUID();
  const cash = await desk(event,'cash',undefined,request);
  assert.deepEqual(await desk(event,'cash',undefined,request),cash);
  const upi = await desk(event,'upi','COUNTERTEST01');
  const pass = await desk(event,'complimentary');
  for (const [row,mode] of [[cash,'cash'],[upi,'upi'],[pass,'complimentary']] as const) {
    assert.equal(await scalar('select mode value from public.payments where booking_id=$1',[row.id]),mode);
    assert.ok(await scalar('select serial value from public.tickets where booking_id=$1',[row.id]));
  }
  await assert.rejects(reserve(event), /CAPACITY_UNAVAILABLE/);
  const publicView = await scalar<{ accepting: boolean; available_guests: number }>('select public.published_event($1) value',[event.slug]);
  assert.equal(publicView.accepting,false);
  assert.equal(publicView.available_guests,0);
});

test('a staff hold works with public sales paused, and its private link carries verified payment to the original booking', async () => {
  const event = await fixture(2, 2, 1);
  await db.exec('update public.payment_settings set online_enabled=false');
  try {
    await assert.rejects(reserve(event), /BOOKINGS_CLOSED/);
    await assert.rejects(staffHold(event, randomUUID(), new Date(Date.now() - 60000).toISOString()), /INVALID_HOLD_DEADLINE/);
    await assert.rejects(staffHold(event, randomUUID(), new Date(Date.now() + 4 * 3600000).toISOString()), /INVALID_HOLD_DEADLINE/);
    const request = randomUUID();
    const held = await staffHold(event, request);
    assert.deepEqual(await staffHold(event, request), held);
    assert.equal(await scalar('select source value from public.bookings where id=$1', [held.id]), 'counter');
    assert.equal(await scalar('select created_by value from public.bookings where id=$1', [held.id]), staff.desk);
    await assert.rejects(desk(event, 'cash'), /CAPACITY_UNAVAILABLE/);
    await assert.rejects(asRole('authenticated', staff.gate, () =>
      scalar('select public.staff_reservation_link($1) value', [held.id])), /FORBIDDEN/);
    assert.equal(await asRole('authenticated', staff.verifier, () =>
      scalar<number>('select count(*)::int value from public.bookings where id=$1', [held.id])), 0);
    const link = await invitation(held);
    const pending = await lookup(link);
    assert.ok(pending);
    assert.equal(pending.status, 'payment_pending');
    assert.equal(pending.staff_reservation, true);
    assert.equal(pending.terms_accepted, false);
    assert.equal(pending.terms, 'TEST TERMS');
    assert.equal(pending.ticket_token, null);
    assert.ok(pending.terms_version);
    await assert.rejects(submit(link, 'STAFFHOLD123'), /TERMS_REQUIRED/);
    await assert.rejects(acceptInvite(link, pending.terms_version, randomBytes(32).toString('hex')), /INVALID_LINK/);
    await assert.rejects(acceptInvite(link, 'old-version'), /TERMS_CHANGED/);
    await acceptInvite(link, pending.terms_version);
    assert.equal((await lookup(link))?.terms_accepted, true);
    const proof = await submit(link, 'STAFFHOLD123');
    assert.equal((await lookup(link))?.status, 'under_verification');
    assert.equal((await lookup(link))?.ticket_token, null);
    await assert.rejects(collectHold(held), /PAYMENT_IN_REVIEW/);
    assert.equal(await asRole('authenticated', staff.verifier, () =>
      scalar<number>('select count(*)::int value from public.bookings where id=$1', [held.id])), 1);
    await asRole('authenticated', staff.verifier, () =>
      scalar('select public.payment_note($1,$2) value', [held.id, 'Matched the staff booking to the receipt.']));
    const approved = await review(proof.submission_id);
    assert.equal(approved.booking_id, held.id);
    assert.ok(approved.ticket_id);
    const final = await lookup(link);
    assert.equal(final?.status, 'confirmed');
    assert.ok(final?.ticket_token);
    assert.equal(await scalar('select serial value from public.tickets where booking_id=$1', [held.id]), 'T-' + held.reference);
  } finally {
    await db.exec('update public.payment_settings set online_enabled=true');
  }
});

test('an administrator can activate staff payment links with a UPI ID or QR and edits preserve issued links', async () => {
  const event = await fixture(10);
  const asAdmin = <T>(fn: () => Promise<T>) => asRole('authenticated', staff.admin, fn);
  const settingsPatch = (patch: Record<string, unknown>) =>
    scalar("select public.save_settings('payment',$1) value", [JSON.stringify(patch)]);
  const save = (patch: Record<string, unknown>) => asAdmin(() => settingsPatch(patch));
  const ready = () => asRole('authenticated', staff.desk, () => scalar<boolean>(
    "select (public.staff_event($1)->'staff_reservations'->>'ready')::boolean value", [event.id],
  ));
  try {
    await assert.rejects(asRole('authenticated', staff.desk, () => settingsPatch({ upi_id: 'agent@example' })), /FORBIDDEN/);
    await save({ online_enabled: false, qr_path: null, upi_id: null, display_name: null });
    assert.equal(await ready(), false);
    await assert.rejects(staffHold(event), /ASSISTED_PAYMENTS_NOT_READY/);

    await save({ upi_id: 'first-desk@example' });
    assert.equal(await ready(), true);
    const first = await invitation(await staffHold(event));
    const idPayment = (await lookup(first))?.payment;
    assert.equal(idPayment?.upi_id, 'first-desk@example');
    assert.equal(idPayment?.qr_path, null);
    assert.equal(idPayment?.display_name, 'Brindavan Resto');
    await assert.rejects(reserve(event), /BOOKINGS_CLOSED/);
    await assert.rejects(save({ online_enabled: true }), /PUBLIC_PAYMENTS_NOT_READY/);

    await save({ qr_path: 'restaurant/test.png', upi_id: null, display_name: 'Scanner payee' });
    assert.equal(await ready(), true);
    const second = await invitation(await staffHold(event));
    const qrPayment = (await lookup(second))?.payment;
    assert.equal(qrPayment?.qr_path, 'restaurant/test.png');
    assert.equal(qrPayment?.upi_id, null);
    assert.equal(qrPayment?.display_name, 'Scanner payee');
    await save({ upi_id: 'second-desk@example' });
    const third = await invitation(await staffHold(event));
    assert.equal((await lookup(third))?.payment.qr_path, null);
    assert.deepEqual((await lookup(first))?.payment, idPayment);
    assert.deepEqual((await lookup(second))?.payment, qrPayment);
  } finally {
    await save({ qr_path: 'restaurant/test.png', upi_id: 'devfixture@example', display_name: 'TEST FIXTURE', online_enabled: true });
  }
});

test('staff record cash or verified UPI against an existing hold and an expired hold must pass a fresh capacity check', async () => {
  await desk(await fixture(2), 'upi', 'USEDSTAFFUTR01');
  const event = await fixture(4, 2);
  const held = await staffHold(event);
  const link = await invitation(held);
  await assert.rejects(collectHold(held, 'cash', 9999), /AMOUNT_MISMATCH/);
  await assert.rejects(collectHold(held, 'upi', 100000, 'USEDSTAFFUTR01'), /DUPLICATE_UTR/);
  assert.equal((await lookup(link))?.status, 'payment_pending');
  assert.equal(await collectHold(held), held.id);
  assert.equal(await collectHold(held), held.id);
  assert.equal(await scalar<number>('select count(*)::int value from public.payments where booking_id=$1', [held.id]), 1);
  assert.ok((await lookup(link))?.ticket_token);

  const expired = await staffHold(event);
  const expiredLink = await invitation(expired);
  await db.query("update public.inventory_reservations set expires_at=now()-interval '1 minute' where booking_id=$1", [expired.id]);
  assert.equal((await lookup(expiredLink))?.status, 'expired');
  await assert.rejects(collectHold(expired, 'cash'), /EXCEPTION_REVIEW/);
  await desk(event, 'cash');
  await assert.rejects(collectHold(expired, 'cash', 100000, null, true), /CAPACITY_UNAVAILABLE/);
  assert.equal((await lookup(expiredLink))?.ticket_token, null);

  const laterEvent = await fixture(2, 2);
  const later = await staffHold(laterEvent);
  assert.equal(await collectHold(later, 'upi', 100000, 'STAFFDESKUPI01'), later.id);
  assert.equal(await scalar('select utr value from public.payments where booking_id=$1', [later.id]), 'STAFFDESKUPI01');
});

test('expired holds release inventory and a late payment cannot take allocated capacity', async () => {
  const event = await fixture(2,2,1);
  const expired = await reserve(event);
  await db.query("update public.inventory_reservations set expires_at=now()-interval '1 minute' where booking_id=(select id from public.bookings where reference=$1)", [expired.reference]);
  assert.equal((await lookup(expired))?.status,'expired');
  await desk(event,'cash');
  const late = await submit(expired,'LATEPAYMENT1');
  assert.equal(late.late,true);
  await assert.rejects(review(late.submission_id), /EXCEPTION_REVIEW/);
  await assert.rejects(review(late.submission_id,'verified',100000,true,true),/CAPACITY_UNAVAILABLE/);
  const booking = await asRole('authenticated',staff.admin,() => scalar<string>(
    "select public.record_exception_receipt($1,100000,true,'Sold out after expiry') value",[late.submission_id],
  ));
  assert.equal((await lookup(expired))?.status,'cancelled');
  assert.equal((await lookup(expired))?.ticket_token,null);
  const refund = await asRole('authenticated',staff.admin,() => scalar(
    "select public.record_refund($1,100000,'MANUAL-REFUND-FIXTURE','Receipt without capacity',now()) value",[booking],
  ));
  assert.ok(refund);
  assert.equal((await lookup(expired))?.payment_status,'refunded');
});

test('an explicit late exception can be approved if inventory is still available', async () => {
  const event = await fixture(2);
  const expired = await reserve(event);
  await db.query("update public.inventory_reservations set expires_at=now()-interval '1 minute' where booking_id=(select id from public.bookings where reference=$1)", [expired.reference]);
  const late = await submit(expired,'LATEPAYMENT2');
  await review(late.submission_id,'verified',100000,true,true);
  assert.equal((await lookup(expired))?.status,'confirmed');
});

test('partial admission, idempotent rescans, signed corrections, cancellation and manual refunds', async () => {
  const event = await fixture(4,4);
  const booking = await desk(event,'cash');
  const serial = 'T-' + booking.reference;
  type Entry = { id: string; result: string; admitted: number; remaining: number };
  const find = () => asRole('authenticated',staff.gate,() => scalar<Entry | null>('select public.entry_lookup($1) value',[serial]));
  const entry = await find();
  assert.ok(entry);
  assert.equal(entry.result,'valid');
  assert.equal(entry.admitted,0);
  const share = await asRole('authenticated',staff.desk,() => scalar<string>('select public.staff_ticket_link($1) value',[booking.id]));
  const publicTicket = await scalar<{ entry_token: string }>('select public.share_ticket($1) value',[share]);
  assert.notEqual(share, publicTicket.entry_token);
  const scanned = await asRole('authenticated',staff.gate,() => scalar<Entry>('select public.entry_lookup($1) value',[publicTicket.entry_token]));
  assert.equal(scanned.id,entry.id);
  assert.equal(scanned.admitted,0);
  assert.equal(await asRole('authenticated',staff.gate,() => scalar('select public.entry_lookup($1) value',[share])),null);
  const request = randomUUID();
  const admit = (amount: number, key = randomUUID()) => asRole('authenticated', staff.gate, () => scalar<Entry>(
    'select public.admit_guests($1,$2,$3,null) value',[entry.id,amount,key],
  ));
  assert.equal((await admit(2,request)).result,'partial');
  assert.equal((await admit(2,request)).admitted,2);
  assert.equal((await find())?.remaining,2);
  await assert.rejects(admit(3),/ENTRY_LIMIT/);
  assert.equal((await admit(2)).result,'invalid');
  await assert.rejects(admit(1),/ENTRY_LIMIT/);
  await assert.rejects(asRole('authenticated',staff.gate,() => scalar('select public.admit_guests($1,-1,$2,$3) value',[entry.id,randomUUID(),'Test correction'])),/FORBIDDEN/);
  const corrected = await asRole('authenticated',staff.admin,() => scalar<Entry>('select public.admit_guests($1,-1,$2,$3) value',[entry.id,randomUUID(),'Test correction']));
  assert.equal(corrected.admitted,3);
  await asRole('authenticated',staff.admin,() => scalar("select public.cancel_booking($1,'Development cancellation') value",[booking.id]));
  assert.equal((await find())?.result,'invalid');
  assert.equal(await scalar('select inventory_released value from public.bookings where id=$1',[booking.id]),false);
  await asRole('authenticated',staff.admin,() => scalar("select public.record_refund($1,40000,'PARTIAL1','Partial refund',now()) value",[booking.id]));
  await assert.rejects(asRole('authenticated',staff.admin,() => scalar("select public.record_refund($1,70000,'PARTIAL2','Over refund',now()) value",[booking.id])),/REFUND_AMOUNT/);
  await asRole('authenticated',staff.admin,() => scalar("select public.record_refund($1,60000,'FINAL1','Remaining refund',now()) value",[booking.id]));
  assert.equal(await scalar('select payment_status value from public.bookings where id=$1',[booking.id]),'refunded');
});

test('entry staff see a price-free guest list and record separate admissions and exits', async () => {
  const event = await fixture(8);
  const booking = await desk(event, 'cash');
  await staffHold(event);
  const serial = 'T-' + booking.reference;
  const asGate = <T>(fn: () => Promise<T>) => asRole('authenticated', staff.gate, fn);
  const list = (q = '') => asGate(() => scalar<{ total: number; rows: unknown[] }>(
    'select public.entry_guest_list($1,$2,0) value', [event.id, q],
  ));
  assert.deepEqual((await list('development guest')).rows, [
    { name: 'Development guest', serial, event: 'Development test event ' + sequence, permitted: 2, admitted: 0, departed: 0 },
  ]);
  assert.equal((await list(booking.reference)).total, 1);
  assert.equal((await list('9000000000')).total, 1);
  assert.equal((await list('no guest matches')).total, 0);
  await assert.rejects(asRole('authenticated', staff.desk, () => scalar('select public.entry_guest_list(null,null,0) value')), /FORBIDDEN/);
  await assert.rejects(asRole('anon', null, () => scalar('select public.entry_guest_list(null,null,0) value')), /permission denied/);
  assert.equal(await asGate(() => scalar('select count(*)::int value from public.bookings')), 0);
  assert.equal(await asGate(() => scalar('select count(*)::int value from public.payments')), 0);

  const entry = await asGate(() => scalar<Entry>('select public.entry_lookup($1) value', [serial]));
  const depart = (count: number, key = randomUUID()) => asGate(() => scalar<Entry>(
    'select public.depart_guests($1,$2,$3) value', [entry.id, count, key],
  ));
  const admit = () => asGate(() => scalar<Entry>(
    'select public.admit_guests($1,1,$2,null) value', [entry.id, randomUUID()],
  ));
  const request = randomUUID();
  await assert.rejects(depart(1, request), /EXIT_LIMIT/);
  assert.equal((await admit()).inside, 1);
  const firstExit = await depart(1, request);
  assert.deepEqual([firstExit.admitted, firstExit.inside, firstExit.departed, firstExit.remaining], [1, 0, 1, 1]);
  assert.equal((await depart(1, request)).departed, 1);
  await assert.rejects(depart(2, request), /INVALID_REQUEST/);

  const secondAdmission = await admit();
  assert.deepEqual([secondAdmission.admitted, secondAdmission.inside, secondAdmission.remaining], [2, 1, 0]);
  await assert.rejects(depart(2), /EXIT_LIMIT/);
  const lastExit = await depart(1);
  assert.deepEqual([lastExit.admitted, lastExit.inside, lastExit.departed, lastExit.remaining], [2, 0, 2, 0]);
  assert.equal(lastExit.history.filter((row) => row.direction === 'exit').length, 2);
  assert.deepEqual((await list()).rows, [
    { name: 'Development guest', serial, event: 'Development test event ' + sequence, permitted: 2, admitted: 2, departed: 2 },
  ]);
  await assert.rejects(admit(), /ENTRY_LIMIT/);
  await assert.rejects(asRole('authenticated', staff.admin, () => scalar(
    'select public.admit_guests($1,-1,$2,$3) value', [entry.id, randomUUID(), 'Test attendance correction'],
  )), /tickets_departed_within_admitted/);
});

test('event managers and booking agents book, verify and share tickets while admins manage saved bookings', async () => {
  const event = await fixture(12);
  const book = (actor: string) => asRole('authenticated', actor, () => scalar<Desk>(
    'select public.staff_reserve_booking($1,$2,$3) value', [event.id, JSON.stringify(order(event, {
      hold_until: new Date(Date.now() + 1800000).toISOString(), terms_accepted: false,
    })), randomUUID()],
  ));
  const managerHold = await book(staff.manager);
  const agentHold = await book(staff.desk);
  const adminHold = await book(staff.fullAdmin);
  const contact = JSON.stringify({ name: 'Updated guest', mobile: '9000000099', email: 'guest@example.test', requirements: 'Window seating' });
  for (const [actor, hold, utr] of [[staff.manager, agentHold, 'ROLEPAYMENT01'], [staff.desk, managerHold, 'ROLEPAYMENT02']] as const) {
    const asOperator = <T>(fn: () => Promise<T>) => asRole('authenticated', actor, fn);
    const register = await asOperator(() => scalar<{ total: number }>(
      'select public.booking_register($1,0) value', [JSON.stringify({ event: event.id })],
    ));
    assert.equal(register.total, 3);
    await assert.rejects(asOperator(() => scalar('select public.update_booking_contact($1,$2) value', [adminHold.id, contact])), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.cancel_booking($1,'Restricted cancellation') value", [adminHold.id])), /FORBIDDEN/);
    await assert.rejects(asOperator(() => scalar("select public.confirm_staff_reservation($1,'cash',100000,null,true,true) value", [adminHold.id])), /FORBIDDEN/);
    const token = await asOperator(() => scalar<string>('select public.staff_reservation_link($1) value', [hold.id]));
    assert.match(token, /^[a-f0-9]{64}$/);
    const invite = { reference: hold.reference, token };
    await acceptInvite(invite, (await lookup(invite))!.terms_version!);
    const submission = await submit(invite, utr);
    const approval = await asOperator(() => scalar<{ ticket_id: string }>(
      "select public.review_payment($1,'verified',100000,true,false,null) value", [submission.submission_id],
    ));
    assert.ok(approval.ticket_id);
    assert.equal(await asOperator(() => scalar('select count(*)::int value from public.tickets where id=$1', [approval.ticket_id])), 1);
    assert.match(await asOperator(() => scalar<string>('select public.staff_ticket_link($1) value', [hold.id])), /^[a-f0-9]{64}$/);
  }

  await asRole('authenticated', staff.fullAdmin, () => scalar('select public.update_booking_contact($1,$2) value', [adminHold.id, contact]));
  const updated = await scalar<{ name: string; mobile: string; total: number; status: string; guests: number }>(
    "select jsonb_build_object('name',name,'mobile',mobile,'total',total_paise,'status',status,'guests',guests) value from public.bookings where id=$1", [adminHold.id],
  );
  assert.deepEqual(updated, { name: 'Updated guest', mobile: '9000000099', total: 100000, status: 'payment_pending', guests: 2 });
  assert.equal(await scalar("select count(*)::int value from public.activity_logs where action='booking.contact_updated' and target_id=$1", [adminHold.id]), 1);
  assert.equal(await asRole('authenticated', staff.desk, () => scalar(
    "select public.confirm_staff_reservation($1,'cash',100000,null,true,false) value", [adminHold.id],
  )), adminHold.id);
});

test('administrators can remove and restore guest list entries while payments and tickets stay with the booking', async () => {
  const event = await fixture(6);
  const booking = await desk(event, 'cash');
  const visibility = (remove: boolean, actor = staff.admin) => asRole('authenticated', actor, () =>
    scalar('select public.set_guest_list_visibility($1,$2) value', [booking.id, remove]));
  const register = (removed: boolean, actor = staff.admin) => asRole('authenticated', actor, () =>
    scalar<{ total: number; rows: { id: string }[] }>('select public.booking_register($1,0) value', [JSON.stringify({ event: event.id, removed })]));

  await assert.rejects(visibility(true, staff.desk), /FORBIDDEN/);
  assert.equal((await register(false)).rows[0].id, booking.id);
  await visibility(true);
  await visibility(true);
  assert.equal((await register(false)).total, 0);
  assert.equal((await register(true)).rows[0].id, booking.id);
  await assert.rejects(register(true, staff.manager), /FORBIDDEN/);
  assert.equal(await scalar('select amount_paise::int value from public.payments where booking_id=$1', [booking.id]), 100000);
  assert.equal(await scalar('select voided_at value from public.tickets where booking_id=$1', [booking.id]), null);
  assert.equal(await scalar("select count(*)::int value from public.activity_logs where action='booking.removed_from_guest_list' and target_id=$1", [booking.id]), 1);
  await visibility(false);
  assert.equal((await register(true)).total, 0);
  assert.equal((await register(false)).rows[0].id, booking.id);
});

test('unused events can be deleted, and archived events preserve issued tickets while blocking new bookings', async () => {
  const unused = await fixture(6);
  const booked = await fixture(6);
  const asAdmin = <T>(fn: () => Promise<T>) => asRole('authenticated', staff.admin, fn);
  const remove = (id: string) => scalar('select public.delete_event($1) value', [id]);
  const archive = (flag: boolean) => asAdmin(() => scalar('select public.set_event_archived($1,$2) value', [booked.id, flag]));
  const booking = await desk(booked, 'cash');
  const shareToken = await asAdmin(() => scalar<string>('select public.staff_ticket_link($1) value', [booking.id]));
  await assert.rejects(asRole('authenticated', staff.manager, () => remove(unused.id)), /FORBIDDEN/);
  await asAdmin(() => remove(unused.id));
  assert.equal(await scalar('select public.published_event($1) value', [unused.slug]), null);
  assert.equal(await scalar('select count(*)::int value from public.ticket_categories where event_id=$1', [unused.id]), 0);
  assert.equal(await scalar("select count(*)::int value from public.activity_logs where target_id=$1 and action='event.deleted'", [unused.id]), 1);
  await assert.rejects(asAdmin(() => remove(booked.id)), /EVENT_HAS_BOOKINGS/);
  await archive(true);
  assert.equal(await scalar('select public.published_event($1) value', [booked.slug]), null);
  const catalog = await scalar<{ events: { id: string }[] }>('select public.catalog() value');
  assert.ok(!catalog.events.some((event) => event.id === booked.id));
  await assert.rejects(desk(booked, 'cash'), /EVENT_ARCHIVED/);
  await assert.rejects(reserve(booked), /EVENT_ARCHIVED/);
  assert.equal(await scalar("select (public.share_ticket($1)->>'valid')::boolean value", [shareToken]), true);
  await archive(false);
  assert.ok(await scalar('select public.published_event($1) value', [booked.slug]));
  assert.ok(await desk(booked, 'cash'));
});

test('category stock, live dashboard, activity history and real report rows', async () => {
  const event = await fixture(6,2,1);
  const booked = await desk(event,'cash');
  await assert.rejects(reserve(event), /CAPACITY_UNAVAILABLE/);
  const stats = await asRole('authenticated',staff.admin,() => scalar<{ capacity: number; available: number; revenue: number }>(
    'select public.dashboard_stats($1) value',[JSON.stringify({event:event.id})],
  ));
  assert.equal(stats.capacity,6);
  assert.equal(stats.available,4);
  assert.equal(stats.revenue,100000);
  const bookings = await asRole('authenticated',staff.admin,() => scalar<{ total: number }>('select public.booking_register($1,0) value', [
    JSON.stringify({q:'T-'+booked.reference,category:event.category}),
  ]));
  assert.equal(bookings.total,1);
  const report = await asRole('authenticated',staff.admin,() => scalar<ReportRow>(
    "select public.report_rows('cash',$1,0,25) value",[JSON.stringify({event:event.id})],
  ));
  assert.equal(report.amount_inr,1000);
  assert.ok(csv(reports.cash[2],[report]).includes(booked.reference));
  assert.match(strFromU8(unzipSync(excel(reports.cash[2],[report]))['xl/worksheets/sheet1.xml']), /1000/);
  assert.ok(await scalar<number>("select count(*)::int value from public.activity_logs where event_id=$1 and action='booking.confirmed'",[event.id]));
  await assert.rejects(asRole('authenticated',staff.manager,() => scalar(
    'select public.dashboard_stats($1) value',[JSON.stringify({event:event.id})],
  )), /FORBIDDEN/);
  const administrative = await asRole('authenticated',staff.fullAdmin,() => scalar<{ revenue: number|null }>(
    'select public.dashboard_stats($1) value',[JSON.stringify({event:event.id})],
  ));
  assert.equal(administrative.revenue,100000);
  await asRole('authenticated',staff.admin,() => scalar("select public.cancel_booking($1,'Unadmitted booking cancellation') value",[booked.id]));
  assert.equal(await scalar('select inventory_released value from public.bookings where id=$1',[booked.id]),true);
  await reserve(event);
});

test('database rate limiting counts attempts across calls', async () => {
  const key = randomBytes(32).toString('hex');
  for (const expected of [true,true,false]) {
    assert.equal(await asRole('service_role',null,() => scalar(
      "select public.consume_rate('test-ip',$1,900,2) value",[key],
    )),expected);
  }
});
