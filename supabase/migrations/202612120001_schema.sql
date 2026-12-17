create schema app_private;
revoke all on schema app_private from public, anon, authenticated;

create type public.staff_role as enum ('super_admin','event_manager','booking_staff','payment_verifier','entry_staff');
create type public.event_status as enum ('draft','published','booking_open','booking_closed','sold_out','completed','cancelled');
create type public.booking_status as enum ('payment_pending','under_verification','confirmed','payment_rejected','expired','cancelled');
create type public.payment_status as enum ('payment_pending','under_verification','verified','rejected','refunded');
create type public.booking_source as enum ('online','counter','complimentary');
create type public.payment_mode as enum ('cash','upi','other','complimentary');

create table public.roles (
  role public.staff_role primary key,
  name text not null
);
insert into public.roles values
  ('super_admin','Super administrator'), ('event_manager','Event manager'),
  ('booking_staff','Booking staff'), ('payment_verifier','Payment verification staff'), ('entry_staff','Entry staff');

create table public.role_permissions (
  role public.staff_role not null references public.roles,
  permission text not null,
  primary key (role, permission)
);
insert into public.role_permissions
select 'super_admin', unnest(array['event_write','bookings_read','desk_book','payments_review','tickets_read',
  'entry_scan','entry_correct','reports_ops','reports_private','settings_write','staff_manage','finance_manage','audit_read']);
insert into public.role_permissions
select 'event_manager'::public.staff_role, unnest(array['event_write','bookings_read','tickets_read','reports_ops'])
union all select 'booking_staff'::public.staff_role, unnest(array['bookings_read','desk_book','tickets_read'])
union all select 'payment_verifier'::public.staff_role, unnest(array['payments_review'])
union all select 'entry_staff'::public.staff_role, unnest(array['entry_scan']);

create table public.staff_profiles (
  user_id uuid primary key references auth.users on delete restrict,
  role public.staff_role not null references public.roles,
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.organisation_settings (
  id boolean primary key default true check (id),
  name text not null default 'Brindavan Resto' check (length(trim(name)) between 1 and 120),
  group_name text not null default 'Kalpavruksha Group',
  logo_path text,
  primary_color text not null default '#103a2d' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null default '#e3bd7a' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  contact_phone text,
  alternate_phone text,
  address text,
  maps_url text,
  social_links jsonb not null default '{}' check (jsonb_typeof(social_links) = 'object'),
  footer_text text
);
insert into public.organisation_settings default values;

create table public.payment_settings (
  id boolean primary key default true check (id),
  qr_path text,
  upi_id text check (upi_id ~ '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$'),
  display_name text,
  instructions text,
  online_enabled boolean not null default false,
  reservation_minutes integer not null default 20 check (reservation_minutes between 2 and 120),
  review_hold_minutes integer not null default 120 check (review_hold_minutes between 0 and 1440),
  screenshot_limit_bytes integer not null default 2097152 check (screenshot_limit_bytes between 65536 and 3145728),
  deep_link_enabled boolean not null default false,
  check (not online_enabled or (qr_path is not null and upi_id is not null and length(trim(display_name)) > 0 and display_name is not null))
);
insert into public.payment_settings default values;

create table public.events (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100),
  name text not null check (length(trim(name)) between 1 and 160),
  reference_prefix text not null check (reference_prefix ~ '^BR-[A-Z0-9]{2,16}$'),
  description text,
  banner_path text,
  logo_path text,
  gallery_paths text[] not null default '{}',
  starts_at timestamptz,
  ends_at timestamptz,
  entry_opens_at timestamptz,
  venue text,
  address text,
  maps_url text,
  contact_phone text,
  capacity integer check (capacity between 1 and 100000),
  booking_opens_at timestamptz,
  booking_closes_at timestamptz,
  terms text,
  cancellation_policy text,
  refund_policy text,
  children_policy text,
  parking_info text,
  require_guest_breakdown boolean not null default false,
  allow_corrections boolean not null default true,
  release_on_cancel boolean not null default false,
  status public.event_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (entry_opens_at <= starts_at),
  check (booking_opens_at < booking_closes_at),
  check (booking_closes_at <= ends_at),
  check (status = 'draft' or (starts_at is not null and ends_at is not null and entry_opens_at is not null
    and capacity is not null and nullif(trim(venue),'') is not null and nullif(trim(description),'') is not null
    and nullif(trim(terms),'') is not null)),
  check (status <> 'booking_open' or (booking_opens_at is not null and booking_closes_at is not null))
);
insert into public.events (slug, name, reference_prefix)
values ('new-year-2027','New Year Celebration 2027','BR-NY27');

