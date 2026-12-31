import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, open, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const bin = process.env.POSTGRES_BIN;
if (!bin) throw new Error('Set POSTGRES_BIN to a PostgreSQL installation’s bin directory.');
const root = await realpath(process.env.POSTGRES_TEST_ROOT || tmpdir());
const directory = await mkdtemp(join(root, 'brindavan-pg-test-'));
const data = join(directory, 'data');
const pwfile = join(directory, 'password');
const password = randomBytes(30).toString('base64url');
const server = createServer();
await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));

const command = (name, ...args) => run(join(bin, name + (process.platform === 'win32' ? '.exe' : '')), args, {
  windowsHide: true, timeout: 45000, env: { ...process.env, PGPASSWORD: password },
});
const psql = (...args) => command('psql', '-X', '-h', '127.0.0.1', '-p', String(port), '-U', 'fixture_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq', ...args);
const sql = async (statement) => (await psql('-c', statement)).stdout.trim();
const fixtureAdmin = '61112345-1234-4abc-8abc-123456789abc';
let processHandle;
let output;
const asAdmin = (body, wait = false) => 'begin; set local role authenticated; set local "request.jwt.claim.sub" to '
  + "'" + fixtureAdmin + "'; " + body + (wait ? '; select pg_sleep(0.7)' : '') + '; commit;';

function justOne(results, error) {
  const failures = results.filter((result) => result.status === 'rejected');
  assert.equal(failures.length, 1, results.map((result) => result.status === 'rejected' ? result.reason.stderr : result.value).join('\n'));
  assert.match(failures[0].reason.stderr, error);
}

