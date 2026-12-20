import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Plus } from 'lucide-react';
import { duplicateEvent, removeEvent, removeTicketCategory, saveCategory, saveEvent } from '@/app/actions/admin';
import { requireStaff } from '@/lib/auth';
import { dateTime, first, isUuid, money, type Category, type EventSummary, type EventView, type Search } from '@/lib/domain';
import { getCatalog } from '@/lib/public-data';
import { EventDetails } from '@/components/event-details';
import { EventPicker } from '@/components/booking-form';
import { CategoryEditor, EventEditor, StaffForm } from '@/components/staff-forms';
import { Field, Status, Submit, Toggle } from '@/components/ui';
import { Empty, Heading, Saved, errorIf } from './common';

export async function EventsAdmin({ search }: { search: Search }) {
  const { db, profile } = await requireStaff('event_write');
  const archived = first(search.archived) === '1';
  const query = db.from('events').select('id,name,slug,status,starts_at,capacity').order('created_at', { ascending: false }).range(0, 999);
  const { data, error } = await (archived ? query.not('archived_at', 'is', null) : query.is('archived_at', null));
  errorIf(error);
  return <>
    <Heading title={archived ? 'Archived events' : 'Events'} action={<Link className="button" href="/admin/events/new"><Plus size={17} /> New event</Link>}>
      {archived ? 'Open an event to review its details or restore it.' : 'Configure event details, booking windows and publication.'}
    </Heading>
    <Saved search={search} />
    <nav className="guest-list-views" aria-label="Event lists">
      <Link href="/admin/events" aria-current={!archived ? 'page' : undefined}>Events</Link>
      <Link href="/admin/events?archived=1" aria-current={archived ? 'page' : undefined}>Archived events</Link>
    </nav>
    {!!data?.length ? <div className="card table-scroll"><table><thead><tr><th>Event</th><th>Status</th><th>Starts (IST)</th><th>Capacity</th><th>Actions</th></tr></thead>
      <tbody>{data.map((e) => <tr key={e.id}><td><Link href={'/admin/events/' + e.id} className="text-link">{e.name}</Link><p className="tiny muted">{e.slug}</p></td>
        <td><Status value={e.status} text={archived ? 'Archived' : undefined} /></td><td>{dateTime(e.starts_at)}</td><td>{e.capacity ?? 'Unset'}</td>
        <td><div className="inline"><Link href={'/admin/events/' + e.id + '/preview'} className="text-link">Preview</Link>
          {profile.role === 'super_admin' && <Link href={'/admin/events/' + e.id + '#event-removal'} className="text-link">
            {archived ? 'Restore' : 'Remove'}
          </Link>}
        </div></td></tr>)}</tbody></table></div>
      : <Empty>{archived ? 'No archived events.' : 'Create an event to get started.'}</Empty>}
  </>;
}

export async function EventEdit({ id, search, preview }: { id: string | null; search: Search; preview?: boolean }) {
  const { db, profile } = await requireStaff('event_write');
  const canRemove = profile.role === 'super_admin';
  let view: EventView | undefined;
  let hasBookings = false;
  if (id) {
    if (!isUuid(id)) notFound();
    const [result, bookings] = await Promise.all([
      db.rpc('staff_event', { event_key: id }),
      canRemove && !preview ? db.from('bookings').select('id', { head: true, count: 'exact' }).eq('event_id', id) : null,
    ]);
    errorIf(result.error);
    errorIf(bookings?.error);
    if (!result.data) notFound();
    view = result.data;
    hasBookings = Boolean(bookings?.count);
  }
  if (preview && view) {
    const { organisation } = await getCatalog();
    return <><Link className="text-link tiny" href={'/admin/events/' + id}>← Edit event</Link><EventDetails view={view} organisation={organisation} preview /></>;
  }
  const archived = Boolean(view?.event.archived_at);
  const change = archived ? 'restore' : hasBookings ? 'archive' : 'delete';
  const actionLabel = archived ? 'Restore event' : hasBookings ? 'Archive event' : 'Delete event';
  return <>
    <Link href={archived ? '/admin/events?archived=1' : '/admin/events'} className="text-link tiny">← {archived ? 'Archived events' : 'All events'}</Link>
    <Heading title={view ? view.event.name : 'New event'} action={id && <div className="inline">
      <Link className="button secondary" href={'/admin/events/' + id + '/preview'}>Preview event</Link>
      <Link className="button secondary" href={'/admin/ticket-categories?event=' + id}>Ticket categories</Link>
      {canRemove && <a href="#event-removal" className="text-link tiny">{actionLabel}</a>}
    </div>}>Choose Draft to save privately while you complete the event details. Published events need a description, schedule, venue, capacity and terms.</Heading>
    {archived && <p className="notice">This event is archived. Restore it to accept new bookings.</p>}
    <Saved search={search} />
    {id && canRemove && <section className="card stack" id="event-removal">
      <h2 className="feature-title">{actionLabel}</h2>
      <p className="tiny muted">{archived ? 'Return this event to the Events list.'
        : hasBookings ? 'Archive this event to hide it from the public site and stop new bookings. Booking history is available from the guest list.'
        : 'Permanently remove this event and its ticket categories.'}</p>
      <StaffForm className="stack" action={removeEvent.bind(null, id, change)}>
        {change === 'delete' && <Toggle name="confirmed" required>Confirm permanent deletion of this event</Toggle>}
        <div><Submit className={'button' + (change === 'restore' ? ' secondary' : ' danger')}>{actionLabel}</Submit></div>
      </StaffForm>
    </section>}
    <EventEditor key={id ?? 'new'} event={view?.event} sections={view?.sections ?? []} menu={view?.menu ?? []} action={saveEvent.bind(null, id)} />
    {id && <details className="card"><summary className="font-bold">Duplicate as a new draft</summary><div className="mt-4">
      <StaffForm className="stack" action={duplicateEvent.bind(null, id)} submit="Duplicate event">
        <p className="tiny muted">Set new dates and offer prices on the resulting draft.</p>
        <div className="grid-3"><Field title="Name for the new event" name="name" required maxLength={160} />
          <Field title="New URL slug (optional)" name="slug" maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*"
            hint="Leave blank to create the event link from its name." /><Field title="Reference prefix" name="reference_prefix" placeholder="BR-EVENT" required maxLength={19} /></div>
      </StaffForm></div></details>}
  </>;
}

