import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Plus } from 'lucide-react';
import { duplicateEvent, saveCategory, saveEvent } from '@/app/actions/admin';
import { requireStaff } from '@/lib/auth';
import { dateTime, first, isUuid, money, type Category, type EventSummary, type EventView, type Search } from '@/lib/domain';
import { getCatalog } from '@/lib/public-data';
import { EventDetails } from '@/components/event-details';
import { EventPicker } from '@/components/booking-form';
import { CategoryEditor, EventEditor, StaffForm } from '@/components/staff-forms';
import { Field, Status } from '@/components/ui';
import { Empty, Heading, Saved, errorIf } from './common';

export async function EventsAdmin() {
  const { db } = await requireStaff('event_write');
  const { data, error } = await db.from('events').select('id,name,slug,status,starts_at,capacity').order('created_at', { ascending: false }).range(0, 999);
  errorIf(error);
  return <>
    <Heading title="Events" action={<Link className="button" href="/admin/events/new"><Plus size={17} /> New event</Link>}>
      Configure event details, booking windows and publication.
    </Heading>
    {!!data?.length ? <div className="card table-scroll"><table><thead><tr><th>Event</th><th>Status</th><th>Starts (IST)</th><th>Capacity</th><th>Actions</th></tr></thead>
      <tbody>{data.map((e) => <tr key={e.id}><td><Link href={'/admin/events/' + e.id} className="text-link">{e.name}</Link><p className="tiny muted">{e.slug}</p></td>
        <td><Status value={e.status} /></td><td>{dateTime(e.starts_at)}</td><td>{e.capacity ?? 'Unset'}</td>
        <td><Link href={'/admin/events/' + e.id + '/preview'} className="text-link">Preview</Link></td></tr>)}</tbody></table></div>
      : <Empty>Create an event to get started.</Empty>}
  </>;
}

export async function EventEdit({ id, search, preview }: { id: string | null; search: Search; preview?: boolean }) {
  const { db } = await requireStaff('event_write');
  let view: EventView | undefined;
  if (id) {
    if (!isUuid(id)) notFound();
    const result = await db.rpc('staff_event', { event_key: id });
    errorIf(result.error);
    if (!result.data) notFound();
    view = result.data;
  }
  if (preview && view) {
    const { organisation } = await getCatalog();
    return <><Link className="text-link tiny" href={'/admin/events/' + id}>← Edit event</Link><EventDetails view={view} organisation={organisation} preview /></>;
  }
  return <>
    <Link href="/admin/events" className="text-link tiny">← All events</Link>
    <Heading title={view ? view.event.name : 'New event'} action={id && <div className="inline">
      <Link className="button secondary" href={'/admin/events/' + id + '/preview'}>Preview event</Link>
      <Link className="button secondary" href={'/admin/ticket-categories?event=' + id}>Ticket categories</Link>
    </div>}>Choose Draft to save privately while you complete the event details. Published events need a description, schedule, venue, capacity and terms.</Heading>
    <Saved search={search} />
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
  const { db } = await requireStaff('event_write');
  const eventsResult = await db.from('events').select('id,name').order('created_at', { ascending: false });
  errorIf(eventsResult.error);
  const events = (eventsResult.data ?? []) as Pick<EventSummary,'id' | 'name'>[];
  const wanted = first(search.event);
  const event = events.find((row) => row.id === wanted) ?? events[0];
  const categoriesResult = event ? await db.from('ticket_categories').select('*').eq('event_id', event.id).order('display_order').order('name') : null;
  errorIf(categoriesResult?.error);
  const categories = (categoriesResult?.data ?? []) as Category[];
  const category = categories.find((row) => row.id === first(search.category));
  return <>
    <Heading title="Ticket categories">Manage pass types, pricing, guest entitlements and order of display.</Heading>
    <EventPicker events={events} current={event?.id} /><Saved search={search} />
    {event ? <>
      {!!categories.length && <div className="card table-scroll"><table><thead><tr><th>Category</th><th>Regular price</th><th>Guests / pass</th><th>Category limit</th><th>Status</th></tr></thead>
        <tbody>{categories.map((item) => <tr key={item.id}><td><Link className="text-link" href={'/admin/ticket-categories?event=' + event.id + '&category=' + item.id}>{item.name}</Link></td>
          <td>{money(item.price_paise)}</td><td>{item.guests_per_ticket}</td><td>{item.inventory_limit ?? 'Event capacity'}</td>
          <td><Status value={item.active ? 'active' : 'inactive'} /></td></tr>)}</tbody></table></div>}
      <div className="split"><h2 className="feature-title">{category ? 'Edit ' + category.name : 'New category'}</h2>
        {category && <Link href={'/admin/ticket-categories?event=' + event.id} className="button secondary">Add category</Link>}</div>
      <CategoryEditor key={category?.id ?? event.id} category={category} action={saveCategory.bind(null, event.id, category?.id ?? null)} />
    </> : <Empty>Create an event before adding ticket categories.</Empty>}
  </>;
}