create table public.event_sections (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.events on delete cascade,
  kind text not null check (kind in ('highlight','entertainment','schedule','faq')),
  title text not null check (length(trim(title)) between 1 and 200),
  description text,
  label text,
  display_order integer not null default 0
);
create index event_sections_order_idx on public.event_sections (event_id, kind, display_order);

create table public.food_menu_categories (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  description text,
  display_order integer not null default 0
);
create index food_menu_event_idx on public.food_menu_categories (event_id, display_order);
create table public.food_menu_items (
  id bigint generated always as identity primary key,
  category_id uuid not null references public.food_menu_categories on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  description text,
  display_order integer not null default 0
);
create index food_menu_category_idx on public.food_menu_items (category_id, display_order);

create table public.ticket_categories (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete restrict,
  name text not null check (length(trim(name)) between 1 and 120),
  description text,
  inclusions text[] not null default '{}',
  image_path text,
  price_paise integer not null check (price_paise between 1 and 100000000),
  offer_paise integer check (offer_paise > 0 and offer_paise < price_paise),
  offer_starts_at timestamptz,
  offer_ends_at timestamptz,
  guests_per_ticket integer not null check (guests_per_ticket between 1 and 100),
  adults_per_ticket integer not null default 0 check (adults_per_ticket >= 0),
  children_per_ticket integer not null default 0 check (children_per_ticket >= 0),
  inventory_limit integer check (inventory_limit between 1 and 100000),
  max_per_booking integer not null default 10 check (max_per_booking between 1 and 100),
  active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (event_id, id),
  check (adults_per_ticket + children_per_ticket <= guests_per_ticket),
  check (offer_ends_at > offer_starts_at)
);
create index ticket_categories_event_idx on public.ticket_categories (event_id, display_order);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  mobile text not null unique check (mobile ~ '^[6-9][0-9]{9}$'),
  whatsapp text check (whatsapp ~ '^[6-9][0-9]{9}$'),
  email text check (length(email) <= 254),
  created_at timestamptz not null default now()
);
create sequence public.booking_reference_seq;
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete restrict,
  customer_id uuid not null references public.customers on delete restrict,
  reference text not null unique,
  source public.booking_source not null,
  status public.booking_status not null default 'payment_pending',
  payment_status public.payment_status not null default 'payment_pending',
  name text not null check (length(trim(name)) between 2 and 120),
  mobile text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  whatsapp text check (whatsapp ~ '^[6-9][0-9]{9}$'),
  email text check (length(email) <= 254),
  requirements text check (length(requirements) <= 2000),
  guests integer not null check (guests > 0),
  adults integer check (adults >= 0),
  children integer check (children >= 0),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  total_paise bigint not null check (total_paise between 0 and subtotal_paise),
  terms_accepted_at timestamptz,
  terms_snapshot text,
  created_by uuid references public.staff_profiles,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  inventory_released boolean not null default false,
  needs_exception boolean not null default false,
  allow_correction boolean not null default false,
  public_message text,
  created_at timestamptz not null default now(),
  unique (event_id, id),
  check ((adults is null and children is null) or (adults is not null and children is not null and adults + children = guests)),
  check ((source = 'online') = (created_by is null))
);
create index bookings_event_created_idx on public.bookings (event_id, created_at desc, id);
create index bookings_created_idx on public.bookings (created_at desc, id);
create index bookings_customer_idx on public.bookings (customer_id, created_at desc);
create index bookings_mobile_idx on public.bookings (mobile);
create index bookings_payment_idx on public.bookings (payment_status, created_at desc);
create index bookings_inventory_idx on public.bookings (event_id, id) where not inventory_released;

create table public.booking_items (
  booking_id uuid not null,
  event_id uuid not null,
  category_id uuid not null,
  quantity integer not null check (quantity between 1 and 100),
  name text not null,
  description text,
  inclusions text[] not null,
  guests_per_ticket integer not null check (guests_per_ticket > 0),
  adults_per_ticket integer not null,
  children_per_ticket integer not null,
  regular_paise integer not null,
  unit_paise integer not null check (unit_paise between 0 and regular_paise),
  primary key (booking_id, category_id),
  foreign key (event_id, booking_id) references public.bookings (event_id, id) on delete restrict,
  foreign key (event_id, category_id) references public.ticket_categories (event_id, id) on delete restrict
);
create index booking_items_category_idx on public.booking_items (category_id, booking_id);

