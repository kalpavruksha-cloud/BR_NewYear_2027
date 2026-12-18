import Link from 'next/link';
import { saveSettings, saveStaff } from '@/app/actions/admin';
import { requireStaff, roleName } from '@/lib/auth';
import { dateTime, first, label, roles, type Organisation, type PaymentSettings, type Search, type Staff } from '@/lib/domain';
import { StaffForm, PasswordEditor } from '@/components/staff-forms';
import { Area, Field, Select, Status, Toggle } from '@/components/ui';
import { Empty, Heading, errorIf, searchUrl } from './common';

const images = 'image/jpeg,image/png,image/webp';
export async function SettingsAdmin({ payments = false }: { payments?: boolean }) {
  const { db } = await requireStaff('settings_write');
  if (payments) {
    const result = await db.from('payment_settings').select('*').eq('id', true).single();
    errorIf(result.error);
    const p = result.data as PaymentSettings;
    const paymentLinksReady = Boolean(p.qr_path && p.upi_id && p.display_name?.trim());
    return <>
      <Heading title="Payment settings">Set the restaurant’s existing UPI QR and booking hold policies.</Heading>
      <p className={'notice ' + (paymentLinksReady ? 'success' : '')}>{paymentLinksReady
        ? 'Private staff payment links are ready.'
        : 'Save the official QR, UPI ID and account display name to enable private staff payment links.'}</p>
      <StaffForm action={saveSettings.bind(null, 'payment')} submit="Save payment settings" preserve>
        <div className="grid-2">
          <Field title="Official UPI QR" name="qr" type="file" accept={images} hint={p.qr_path ? 'An official QR is stored. Upload a replacement to update it.' : 'No QR uploaded. Use a JPEG, PNG or WEBP file.'} />
          <Field title="UPI ID" name="upi_id" defaultValue={p.upi_id ?? ''} maxLength={120} />
          <Field title="Account display name" name="display_name" defaultValue={p.display_name ?? ''} maxLength={120} />
          <Field title="Initial reservation (minutes)" name="reservation_minutes" type="number" required min={2} max={120} defaultValue={p.reservation_minutes} />
          <Field title="Hold after on-time proof (minutes)" name="review_hold_minutes" type="number" required min={0} max={1440} defaultValue={p.review_hold_minutes} />
          <Field title="Maximum screenshot size (KiB)" name="limit_kib" type="number" required min={64} max={3072} defaultValue={p.screenshot_limit_bytes / 1024} />
        </div>
        <Area title="Payment instructions" name="instructions" defaultValue={p.instructions} maxLength={6000} />
        {p.qr_path && <Toggle name="remove_qr">Remove the current QR for future bookings</Toggle>}
        <Toggle name="deep_link_enabled" on={p.deep_link_enabled}>Show the Open UPI app button</Toggle>
        <Toggle name="online_enabled" on={p.online_enabled}>Enable online reservations for events with open bookings</Toggle>
      </StaffForm>
    </>;
  }
  const result = await db.from('organisation_settings').select('*').eq('id', true).single();
  errorIf(result.error);
  const org = result.data as Organisation;
  return <>
    <Heading title="Event settings">Manage restaurant branding and the contact details shared across events.</Heading>
    <StaffForm action={saveSettings.bind(null, 'organisation')} submit="Save event settings" preserve>
      <div className="grid-2">
        <Field title="Restaurant name" name="name" defaultValue={org.name} required maxLength={120} />
        <Field title="Group name" name="group_name" defaultValue={org.group_name} maxLength={120} />
        <Field title="Official restaurant logo" name="logo" type="file" accept={images} />
        <Field title="Booking assistance phone" name="contact_phone" type="tel" defaultValue={org.contact_phone ?? ''} maxLength={35} />
        <Field title="Alternate phone" name="alternate_phone" type="tel" defaultValue={org.alternate_phone ?? ''} maxLength={35} />
        <Field title="Google Maps link" name="maps_url" type="url" defaultValue={org.maps_url ?? ''} />
        <Field title="Primary brand colour" name="primary_color" type="color" defaultValue={org.primary_color} />
        <Field title="Accent brand colour" name="accent_color" type="color" defaultValue={org.accent_color} />
        {['Instagram','Facebook','YouTube'].map((name) => <Field key={name} title={name + ' URL'} name={name} type="url" defaultValue={org.social_links[name] ?? ''} />)}
      </div>
      {org.logo_path && <Toggle name="remove_logo">Remove current logo</Toggle>}
      <Area title="Restaurant address" name="address" defaultValue={org.address} maxLength={600} />
      <Area title="Footer information" name="footer_text" defaultValue={org.footer_text} maxLength={3000} />
    </StaffForm>
  </>;
}

