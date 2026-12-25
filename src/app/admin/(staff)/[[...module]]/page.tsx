import { notFound, redirect } from 'next/navigation';
import { staffHome, requireStaff } from '@/lib/auth';
import { Dashboard, ReportAdmin } from '@/components/admin/dashboard';
import { isUuid } from '@/lib/domain';
import { CategoriesAdmin, EventEdit, EventsAdmin } from '@/components/admin/events';
import { BookingDetail, BookingRegister, NewDeskBooking, TicketsAdmin } from '@/components/admin/bookings';
import { BookingGuide } from '@/components/admin/booking-guide';
import { PaymentQueue } from '@/components/admin/payments';
import { AccountAdmin, ActivityAdmin, CustomersAdmin, SettingsAdmin, StaffAdmin } from '@/components/admin/settings';

export default async function AdminPage({ params, searchParams }: PageProps<'/admin/[[...module]]'>) {
  const { profile } = await requireStaff();
  const route = (await params).module ?? [];
  const path = route.join('/');
  const bookingReceipt = route.length === 2 && route[0] === 'bookings' && isUuid(route[1]);
  if (profile.role === 'booking_staff' && path !== 'bookings/new' && path !== 'guide' && !bookingReceipt) {
    redirect(staffHome(profile.role));
  }
  const search = await searchParams;
  switch (path) {
    case '': redirect(staffHome(profile.role));
    case 'dashboard': return <Dashboard search={search} />;
    case 'events': return <EventsAdmin search={search} />;
    case 'events/new': return <EventEdit id={null} search={search} />;
    case 'bookings': return <BookingRegister search={search} />;
    case 'bookings/new': return <NewDeskBooking search={search} />;
    case 'guide': return <BookingGuide role={profile.role} />;
    case 'complimentary': return <NewDeskBooking search={search} complimentary />;
    case 'payments': return <PaymentQueue search={search} />;
    case 'ticket-categories': return <CategoriesAdmin search={search} />;
    case 'tickets': return <TicketsAdmin search={search} />;
    case 'customers': return <CustomersAdmin search={search} />;
    case 'staff': return <StaffAdmin />;
    case 'reports': return <ReportAdmin search={search} />;
    case 'settings': return <SettingsAdmin />;
    case 'payment-settings': return <SettingsAdmin payments />;
    case 'activity-logs': return <ActivityAdmin search={search} />;
    case 'account': return <AccountAdmin />;
  }
  if (route[0] === 'events' && (route.length === 2 || (route.length === 3 && route[2] === 'preview'))) {
    return <EventEdit id={route[1]} search={search} preview={route[2] === 'preview'} />;
  }
  if (route[0] === 'bookings' && route.length === 2) return <BookingDetail id={route[1]} />;
  notFound();
}
