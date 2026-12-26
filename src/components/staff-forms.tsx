'use client';

import { startTransition, useActionState, useState, type ReactNode } from 'react';
import { changePassword, signIn } from '@/app/actions/auth';
import { Area, Field, PasswordField, ResultMessage, Select, Submit, Toggle } from './ui';
import { eventStates, label, localDateTime, type Category, type Event, type MenuGroup, type Result, type Section } from '@/lib/domain';
import { requiredEventFields } from '@/lib/validation';

export type FormAction = (previous: Result, data: FormData) => Promise<Result>;
const images = 'image/jpeg,image/png,image/webp';

export function StaffForm({ action, children, submit, preserve = false, className = 'card stack' }: {
  action: FormAction; children: ReactNode; submit?: string; preserve?: boolean; className?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  return <form action={dispatch} className={className} onSubmit={preserve ? (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  } : undefined}>
    {children}<ResultMessage value={state} />{submit && <div>{preserve
      ? <button disabled={pending} className="button" type="submit">{pending ? 'Saving…' : submit}</button>
      : <Submit>{submit}</Submit>}</div>}
  </form>;
}

export function LoginForm({ configured }: { configured: boolean }) {
  return <StaffForm action={signIn} className="stack">
    {!configured && <p className="notice">Staff sign-in is unavailable until the booking database is configured.</p>}
    <Field title="Staff email" name="email" type="email" autoComplete="username" required disabled={!configured} />
    <PasswordField title="Password" name="password" autoComplete="current-password" required maxLength={128} disabled={!configured} />
    {configured ? <Submit>Sign in</Submit> : <button className="button" type="submit" disabled>Sign in</button>}
  </StaffForm>;
}

export function PasswordEditor() {
  return <StaffForm action={changePassword} submit="Update password">
    <PasswordField title="Current password" name="current_password" required maxLength={128} autoComplete="current-password" />
    <PasswordField title="New password" name="password" required minLength={12} maxLength={128} autoComplete="new-password" />
    <PasswordField title="Confirm new password" name="confirmation" required minLength={12} maxLength={128} autoComplete="new-password" />
  </StaffForm>;
}

type Row<T> = T & { key: string };
type EditorMenu = Row<Omit<MenuGroup, 'items'> & { items: Row<MenuGroup['items'][number]>[] }>;
const sectionLabels = {
  highlight: 'Highlights', entertainment: 'Entertainment', schedule: 'Schedule', faq: 'FAQs',
};
const displayParts = Object.keys(sectionLabels) as Section['kind'][];
const uuid = () => globalThis.crypto.randomUUID();

export function EventEditor({ event: e, sections, menu, action }: { event?: Event; sections: Section[]; menu: MenuGroup[]; action: FormAction }) {
  const [status, setStatus] = useState<Event['status']>(e?.status ?? 'draft');
  const [parts, setParts] = useState<Row<Section>[]>(() => sections.map((section, i) => ({ ...section, key: 'section-' + i })));
  const [groups, setGroups] = useState<EditorMenu[]>(() => menu.map((group, i) => ({
    ...group, key: 'group-' + i, items: group.items.map((item, j) => ({ ...item, key: 'item-' + j })),
  })));

  const required = new Set(requiredEventFields(status).map(([field]) => field));
  const updatePart = (key: string, changes: Partial<Section>) => setParts(parts.map((row) => row.key === key ? { ...row, ...changes } : row));
  const updateGroup = (key: string, changes: Partial<EditorMenu>) => setGroups(groups.map((row) => row.key === key ? { ...row, ...changes } : row));
  return <StaffForm action={action} submit="Save event" preserve>
    <fieldset className="form-group stack"><legend>Event details</legend>
      <div className="grid-2">
        <Field title="Event name" name="name" defaultValue={e?.name} maxLength={160} required />
        <Field title="URL slug (optional)" name="slug" defaultValue={e?.slug} maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*"
          placeholder="new-year-dinner-2027" hint={e ? 'Leave blank to keep your current event link.' : 'Leave blank to create the event link from its name.'} />
        <Field title="Booking reference prefix" name="reference_prefix" defaultValue={e?.reference_prefix} placeholder="BR-EVENT" maxLength={19} required />
        <Select title="Event status" name="status" value={status} options={eventStates.map((state) => [state, label(state)])}
          onChange={(event) => setStatus(event.currentTarget.value as Event['status'])} />
        <Field title="Guest capacity" name="capacity" type="number" min={1} max={100000} defaultValue={e?.capacity ?? ''} required={required.has('capacity')} />
        <Field title="Booking assistance phone" name="contact_phone" type="tel" defaultValue={e?.contact_phone ?? ''} maxLength={35} />
      </div>
      <Area title="Event description" name="description" defaultValue={e?.description} required={required.has('description')} />
    </fieldset>
    <fieldset className="form-group stack"><legend>Date and venue (IST)</legend>
      <div className="grid-2">
        {([
          ['Entry opens', 'entry_opens_at'], ['Event starts', 'starts_at'], ['Event closes', 'ends_at'],
          ['Bookings open', 'booking_opens_at'], ['Bookings close', 'booking_closes_at'],
        ] as const).map(([title, name]) => <Field key={name} title={title} name={name} type="datetime-local" defaultValue={localDateTime(e?.[name])} required={required.has(name)} />)}
        <Field title="Venue name" name="venue" defaultValue={e?.venue ?? ''} maxLength={200} required={required.has('venue')} />
        <Field title="Venue address" name="address" defaultValue={e?.address ?? ''} maxLength={600} />
        <Field title="Google Maps link" name="maps_url" type="url" defaultValue={e?.maps_url ?? ''} />
      </div>
    </fieldset>
    <fieldset className="form-group stack"><legend>Artwork</legend>
      <p className="tiny muted">Upload approved JPEG, PNG or WEBP artwork. Each file can be up to 3 MiB with a 4 MiB total form limit.</p>
      <div className="grid-3"><Field title="Event banner" name="banner" type="file" accept={images} />
        <Field title="Event logo" name="logo" type="file" accept={images} /><Field title="Add gallery image" name="gallery" type="file" accept={images} /></div>
      {e?.banner_path && <Toggle name="remove_banner">Remove current banner</Toggle>}
      {e?.logo_path && <Toggle name="remove_logo">Remove current logo</Toggle>}
      {e?.gallery_paths.map((path, i) => <label className="check" key={path}><input type="checkbox" name="remove_gallery" value={path} /><span>Remove gallery image {i + 1}</span></label>)}
    </fieldset>
    {displayParts.map((kind) => <fieldset key={kind} className="form-group stack"><legend>{sectionLabels[kind]}</legend>
      {parts.filter((row) => row.kind === kind).map((row, i) => <div key={row.key} className="form-group stack">
        <div className="grid-2"><Field title={kind === 'faq' ? 'Question' : 'Title'} value={row.title} required maxLength={200}
          onChange={(event) => updatePart(row.key, { title: event.target.value })} />
          {kind === 'schedule' && <Field title="Time or label (IST)" value={row.label ?? ''} maxLength={120}
            onChange={(event) => updatePart(row.key, { label: event.target.value })} />}</div>
        <label className="field"><span>{kind === 'faq' ? 'Answer' : 'Description'}</span><textarea className="control" maxLength={4000} value={row.description ?? ''}
          onChange={(event) => updatePart(row.key, { description: event.target.value })} /></label>
        <button className="button secondary w-fit" type="button" onClick={() => setParts(parts.filter((item) => item.key !== row.key))}>Remove item {i + 1}</button>
      </div>)}
      <button className="button secondary w-fit" type="button" onClick={() => setParts([...parts, { key: uuid(), kind, title: '', description: null, label: null, display_order: parts.length }])}>Add {kind === 'faq' ? 'question' : 'item'}</button>
    </fieldset>)}
    <fieldset className="form-group stack"><legend>Food and beverage menu</legend>
      {groups.map((group) => <fieldset key={group.key} className="form-group stack"><legend>Menu group</legend>
        <div className="grid-2"><Field title="Group name" value={group.name} required maxLength={160} onChange={(event) => updateGroup(group.key, { name: event.target.value })} />
          <Field title="Group description" value={group.description ?? ''} maxLength={4000} onChange={(event) => updateGroup(group.key, { description: event.target.value })} /></div>
        {group.items.map((item, i) => <div className="grid-3 items-end" key={item.key}>
          <Field title="Dish or drink name" value={item.name} required maxLength={160} onChange={(event) => updateGroup(group.key, {
            items: group.items.map((entry) => entry.key === item.key ? { ...entry, name: event.target.value } : entry),
          })} />
          <Field title="Description" value={item.description ?? ''} maxLength={4000} onChange={(event) => updateGroup(group.key, {
            items: group.items.map((entry) => entry.key === item.key ? { ...entry, description: event.target.value } : entry),
          })} />
          <button type="button" className="button secondary w-fit" onClick={() => updateGroup(group.key, { items: group.items.filter((entry) => entry.key !== item.key) })}>Remove dish {i + 1}</button>
        </div>)}
        <div className="inline">
          <button className="button secondary" type="button" onClick={() => updateGroup(group.key, { items: [...group.items, { key: uuid(), name: '', description: null, display_order: group.items.length }] })}>Add dish or drink</button>
          <button className="button secondary" type="button" onClick={() => setGroups(groups.filter((row) => row.key !== group.key))}>Remove group</button>
        </div>
      </fieldset>)}
      <button className="button secondary w-fit" type="button" onClick={() => setGroups([...groups, { key: uuid(), name: '', description: null, display_order: groups.length, items: [] }])}>Add menu group</button>
    </fieldset>
    <input type="hidden" name="sections" value={JSON.stringify(parts.map((row, i) => ({ ...row, display_order: i })))} />
    <input type="hidden" name="menu" value={JSON.stringify(groups.map((group, i) => ({ ...group, display_order: i, items: group.items.map((item, j) => ({ ...item, display_order: j })) })))} />
    <fieldset className="form-group stack"><legend>Policies</legend>
      <Area title="Event terms and conditions" name="terms" maxLength={12000} defaultValue={e?.terms} required={required.has('terms')} />
      <div className="grid-2">
        <Area title="Cancellation policy" name="cancellation_policy" maxLength={6000} defaultValue={e?.cancellation_policy} />
        <Area title="Refund policy" name="refund_policy" maxLength={6000} defaultValue={e?.refund_policy} />
        <Area title="Children’s entry policy" name="children_policy" maxLength={4000} defaultValue={e?.children_policy} />
        <Area title="Parking information" name="parking_info" maxLength={4000} defaultValue={e?.parking_info} />
      </div>
      <Toggle name="require_guest_breakdown" on={e?.require_guest_breakdown}>Collect adult and child counts for flexible passes</Toggle>
      <Toggle name="allow_corrections" on={e?.allow_corrections ?? true}>Permit payment resubmission when staff request a correction</Toggle>
      <Toggle name="release_on_cancel" on={e?.release_on_cancel}>Release confirmed inventory on cancellation when no guests were admitted</Toggle>
    </fieldset>
  </StaffForm>;
}

export function CategoryEditor({ category: c, action }: { category?: Category; action: FormAction }) {
  return <StaffForm action={action} submit="Save category" preserve>
    <Field title="Category name" name="name" defaultValue={c?.name} required maxLength={120} />
    <Area title="Description" name="description" defaultValue={c?.description} maxLength={4000} />
    <Area title="Ticket inclusions (one per line)" name="inclusions" defaultValue={c?.inclusions.join('\n')} maxLength={5000} />
    <div className="grid-2">
      <Field title="Regular price (₹)" name="price_paise" type="number" inputMode="decimal" min={0.01} max={1000000} step={0.01}
        required defaultValue={c ? c.price_paise / 100 : ''} />
      <Field title="Offer price (₹, optional)" name="offer_paise" type="number" inputMode="decimal" min={0.01} step={0.01}
        hint="Leave blank to use the regular price." defaultValue={c?.offer_paise ? c.offer_paise / 100 : ''} />
      <Field title="Offer starts (IST)" name="offer_starts_at" type="datetime-local" defaultValue={localDateTime(c?.offer_starts_at)} />
      <Field title="Offer ends (IST)" name="offer_ends_at" type="datetime-local" defaultValue={localDateTime(c?.offer_ends_at)} />
    </div>
    <fieldset className="form-group stack"><legend>Guest allowance</legend>
      <div className="grid-3">
        <Field title="Guests per ticket" name="guests_per_ticket" type="number" required min={1} max={100} defaultValue={c?.guests_per_ticket ?? 1} />
        <Field title="Adult minimum (optional)" name="adults_per_ticket" type="number" min={0} max={100} defaultValue={c?.adults_per_ticket || ''} />
        <Field title="Child minimum (optional)" name="children_per_ticket" type="number" min={0} max={100} defaultValue={c?.children_per_ticket || ''} />
      </div>
      <p className="tiny muted">The adult and child minimums together must fit within Guests per ticket. Leave both blank for a flexible pass.</p>
    </fieldset>
    <div className="grid-2">
      <Field title="Category inventory (optional)" name="inventory_limit" type="number" min={1} max={100000} defaultValue={c?.inventory_limit ?? ''} />
      <Field title="Maximum passes per booking" name="max_per_booking" type="number" required min={1} max={100} defaultValue={c?.max_per_booking ?? 10} />
      <Field title="Display order" name="display_order" type="number" required defaultValue={c?.display_order ?? 0} />
    </div>
    <Field title="Category image" name="image" type="file" accept={images} />
    {c?.image_path && <Toggle name="remove_image">Remove current category image</Toggle>}
    <Toggle name="active" on={c?.active ?? true}>Enable this category for new bookings</Toggle>
  </StaffForm>;
}
