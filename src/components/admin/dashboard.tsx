import { Download } from 'lucide-react';
import { requireStaff } from '@/lib/auth';
import { first, label, money, type Search } from '@/lib/domain';
import { queryFilters } from '@/lib/validation';
import { reports } from '@/lib/reports';
import { Empty, Filters, Heading, errorIf } from './common';

type Point = { label: string; value: number };
type Metric = 'capacity' | 'confirmed' | 'available' | 'reserved' | 'bookings' | 'online' | 'counter' | 'pending' | 'revenue' | 'refunds' | 'complimentary' | 'admitted' | 'remaining';
type Statistics = Record<Metric, number | null> & { charts: Record<string, Point[]> };
const metrics: [Metric,string][] = [
  ['capacity','Total event capacity'],['confirmed','Confirmed guests'],['available','Available guest capacity'],['reserved','Reserved guest capacity'],
  ['bookings','Total bookings'],['online','Online bookings'],['counter','Counter bookings'],['pending','Pending payment verifications'],
  ['revenue','Confirmed revenue'],['refunds','Total refunds'],['complimentary','Complimentary guests'],['admitted','Checked-in guests'],['remaining','Remaining guests'],
];
const charts = [['sales','Daily ticket sales'],['revenue','Revenue trend'],['categories','Ticket category distribution'],['sources','Booking sources'],
  ['payments','Payment status'],['attendance','Event attendance']] as const;

export async function Dashboard({ search }: { search: Search }) {
  const { db } = await requireStaff('reports_ops');
  const [events, computed] = await Promise.all([
    db.from('events').select('id,name').order('starts_at', { ascending: false }),
    db.rpc('dashboard_stats', { filters: queryFilters(search) }),
  ]);
  [events.error, computed.error].forEach(errorIf);
  const stats = computed.data as Statistics;
  return <>
    <Heading title="Dashboard">Live event capacity, booking activity and attendance.</Heading>
    <Filters search={search} events={events.data ?? []} />
    <p className="tiny muted">Capacity figures reflect current inventory for the selected event or all active events. Other figures use the booking filters.</p>
    <div className="grid-4">{metrics.filter(([key]) => stats[key] !== null).map(([key, name]) =>
      <article className="card metric" key={key}><p className="tiny muted">{name}</p>
        <strong>{key === 'revenue' || key === 'refunds' ? money(stats[key] ?? 0) : (stats[key] ?? 0).toLocaleString('en-IN')}</strong></article>)}</div>
    <div className="grid-2">{charts.filter(([key]) => key !== 'revenue' || stats.revenue !== null).map(([key, title]) =>
      <Chart key={key} title={title} values={stats.charts[key]} currency={key === 'revenue'} />)}</div>
  </>;
}

function Chart({ title, values, currency }: { title: string; values: Point[]; currency: boolean }) {
  const max = Math.max(1, ...values.map((point) => point.value));
  return <article className="card bar-chart">
    <h2 className="feature-title">{title}</h2>{!values.length && <p className="muted tiny">No records for these filters.</p>}
    {values.map((point, index) => <div className="bar-row" key={point.label + index}><span>{label(point.label)}</span>
      <meter min={0} value={point.value} max={max} aria-label={point.label} /><strong>{currency ? money(point.value) : point.value}</strong></div>)}
  </article>;
}

export async function ReportAdmin({ search }: { search: Search }) {
  const { db, profile } = await requireStaff('reports_ops');
  const events = await db.from('events').select('id,name').order('starts_at', { ascending: false });
  errorIf(events.error);
  const shown = Object.entries(reports).filter(([, [, restricted]]) => !restricted || profile.role === 'super_admin');
  const filters = new URLSearchParams();
  for (const field of ['event','from','to']) {
    const value = first(search[field]);
    if (value) filters.set(field, value);
  }
  return <>
    <Heading title="Reports">Download event records in CSV or Excel (.xlsx). Dates use Asia/Kolkata.</Heading>
    <Filters search={search} events={events.data ?? []} report />
    {shown.length ? <div className="grid-2">{shown.map(([key, [title]]) => {
      const base = '/api/staff/reports/' + key + '?' + (filters.size ? filters.toString() + '&' : '');
      return <article className="card split" key={key}><h2 className="font-bold">{title}</h2><div className="inline">
        <a className="button secondary" href={base + 'format=csv'} aria-label={'Download ' + title + ' CSV'}><Download size={15} /> CSV</a>
        <a className="button secondary" href={base + 'format=xlsx'} aria-label={'Download ' + title + ' Excel'}><Download size={15} /> Excel</a>
      </div></article>;
    })}</div> : <Empty>No report exports are available for this role.</Empty>}
  </>;
}