export async function StaffAdmin() {
  const { db, profile } = await requireStaff('staff_manage');
  const result = await db.from('staff_profiles').select('*').order('display_name');
  errorIf(result.error);
  const rows = (result.data ?? []) as Staff[];
  const roleOptions = roles.map((role) => [role, roleName[role]] as const);
  return <>
    <Heading title="Staff management">Create individual accounts and assign permissions by role.</Heading>
    <details className="card"><summary className="font-bold">Create staff account</summary><StaffForm action={saveStaff.bind(null, null)} className="stack mt-4" submit="Create staff account">
      <div className="grid-2"><Field title="Staff name" name="name" required maxLength={120} /><Field title="Work email" name="email" type="email" required maxLength={254} />
        <Field title="Unique initial password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        <Select title="Role" name="role" value="booking_staff" options={roleOptions} /></div>
      <Toggle name="active" on>Allow staff access</Toggle>
    </StaffForm></details>
    {rows.map((staff) => <details className="card" key={staff.user_id}><summary className="font-bold">
      {staff.display_name} · {roleName[staff.role]} {staff.user_id === profile.user_id && '(you)'}</summary>
      <StaffForm action={saveStaff.bind(null, staff.user_id)} className="stack mt-4" submit="Save staff access">
        <div className="grid-2"><Field title="Staff name" name="name" defaultValue={staff.display_name} required maxLength={120} />
          <Select title="Role" name="role" value={staff.role} options={roleOptions} /></div>
        <div className="inline"><Status value={staff.active ? 'active' : 'inactive'} /><Toggle name="active" on={staff.active}>Allow staff access</Toggle></div>
      </StaffForm>
    </details>)}
  </>;
}

export async function AccountAdmin() {
  await requireStaff();
  return <><Heading title="My account">Update the password for your staff account.</Heading><PasswordEditor /></>;
}

export async function CustomersAdmin({ search }: { search: Search }) {
  const { db } = await requireStaff('reports_private');
  const input = first(search.q).trim().slice(0, 100);
  const q = input.replace(/[,()"*%_\\]/g, '');
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  let query = db.from('customers').select('id,name,mobile,email,whatsapp,created_at', { count: 'exact' }).order('name').order('id').range((page - 1) * 25, page * 25 - 1);
  if (q) query = query.or('name.ilike.%' + q + '%,mobile.ilike.%' + q + '%');
  const result = await query;
  errorIf(result.error);
  const rows = result.data ?? [];
  return <>
    <Heading title="Customer records">Find booking contact records by name or mobile.</Heading>
    <form className="card filters" method="get"><Field name="q" title="Name or mobile" type="search" defaultValue={input} maxLength={100} />
      <button className="button secondary">Search</button></form>
    {rows.length ? <div className="card table-scroll"><table><thead><tr><th>Name</th><th>Mobile</th><th>WhatsApp</th><th>Email</th><th>First seen</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td><Link href={'/admin/bookings?' + new URLSearchParams({ q: row.mobile })} className="text-link">{row.name}</Link></td>
        <td>{row.mobile}</td><td>{row.whatsapp || '—'}</td><td>{row.email || '—'}</td><td>{dateTime(row.created_at)}</td></tr>)}</tbody></table></div> :
      <Empty>No customer records match this search.</Empty>}
    <div className="inline">
      {page > 1 && <Link className="button secondary" href={searchUrl('/admin/customers', search, { page: String(page - 1) })}>Previous</Link>}
      {page * 25 < (result.count ?? 0) && <Link className="button secondary" href={searchUrl('/admin/customers', search, { page: String(page + 1) })}>Next</Link>}
    </div>
  </>;
}

export async function ActivityAdmin({ search }: { search: Search }) {
  const { db } = await requireStaff('audit_read');
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  const result = await db.from('activity_logs').select('id,action,created_at,target_id,details,actor:staff_profiles(display_name),event:events(name)', { count: 'exact' })
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range((page - 1) * 40, page * 40 - 1);
  errorIf(result.error);
  const rows = (result.data ?? []) as unknown as { id: number; action: string; created_at: string; target_id: string | null;
    details: Record<string, unknown>; actor: { display_name: string } | null; event: { name: string } | null }[];
  return <><Heading title="Activity logs">Audit history for booking, payment, event and entry actions.</Heading>
    {rows.length ? <div className="card table-scroll"><table><thead><tr><th>Time (IST)</th><th>Action</th><th>Staff</th><th>Event</th><th>Record</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td>{dateTime(row.created_at)}</td><td>{label(row.action.replaceAll('.', ' '))}</td>
        <td>{row.actor?.display_name ?? 'Customer workflow'}</td><td>{row.event?.name ?? '—'}</td>
        <td><details><summary>{row.target_id ?? 'Details'}</summary><pre className="whitespace-pre-wrap text-xs">{JSON.stringify(row.details, null, 2)}</pre></details></td></tr>)}</tbody>
    </table></div> : <Empty>There are no audit records yet.</Empty>}
    <div className="inline">{page > 1 && <Link className="button secondary" href={searchUrl('/admin/activity-logs', search, { page: String(page - 1) })}>Previous</Link>}
      {page * 40 < (result.count ?? 0) && <Link className="button secondary" href={searchUrl('/admin/activity-logs', search, { page: String(page + 1) })}>Next</Link>}</div>
  </>;
}