create table public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings on delete restrict,
  expires_at timestamptz not null,
  released_at timestamptz,
  created_at timestamptz not null default now()
);
create index reservation_expiry_idx on public.inventory_reservations (expires_at) where released_at is null;

create table app_private.booking_access (
  booking_id uuid primary key references public.bookings on delete restrict,
  token_hash text not null unique,
  qr_path text not null,
  upi_id text not null,
  display_name text not null,
  instructions text,
  deep_link_enabled boolean not null
);

create table public.payment_submissions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings on delete restrict,
  utr text not null check (utr ~ '^[A-Z0-9]{6,35}$'),
  screenshot_path text not null unique,
  duplicate_reference boolean not null default false,
  late boolean not null default false,
  submitted_at timestamptz not null default now(),
  decision text not null default 'pending' check (decision in ('pending','verified','rejected','correction','cancelled')),
  decided_by uuid references public.staff_profiles,
  decided_at timestamptz
);
create index payment_submissions_utr_idx on public.payment_submissions (utr);
create unique index payment_submissions_one_pending on public.payment_submissions (booking_id) where decision = 'pending';
create index payment_submissions_booking_idx on public.payment_submissions (booking_id, submitted_at desc);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings on delete restrict,
  submission_id uuid unique references public.payment_submissions on delete restrict,
  mode public.payment_mode not null,
  utr text unique check (utr ~ '^[A-Z0-9]{6,35}$'),
  amount_paise bigint not null check (amount_paise >= 0),
  verified_by uuid not null references public.staff_profiles,
  received_at timestamptz not null default now(),
  verified_at timestamptz not null default now(),
  check ((mode = 'upi') = (utr is not null)),
  check ((mode = 'complimentary' and amount_paise = 0) or (mode <> 'complimentary' and amount_paise > 0))
);
create index payments_received_idx on public.payments (received_at);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings on delete restrict,
  payment_id uuid not null references public.payments on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  external_reference text not null check (length(trim(external_reference)) between 1 and 180),
  reason text not null check (length(trim(reason)) between 3 and 2000),
  recorded_by uuid not null references public.staff_profiles,
  refunded_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (payment_id, external_reference)
);
create index refunds_booking_idx on public.refunds (booking_id, refunded_at);
create index refunds_date_idx on public.refunds (refunded_at);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings on delete restrict,
  serial text not null unique,
  permitted_guests integer not null check (permitted_guests > 0),
  admitted_guests integer not null default 0 check (admitted_guests between 0 and permitted_guests),
  voided_at timestamptz,
  created_at timestamptz not null default now()
);
create table app_private.ticket_access (
  ticket_id uuid primary key references public.tickets on delete restrict,
  share_token text not null unique,
  entry_token text not null unique
);
create table public.check_ins (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.tickets on delete restrict,
  guest_delta integer not null check (guest_delta <> 0),
  staff_id uuid not null references public.staff_profiles,
  reason text,
  request_id uuid not null unique,
  created_at timestamptz not null default now(),
  check (guest_delta > 0 or nullif(trim(reason),'') is not null)
);
create index check_ins_ticket_idx on public.check_ins (ticket_id, created_at desc);
create index check_ins_created_idx on public.check_ins (created_at);

