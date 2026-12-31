const known: Record<string, string> = {
  FORBIDDEN: 'Your staff account cannot perform this action.',
  EVENT_MISSING: 'This event is no longer available.',
  EVENT_ARCHIVED: 'This event is archived and closed to new bookings.',
  EVENT_HAS_BOOKINGS: 'This event has booking history. Open the event and choose Archive event.',
  CATEGORY_REMOVED: 'This ticket category has been removed. Return to the categories list to choose another.',
  INVALID_LINK: 'This booking link is incomplete or invalid.',
  BOOKINGS_CLOSED: 'Bookings are closed for this event.',
  TERMS_CHANGED: 'The event terms have changed. Refresh the page and review the latest terms.',
  TERMS_REQUIRED: 'Accept the event terms to continue.',
  ASSISTED_PAYMENTS_NOT_READY: 'Save the restaurant’s UPI ID or official QR in Payment settings to create payment links.',
  PUBLIC_PAYMENTS_NOT_READY: 'Enable public checkout with a matching UPI ID, official QR and payee name, or switch off public checkout to save this change.',
  INVALID_HOLD_DEADLINE: 'Set a hold deadline after the current time and no later than the end of the event.',
  PAYMENT_IN_REVIEW: 'The guest has already submitted payment proof. Review it in Payment verification.',
  INVALID_CUSTOMER: 'Check the customer name, mobile number and email address.',
  INVALID_CONTACT: 'Check the guest contact details and any requirements.',
  INVALID_SELECTION: 'One or more ticket selections are no longer available. Review the quantities.',
  CAPACITY_UNAVAILABLE: 'There is insufficient guest or ticket capacity for this booking.',
  PRICE_CHANGED: 'The price changed. Refresh the page and review the updated total.',
  GUEST_COUNTS: 'Check that the adult and child counts match the selected tickets and their entitlements.',
  VERIFY_FIRST: 'Confirm that you independently checked the received payment or authorised this pass.',
  INVALID_MODE: 'Choose a supported payment mode.',
  AMOUNT_MISMATCH: 'The received amount must match the booking total exactly before approval.',
  INVALID_UTR: 'Enter the 6–35 letter or number reference from the UPI transaction.',
  DUPLICATE_UTR: 'This UPI reference already belongs to a verified payment.',
  SUBMISSION_CLOSED: 'This booking cannot accept a payment submission right now.',
  INVALID_IMAGE: 'Choose a valid JPEG, PNG or WEBP image within the indicated size limit.',
  BOOKING_MISSING: 'The booking could not be found.',
  ALREADY_REVIEWED: 'Another staff member has already reviewed this submission. Refresh the queue.',
  EXCEPTION_REVIEW: 'The reservation expired. Review the exception and confirm that you checked available capacity.',
  REASON_REQUIRED: 'Enter a reason of at least three characters.',
  CORRECTION_DISABLED: 'Corrected submissions are disabled for this event.',
  RATE_LIMIT: 'Too many attempts. Wait a few minutes and try again.',
  RATE_CONFIG: 'Booking access is temporarily unavailable. Please try again later.',
  CAPACITY_BELOW_ALLOCATED: 'Capacity cannot be set below the confirmed and reserved allocation.',
  TOO_MANY_ROWS: 'There are too many entries in this section.',
  CANNOT_REMOVE_SELF: 'Keep your own account active with either the Super Admin or Admin role.',
  CANCEL_FIRST: 'Cancel the booking before recording a refund.',
  NO_VERIFIED_PAYMENT: 'There is no verified collection to refund for this booking.',
  REFUND_REFERENCE_USED: 'This refund reference has already been recorded for the booking.',
  REFUND_AMOUNT: 'The refund cannot exceed the remaining collected amount.',
  INVALID_DATE: 'Enter a refund time between the original collection and now.',
  TICKET_MISSING: 'The ticket could not be found.',
  TICKET_INVALID: 'This ticket cannot be used for entry.',
  ENTRY_LIMIT: 'The requested check-in would exceed the ticket entitlement. Look up the ticket again.',
  EXIT_LIMIT: 'The number leaving exceeds the number still inside. Look up the ticket again.',
  INVALID_REQUEST: 'This request has already been used. Refresh the page and try again.',
};

export function actionError(error: unknown, fallback = 'This action could not be completed. Please try again.') {
  const problem = error as { message?: string; code?: string; name?: string };
  if (problem?.message && known[problem.message]) return known[problem.message];
  if (problem?.code === '23505') return 'That value is already in use. Check the reference or slug.';
  if (problem?.code === '23514') return 'Check the required values, dates, prices and settings before saving.';
  if (problem?.code === '42501') return known.FORBIDDEN;
  if (error instanceof Error && !problem.code && error.name === 'Error' && /^[A-Z][a-z].{5,180}$/.test(error.message)
    && /^(Enter|Check|Choose|Use|Select|Remove|Upload|Add|Include|Enable|Set|Confirm|Provide|The file)/.test(error.message)) return error.message;
  if (problem?.code) console.error('Database request failed', problem.code);
  return fallback;
}
