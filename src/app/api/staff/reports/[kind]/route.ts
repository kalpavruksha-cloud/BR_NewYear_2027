import { getStaff } from '@/lib/auth';
import { sessionClient } from '@/lib/supabase';
import { csv, excel, reports, type ReportId, type ReportRow } from '@/lib/reports';
import { queryFilters } from '@/lib/validation';

export const maxDuration = 60;

export async function GET(request: Request, { params }: RouteContext<'/api/staff/reports/[kind]'>) {
  const staff = await getStaff();
  if (!staff) return new Response('Sign in to download reports.', { status: 401 });
  const kind = (await params).kind as ReportId;
  if (!Object.hasOwn(reports, kind)) return new Response('Unknown report.', { status: 404 });
  const [, restricted, columns] = reports[kind];
  if (staff.role !== 'super_admin' && (restricted || staff.role !== 'event_manager')) return new Response('This report requires additional permissions.', { status: 403 });
  const args = Object.fromEntries(new URL(request.url).searchParams);
  const workbook = args.format === 'xlsx';
  const filters = queryFilters(args);
  const api = await sessionClient();
  const permission = await api.rpc('has_permission', { needed: restricted ? 'reports_private' : 'reports_ops' });
  if (permission.error || !permission.data) return new Response('This report requires additional permissions.', { status: 403 });
  const rows: ReportRow[] = [];
  const chunkSize = 500;
  for (let offset = 0; ; offset += chunkSize) {
    const result = await api.rpc('report_rows', { report_kind: kind, filters, page_offset: offset, page_size: chunkSize });
    if (result.error) return new Response('The report could not be generated.', { status: 500 });
    const page = result.data as ReportRow[];
    rows.push(...page);
    if (rows.length > 25000) return new Response('Choose a narrower date range for this report. Exports contain up to 25,000 rows.', { status: 422 });
    if (page.length < chunkSize) break;
  }
  const content = workbook ? new Uint8Array(excel(columns, rows)) : csv(columns, rows);
  const bytes = typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength;
  if (bytes > 4 * 1024 * 1024) return new Response('Choose a narrower date range. Individual downloads are limited to 4 MiB.', { status: 422 });
  return new Response(content, { headers: {
    'Content-Type': workbook ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="brindavan-' + kind + (workbook ? '.xlsx"' : '.csv"'),
    'Cache-Control': 'private, no-store',
  } });
}