export async function CategoriesAdmin({ search }: { search: Search }) {
  const { db, profile, managementSchema } = await requireStaff('event_write');
  const canRemove = profile.role === 'super_admin';
  const eventsResult = await db.from('events').select('id,name').order('created_at', { ascending: false });
  errorIf(eventsResult.error);
  const events = (eventsResult.data ?? []) as Pick<EventSummary,'id' | 'name'>[];
  const wanted = first(search.event);
  const event = events.find((row) => row.id === wanted) ?? events[0];
  const query = event ? db.from('ticket_categories').select('*').eq('event_id', event.id).order('display_order').order('name') : null;
  const categoriesResult = managementSchema && query ? await query.is('archived_at', null) : await query;
  errorIf(categoriesResult?.error);
  const categories = (categoriesResult?.data ?? []) as Category[];
  const category = categories.find((row) => row.id === first(search.category));
  return <>
    <Heading title="Ticket categories">Manage pass types, pricing, guest entitlements and order of display.</Heading>
    <EventPicker events={events} current={event?.id} /><Saved search={search} />
    {event ? <>
      {!!categories.length && <div className="card table-scroll"><table><thead><tr><th>Category</th><th>Regular price</th><th>Guests / pass</th><th>Category limit</th><th>Status</th>
        {canRemove && <th>Actions</th>}</tr></thead>
        <tbody>{categories.map((item) => <tr key={item.id}><td><Link className="text-link" href={'/admin/ticket-categories?event=' + event.id + '&category=' + item.id}>{item.name}</Link></td>
          <td>{money(item.price_paise)}</td><td>{item.guests_per_ticket}</td><td>{item.inventory_limit ?? 'Event capacity'}</td>
          <td><Status value={item.active ? 'active' : 'inactive'} /></td>
          {canRemove && <td><Link className="text-link" prefetch={false} aria-label={'Delete ' + item.name}
            href={'/admin/ticket-categories?event=' + event.id + '&category=' + item.id + '#category-removal'}>Delete</Link></td>}</tr>)}</tbody></table></div>}
      <div className="split"><h2 className="feature-title">{category ? 'Edit ' + category.name : 'New category'}</h2>
        {category && <Link href={'/admin/ticket-categories?event=' + event.id} className="button secondary">Add category</Link>}</div>
      {category && canRemove && <section className="card stack" id="category-removal">
        <h3 className="feature-title">Delete category</h3>
        <p className="tiny muted">Remove {category.name} from the categories list and stop new sales for it. {managementSchema
          ? 'Categories used in bookings are archived to preserve ticket and payment history.'
          : 'For a category with bookings, turn off new bookings in its settings.'}</p>
        <StaffForm key={category.id} className="stack" action={removeTicketCategory.bind(null, event.id, category.id)}>
          <Toggle name="confirmed" required>Confirm removal of this category</Toggle>
          <div><Submit className="button danger">Delete category</Submit></div>
        </StaffForm>
      </section>}
      <CategoryEditor key={category?.id ?? event.id} category={category} action={saveCategory.bind(null, event.id, category?.id ?? null)} />
    </> : <Empty>Create an event before adding ticket categories.</Empty>}
  </>;
}