try {
  await writeFile(pwfile, password + '\n', { mode: 0o600 });
  await command('initdb', '-D', data, '-U', 'fixture_owner', '--auth=scram-sha-256', '--pwfile=' + pwfile, '--no-locale', '--encoding=UTF8', '--no-sync');
  output = await open(join(directory, 'postgres.log'), 'w+');
  processHandle = spawn(join(bin, process.platform === 'win32' ? 'postgres.exe' : 'postgres'),
    ['-D',data,'-h','127.0.0.1','-p',String(port)], { windowsHide: true, stdio: ['ignore',output.fd,output.fd] });
  let ready = false;
  for (let attempt = 0; attempt < 35 && !ready; attempt += 1) {
    if (processHandle.exitCode !== null) throw new Error('PostgreSQL failed to start.\n' + await output.readFile('utf8'));
    ready = await sql('select 1').then((answer) => answer === '1', () => false);
    if (!ready) await setTimeout(300);
  }
  if (!ready) throw new Error('PostgreSQL did not become ready.\n' + await output.readFile('utf8'));
  await sql("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;"
    + "create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;"
    + "create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(bucket_id text,name text);");
  for (const migration of (await readdir('supabase/migrations')).sort()) await psql('-f', join('supabase/migrations', migration));
  await sql("insert into auth.users values('" + fixtureAdmin + "'); insert into public.staff_profiles values('" + fixtureAdmin + "','super_admin','QA fixture');"
    + "update public.payment_settings set online_enabled=true, qr_path='qa.png', upi_id='fixture@example', display_name='QA fixture';"
    + "insert into public.events(slug,name,reference_prefix,description,terms,capacity,status,venue,starts_at,ends_at,entry_opens_at,booking_opens_at,booking_closes_at)"
    + " select slug,'QA fixture','BR-QA','QA','QA terms',capacity,'booking_open','QA venue',now()+interval '1 hour',now()+interval '2 hours',now()-interval '1 hour',now()-interval '1 hour',now()+interval '1 hour'"
    + " from (values ('last-online',1),('last-assisted',1),('last-entry',1),('upi-one',1),('upi-two',1)) fixtures(slug,capacity);"
    + "insert into public.ticket_categories(event_id,name,price_paise,guests_per_ticket,inventory_limit)"
    + " select id,'QA ticket',10000,1,1 from public.events where status='booking_open';");
  const eventData = async (slug) => {
    const [id, category, terms] = (await sql("select e.id,c.id,app_private.token_hash(e.terms) from public.events e join public.ticket_categories c on c.event_id=e.id where e.slug='" + slug + "'")).split('|');
    return { id, category, terms, slug };
  };
  const payload = (event, index, extra = {}) => "'" + JSON.stringify({
    name: 'QA guest ' + index, mobile: '900000000' + index, items: [{ category_id: event.category, quantity: 1 }],
    terms_accepted: true, terms_version: event.terms, expected_paise: 10000, received_paise: 10000, mode: 'cash', independently_verified: true, ...extra,
  }) + "'::jsonb";
  const reserve = (event, index, token, wait = false) => sql("begin; select public.reserve_booking('" + event.slug + "'," + payload(event,index) + ",'" + token + "');"
    + (wait ? 'select pg_sleep(0.7); ' : '') + 'commit;');
  const online = await eventData('last-online');
  justOne(await Promise.allSettled([1,2].map((i) => reserve(online,i,String(i).repeat(64),true))), /CAPACITY_UNAVAILABLE/);
  assert.equal(await sql("select count(*) from public.bookings where event_id='" + online.id + "'"),'1');
  console.log('Passed concurrent reservation of the last pass.');

  const mixed = await eventData('last-assisted');
  const staffOrder = payload(mixed, 6, { hold_until: new Date(Date.now() + 900000).toISOString() });
  justOne(await Promise.allSettled([
    sql(asAdmin("select public.staff_reserve_booking('" + mixed.id + "'," + staffOrder + ",gen_random_uuid())", true)),
    reserve(mixed, 7, '7'.repeat(64), true),
  ]), /CAPACITY_UNAVAILABLE/);
  assert.equal(await sql("select count(*) from public.bookings where event_id='" + mixed.id + "'"),'1');
  console.log('Passed concurrent staff hold and public reservation for the last pass.');

  const gate = await eventData('last-entry');
  await sql(asAdmin("select public.counter_booking('" + gate.id + "'," + payload(gate,3) + ",false,gen_random_uuid())"));
  const ticket = await sql("select t.id from public.tickets t join public.bookings b on b.id=t.booking_id where b.event_id='" + gate.id + "'");
  justOne(await Promise.allSettled([1,2].map(() => sql(asAdmin("select public.admit_guests('" + ticket + "',1,gen_random_uuid(),null)",true)))), /ENTRY_LIMIT/);
  assert.equal(await sql("select admitted_guests from public.tickets where id='" + ticket + "'"),'1');
  assert.equal(await sql("select count(*) from public.check_ins where ticket_id='" + ticket + "'"),'1');
  console.log('Passed concurrent entry requests for the last guest.');

  justOne(await Promise.allSettled([1,2].map(() => sql(asAdmin("select public.depart_guests('" + ticket + "',1,gen_random_uuid())",true)))), /EXIT_LIMIT/);
  assert.equal(await sql("select admitted_guests,departed_guests from public.tickets where id='" + ticket + "'"),'1|1');
  assert.equal(await sql("select count(*) from app_private.guest_departures where ticket_id='" + ticket + "'"),'1');
  console.log('Passed concurrent exit requests for the last guest inside.');

  const upi = await Promise.all(['upi-one','upi-two'].map(eventData));
  const submissions = await Promise.all(upi.map(async (event, index) => {
    const token = String(index + 4).repeat(64);
    const { reference } = JSON.parse(await reserve(event,index + 4,token));
    const id = await sql("select id from public.bookings where reference='" + reference + "'");
    const screenshot = id + '/aabb.png';
    await sql("insert into storage.objects values('payment-screenshots','" + screenshot + "')");
    return JSON.parse(await sql("select public.submit_payment('" + reference + "','" + token + "','QATEST123456','" + screenshot + "')")).submission_id;
  }));
  justOne(await Promise.allSettled(submissions.map((id) => sql(asAdmin(
    "select public.review_payment('" + id + "','verified',10000,true,false,null)",true,
  )))), /DUPLICATE_UTR/);
  assert.equal(await sql("select count(*) from public.payments where utr='QATEST123456'"),'1');
  console.log('Passed concurrent approval of the same UPI reference across two events.');
} finally {
  if (processHandle && processHandle.exitCode === null) {
    await command('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop').catch(() => processHandle.kill());
  }
  await output?.close();
  const target = await realpath(directory);
  if (dirname(target) === root && target === directory) await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