create table public.booking_notes (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings on delete restrict,
  staff_id uuid not null references public.staff_profiles,
  note text not null check (length(trim(note)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index booking_notes_booking_idx on public.booking_notes (booking_id, created_at desc);

create table public.activity_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.staff_profiles,
  event_id uuid references public.events on delete restrict,
  action text not null,
  target_id uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index activity_logs_event_idx on public.activity_logs (event_id, created_at desc, id desc);

create table app_private.rate_limits (
  bucket text not null,
  key_hash text not null,
  slot bigint not null,
  hits integer not null default 1,
  primary key (bucket, key_hash, slot)
);

create function public.has_permission(needed text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.staff_profiles s join public.role_permissions p using (role)
    where s.user_id = auth.uid() and s.active and p.permission = needed)
$$;
create function app_private.require_permission(needed text) returns uuid
language plpgsql stable set search_path = ''
as $$
begin
  if not public.has_permission(needed) then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;
  return auth.uid();
end
$$;
create function app_private.audit(actor uuid, event_id uuid, action text, target uuid, details jsonb default '{}') returns void
language sql set search_path = ''
as $$ insert into public.activity_logs(actor_id,event_id,action,target_id,details) values ($1,$2,$3,$4,$5) $$;
create function app_private.secret() returns text language sql volatile set search_path = ''
as $$ select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;
create function app_private.token_hash(token text) returns text language sql immutable strict set search_path = ''
as $$ select encode(sha256(convert_to(token,'UTF8')),'hex') $$;

do $$
declare table_name text;
begin
  foreach table_name in array array['roles','role_permissions','staff_profiles','organisation_settings','payment_settings',
    'events','event_sections','food_menu_categories','food_menu_items','ticket_categories','customers','bookings','booking_items',
    'inventory_reservations','payment_submissions','payments','refunds','tickets','check_ins','booking_notes','activity_logs']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('grant all on public.%I to service_role', table_name);
  end loop;
end
$$;
revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on function public.has_permission(text) from public, anon;
grant execute on function public.has_permission(text) to authenticated;

create policy staff_identity on public.staff_profiles for select to authenticated
using (user_id = (select auth.uid()) or (select public.has_permission('staff_manage')));
create policy staff_roles on public.roles for select to authenticated using ((select public.has_permission('staff_manage')));
create policy staff_permissions on public.role_permissions for select to authenticated using ((select public.has_permission('staff_manage')));
create policy organisation_settings_staff on public.organisation_settings for select to authenticated using ((select public.has_permission('settings_write')));
create policy payment_settings_staff on public.payment_settings for select to authenticated using ((select public.has_permission('settings_write')));
create policy event_staff on public.events for select to authenticated
using ((select public.has_permission('event_write')) or (select public.has_permission('bookings_read')) or (select public.has_permission('payments_review')));
create policy event_sections_staff on public.event_sections for select to authenticated using ((select public.has_permission('event_write')));
create policy food_menu_cat_staff on public.food_menu_categories for select to authenticated using ((select public.has_permission('event_write')));
create policy food_menu_item_staff on public.food_menu_items for select to authenticated using ((select public.has_permission('event_write')));
create policy category_staff on public.ticket_categories for select to authenticated
using ((select public.has_permission('event_write')) or (select public.has_permission('desk_book')) or (select public.has_permission('reports_ops')));
create policy customers_staff on public.customers for select to authenticated using ((select public.has_permission('reports_private')));
create policy bookings_staff on public.bookings for select to authenticated
using ((select public.has_permission('bookings_read')) or
  ((select public.has_permission('payments_review')) and source = 'online' and payment_status <> 'payment_pending'));
create policy booking_items_staff on public.booking_items for select to authenticated
using (exists (select 1 from public.bookings b where b.id = booking_id));
create policy reservations_staff on public.inventory_reservations for select to authenticated
using (exists (select 1 from public.bookings b where b.id = booking_id));
create policy payment_submissions_staff on public.payment_submissions for select to authenticated
using ((select public.has_permission('payments_review')));
create policy payments_staff on public.payments for select to authenticated
using ((select public.has_permission('finance_manage')) or
  (select public.has_permission('payments_review')) and submission_id is not null);
create policy refunds_staff on public.refunds for select to authenticated using ((select public.has_permission('finance_manage')));
create policy tickets_staff on public.tickets for select to authenticated using ((select public.has_permission('tickets_read')));
create policy check_ins_staff on public.check_ins for select to authenticated
using ((select public.has_permission('tickets_read')) or
  ((select public.has_permission('entry_scan')) and staff_id = (select auth.uid())));
create policy notes_staff on public.booking_notes for select to authenticated
using ((select public.has_permission('payments_review')) or (select public.has_permission('finance_manage')));
create policy activity_staff on public.activity_logs for select to authenticated using ((select public.has_permission('audit_read')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('event-artwork','event-artwork',true,3145728,array['image/jpeg','image/png','image/webp']),
  ('payment-screenshots','payment-screenshots',false,3145728,array['image/jpeg','image/png','image/webp']),
  ('payment-qr','payment-qr',false,3145728,array['image/jpeg','image/png','image/webp']);
