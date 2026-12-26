import Link from 'next/link';
import { ArrowUpRight, QrCode, Wallet } from 'lucide-react';
import { deleteCustomerRecord, saveSettings, saveStaff, updateStaffSignIn } from '@/app/actions/admin';
import { requireStaff, roleName } from '@/lib/auth';
import { serviceClient } from '@/lib/supabase';
import { dateTime, first, label, roles, type Organisation, type PaymentSettings, type Search, type Staff } from '@/lib/domain';
import { StaffForm, PasswordEditor } from '@/components/staff-forms';
import { RestaurantLogo } from '@/components/restaurant-logo';
import { Area, Field, PasswordField, Select, Status, Submit, Toggle } from '@/components/ui';
import { Empty, Heading, Saved, errorIf, searchUrl } from './common';

const images = 'image/jpeg,image/png,image/webp';
export async function SettingsAdmin({ payments = false }: { payments?: boolean }) {
  const { db } = await requireStaff('settings_write');
  if (payments) {
    const result = await db.from('payment_settings').select('*').eq('id', true).single();
    errorIf(result.error);
    const p = result.data as PaymentSettings;
    const paymentLinksReady = Boolean(p.qr_path || p.upi_id);
    return <>
      <Heading title="Payment settings">Choose where guests pay when staff send a booking link.</Heading>
      <section className="payment-settings-banner on-dark split max-w-4xl" aria-label="Payment link status">
        <div className="stack gap-2">
          <Status value={paymentLinksReady ? 'active' : 'payment_pending'} text={paymentLinksReady ? 'Payment links active' : 'Setup required'} />
          <p className="muted">{paymentLinksReady
            ? 'Staff can send private payment links from New booking.'
            : 'Save the restaurant’s UPI ID or upload its official QR to activate staff payment links.'}</p>
        </div>
        <RestaurantLogo />
      </section>
      <StaffForm action={saveSettings.bind(null, 'payment')} submit="Save payment settings" preserve className="card stack max-w-4xl">
        <h2 className="feature-title inline"><Wallet size={21} /> Restaurant payment details</h2>
        <div className="grid-2">
          <div className="payment-method-panel stack">
            <Field title="UPI ID" name="upi_id" defaultValue={p.upi_id ?? ''} maxLength={120} autoComplete="off"
              placeholder="name@bank" hint={p.qr_path ? 'Changing the UPI ID clears the stored QR unless you upload a replacement.' : 'Enter the restaurant’s UPI ID to accept payments without a QR image.'} />
            <Field title="Payee name (optional)" name="display_name" defaultValue={p.display_name ?? ''} maxLength={120}
              hint="Defaults to the restaurant name. Enter the name guests will see in their UPI app." />
          </div>
          <div className="payment-method-panel stack">
            <Field key={p.qr_path ?? 'new-qr'} title="Official UPI QR" name="qr" type="file" accept={images}
              hint="Upload the restaurant’s reusable QR as a JPEG, PNG or WEBP. If you enter a UPI ID, use the one on the QR." />
            {p.qr_path && <>
              <a href="/api/staff/payment-qr" target="_blank" rel="noreferrer" className="text-link tiny w-fit"><QrCode size={16} /> View saved QR <ArrowUpRight size={14} /></a>
              <Toggle key={p.qr_path} name="remove_qr">Remove the saved QR for new links</Toggle>
            </>}
          </div>
        </div>
        <Area title="Payment instructions" name="instructions" defaultValue={p.instructions} maxLength={6000} />
        <p className="tiny muted">Updates apply to new payment links. Links already sent keep the payment details saved with their booking.</p>
        <details className="staff-optional border-t border-[#dee3da] pt-3">
          <summary>Online checkout and hold settings</summary>
          <div className="stack mt-3">
            <div className="grid-2">
              <Field title="Initial reservation (minutes)" name="reservation_minutes" type="number" required min={2} max={120} defaultValue={p.reservation_minutes} />
              <Field title="Hold after on-time proof (minutes)" name="review_hold_minutes" type="number" required min={0} max={1440} defaultValue={p.review_hold_minutes} />
              <Field title="Maximum screenshot size (KiB)" name="limit_kib" type="number" required min={64} max={3072} defaultValue={p.screenshot_limit_bytes / 1024} />
            </div>
            <Toggle name="deep_link_enabled" on={p.deep_link_enabled}>Show Open UPI app when a QR and UPI ID are both saved</Toggle>
            <Toggle name="online_enabled" on={p.online_enabled}>Enable public checkout for events with open bookings</Toggle>
            <p className="tiny muted">Public checkout requires a QR, UPI ID and payee name.</p>
          </div>
        </details>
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
  const { db, profile, managementSchema } = await requireStaff('staff_manage');
  let rows: (Staff & { email: string | null })[];
  if (managementSchema) {
    const result = await db.rpc('staff_accounts');
    errorIf(result.error);
    rows = result.data ?? [];
  } else {
    const result = await db.from('staff_profiles').select('user_id,display_name,role,active').order('display_name');
    errorIf(result.error);
    const auth = serviceClient().auth.admin;
    rows = await Promise.all(((result.data ?? []) as Staff[]).map(async (staff) => {
      const { data, error } = await auth.getUserById(staff.user_id);
      if (error) console.error('Unable to load staff email', error.code);
      return { ...staff, email: data.user?.email ?? null };
    }));
  }
  const roleOptions = roles.map((role) => [role, roleName[role]] as const);
  return <>
    <Heading title="Staff management">Saved passwords are protected. To replace a forgotten password, open the staff account and select <strong>Reset password</strong>.</Heading>
    <details className="card"><summary className="font-bold">Create staff account</summary><StaffForm action={saveStaff.bind(null, null)} className="stack mt-4" submit="Create staff account">
      <div className="grid-2"><Field title="Staff name" name="name" required maxLength={120} /><Field title="Work email" name="email" type="email" required maxLength={254} />
        <PasswordField title="Unique initial password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        <Select title="Role" name="role" value="booking_staff" options={roleOptions} /></div>
      <Toggle name="active" on>Allow staff access</Toggle>
    </StaffForm></details>
    {rows.map((staff) => <details className="card" key={staff.user_id}><summary className="font-bold wrap-text">
      {staff.display_name} · {roleName[staff.role]} {staff.user_id === profile.user_id && '(you)'}
      {staff.email && <span className="block tiny muted">{staff.email}</span>}</summary>
      <div className="stack mt-4">
        <StaffForm action={saveStaff.bind(null, staff.user_id)} className="form-group stack" submit="Save staff access">
          <div className="grid-2"><Field title="Staff name" name="name" defaultValue={staff.display_name} required maxLength={120} />
            <Select title="Role" name="role" value={staff.role} options={roleOptions} /></div>
          <div className="inline"><Status value={staff.active ? 'active' : 'inactive'} /><Toggle name="active" on={staff.active}>Allow staff access</Toggle></div>
        </StaffForm>
        <StaffForm action={updateStaffSignIn.bind(null, staff.user_id, 'email')} className="form-group stack" submit="Save sign-in email" preserve>
          <Field title="Sign-in email" name="email" type="email" defaultValue={staff.email || ''} autoComplete="off" required maxLength={254} />
        </StaffForm>
        {staff.user_id === profile.user_id ? <Link href="/admin/account" className="text-link w-fit">Change my password</Link>
          : <StaffForm action={updateStaffSignIn.bind(null, staff.user_id, 'password')} className="form-group stack" submit="Reset password">
          <p className="tiny muted">Set a new password for this account. Use at least 12 characters.</p>
          <div className="grid-2">
            <PasswordField title="New password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} />
            <PasswordField title="Confirm new password" name="confirmation" autoComplete="new-password" required minLength={12} maxLength={128} />
          </div>
        </StaffForm>}
      </div>
    </details>)}
  </>;
}

export async function AccountAdmin() {
  await requireStaff();
  return <><Heading title="Change password">Enter your current password and choose a new one.</Heading><PasswordEditor /></>;
}

export async function CustomersAdmin({ search }: { search: Search }) {
  const { db, profile } = await requireStaff('reports_private');
  const canRemove = profile.role === 'super_admin';
  const input = first(search.q).trim().slice(0, 100);
  const q = input.replace(/[,()"*%_\\]/g, '');
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  let query = db.from('customers').select('id,name,mobile,email,whatsapp,created_at').order('name').order('id').range((page - 1) * 25, page * 25);
  if (q) query = query.or('name.ilike.%' + q + '%,mobile.ilike.%' + q + '%');
  const result = await query;
  errorIf(result.error);
  const rows = (result.data ?? []).slice(0, 25);
  const target = canRemove ? rows.find((row) => row.id === first(search.remove)) : undefined;
  return <>
    <Heading title="Customer records">Find booking contact records by name or mobile.</Heading>
    <Saved search={search} />
    <form className="card filters" method="get"><Field name="q" title="Name or mobile" type="search" defaultValue={input} maxLength={100} />
      <button className="button secondary">Search</button></form>
    {target && <section className="card stack" id="customer-removal">
      <h2 className="feature-title">Delete customer record</h2>
      <p className="tiny muted">Delete the contact record for {target.name}. Bookings, tickets and payments keep their original details.</p>
      <StaffForm key={target.id} className="stack" action={deleteCustomerRecord.bind(null, target.id, input)}>
        <Toggle name="confirmed" required>Confirm deletion of this customer record</Toggle>
        <div className="inline">
          <Submit className="button danger">Delete customer record</Submit>
          <Link className="button secondary" href={searchUrl('/admin/customers', search, { remove: '', saved: '' })}>Cancel</Link>
        </div>
      </StaffForm>
    </section>}
    {rows.length ? <div className="card table-scroll"><table><thead><tr><th>Name</th><th>Mobile</th><th>WhatsApp</th><th>Email</th><th>First seen</th>
      {canRemove && <th>Actions</th>}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td><Link href={'/admin/bookings?' + new URLSearchParams({ q: row.mobile })} className="text-link">{row.name}</Link></td>
        <td>{row.mobile}</td><td>{row.whatsapp || '—'}</td><td>{row.email || '—'}</td><td>{dateTime(row.created_at)}</td>
        {canRemove && <td><Link className="text-link" prefetch={false} aria-label={'Delete ' + row.name}
          href={searchUrl('/admin/customers', search, { remove: row.id, saved: '' }) + '#customer-removal'}>Delete</Link></td>}</tr>)}</tbody></table></div> :
      <Empty>No customer records match this search.</Empty>}
    <div className="inline">
      {page > 1 && <Link className="button secondary" href={searchUrl('/admin/customers', search, { page: String(page - 1), remove: '', saved: '' })}>Previous</Link>}
      {(result.data?.length ?? 0) > 25 && <Link className="button secondary" href={searchUrl('/admin/customers', search, { page: String(page + 1), remove: '', saved: '' })}>Next</Link>}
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
