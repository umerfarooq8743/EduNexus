/**
 * Notifications: events raised by the modules, the channels they can use and their default wording.
 * Organizations can switch channels on or off per event and override the wording; users can opt out
 * of outbound channels (in-app notifications always arrive). No separate parent portal: guardians are
 * reached by email, SMS or WhatsApp only.
 */
export const NOTIFICATION_CHANNELS = ['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = { IN_APP: 'In-app', EMAIL: 'Email', SMS: 'SMS', WHATSAPP: 'WhatsApp' };

export const DELIVERY_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = { QUEUED: 'Queued', SENDING: 'Sending', SENT: 'Sent', FAILED: 'Failed', SKIPPED: 'Not sent' };

export const BROADCAST_STATUSES = ['SCHEDULED', 'SENDING', 'SENT', 'CANCELLED'] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];
export const BROADCAST_STATUS_LABELS: Record<BroadcastStatus, string> = { SCHEDULED: 'Scheduled', SENDING: 'Sending', SENT: 'Sent', CANCELLED: 'Cancelled' };

export const NOTIFICATION_EVENTS = [
  'STUDENT_ABSENT',
  'FEE_DUE',
  'FEE_REMINDER',
  'PAYMENT_RECEIVED',
  'EXAM_SCHEDULED',
  'RESULT_PUBLISHED',
  'LEAVE_DECIDED',
  'ADMISSION_APPROVED',
  'PAYROLL_FINALIZED',
  'APPROVAL_REQUESTED',
  'ANNOUNCEMENT',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export interface NotificationEventDef {
  label: string;
  /** Who receives it, in plain words (shown on the settings screen). */
  audience: string;
  /** Channels this event may use. Guardian-only events have no in-app channel. */
  channels: readonly NotificationChannel[];
  /** Channels switched on until an administrator changes them. */
  defaultOn: readonly NotificationChannel[];
  /** Placeholders available in the wording, e.g. {{studentName}}. */
  variables: readonly string[];
  subject: string;
  body: string;
}

const GUARDIAN = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
const PEOPLE = ['IN_APP', 'EMAIL', 'SMS'] as const;

export const NOTIFICATION_EVENT_DEFS: Record<NotificationEvent, NotificationEventDef> = {
  STUDENT_ABSENT: {
    label: 'Student absent',
    audience: 'Guardians who receive communication',
    channels: GUARDIAN,
    defaultOn: ['EMAIL'],
    variables: ['studentName', 'date', 'sectionName', 'schoolName'],
    subject: '{{studentName}} was absent today',
    body: 'Dear guardian, {{studentName}} ({{sectionName}}) was marked absent on {{date}}. Please contact the school if this is unexpected. — {{schoolName}}',
  },
  FEE_DUE: {
    label: 'Fee voucher issued',
    audience: 'Guardians who receive communication',
    channels: GUARDIAN,
    defaultOn: ['EMAIL'],
    variables: ['studentName', 'voucherNumber', 'amount', 'dueDate', 'period', 'schoolName'],
    subject: 'Fee voucher {{voucherNumber}} for {{studentName}}',
    body: 'Dear guardian, the fee voucher {{voucherNumber}} for {{studentName}} ({{period}}) is {{amount}}, due on {{dueDate}}. — {{schoolName}}',
  },
  FEE_REMINDER: {
    label: 'Fee reminder',
    audience: 'Guardians who receive communication, when staff send reminders for unpaid vouchers',
    channels: GUARDIAN,
    defaultOn: ['EMAIL'],
    variables: ['studentName', 'voucherNumber', 'balance', 'dueDate', 'period', 'schoolName'],
    subject: 'Fee reminder: {{voucherNumber}} for {{studentName}}',
    body: 'Dear guardian, {{balance}} is still to be paid on fee voucher {{voucherNumber}} for {{studentName}} ({{period}}), due on {{dueDate}}. Please pay at the school office or ignore this message if you have already paid. — {{schoolName}}',
  },
  PAYMENT_RECEIVED: {
    label: 'Payment received',
    audience: 'Guardians who receive communication',
    channels: GUARDIAN,
    defaultOn: ['EMAIL'],
    variables: ['studentName', 'amount', 'receiptNumber', 'paidOn', 'schoolName'],
    subject: 'Payment received for {{studentName}}',
    body: 'Dear guardian, we received {{amount}} for {{studentName}} on {{paidOn}} (receipt {{receiptNumber}}). Thank you. — {{schoolName}}',
  },
  EXAM_SCHEDULED: {
    label: 'Exam announced',
    audience: 'Students with a sign-in account, and guardians',
    channels: ['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP'],
    defaultOn: ['IN_APP', 'EMAIL'],
    variables: ['examName', 'startDate', 'endDate', 'schoolName'],
    subject: '{{examName}} starts on {{startDate}}',
    body: '{{examName}} has been scheduled from {{startDate}} to {{endDate}}. The date sheet is available from the school. — {{schoolName}}',
  },
  RESULT_PUBLISHED: {
    label: 'Result published',
    audience: 'Students with a sign-in account, and guardians',
    channels: ['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP'],
    defaultOn: ['IN_APP', 'EMAIL'],
    variables: ['studentName', 'examName', 'schoolName'],
    subject: '{{examName}} results for {{studentName}}',
    body: 'The {{examName}} results for {{studentName}} have been published. Ask the school for the report card. — {{schoolName}}',
  },
  LEAVE_DECIDED: {
    label: 'Leave approved or rejected',
    audience: 'The employee',
    channels: PEOPLE,
    defaultOn: ['IN_APP', 'EMAIL'],
    variables: ['employeeName', 'leaveType', 'startDate', 'endDate', 'decision', 'note'],
    subject: 'Your {{leaveType}} was {{decision}}',
    body: 'Your {{leaveType}} from {{startDate}} to {{endDate}} was {{decision}}. {{note}}',
  },
  ADMISSION_APPROVED: {
    label: 'Admission approved',
    audience: 'The applicant’s guardian',
    channels: GUARDIAN,
    defaultOn: ['EMAIL'],
    variables: ['applicantName', 'applicationNumber', 'className', 'schoolName'],
    subject: 'Admission approved for {{applicantName}}',
    body: 'Dear guardian, the application {{applicationNumber}} for {{applicantName}} ({{className}}) has been approved. The school will contact you to complete admission. — {{schoolName}}',
  },
  PAYROLL_FINALIZED: {
    label: 'Payslip ready',
    audience: 'Employees in the payroll',
    channels: PEOPLE,
    defaultOn: ['IN_APP'],
    variables: ['employeeName', 'period'],
    subject: 'Your payslip for {{period}} is ready',
    body: 'Your payslip for {{period}} is ready under My leave & pay.',
  },
  APPROVAL_REQUESTED: {
    label: 'Approval requested',
    audience: 'Approvers of the current step',
    channels: PEOPLE,
    defaultOn: ['IN_APP', 'EMAIL'],
    variables: ['requestNumber', 'title', 'requesterName', 'stepName'],
    subject: '{{requestNumber}} needs your approval',
    body: '{{requesterName}} asked for approval of “{{title}}” ({{requestNumber}}), step: {{stepName}}.',
  },
  ANNOUNCEMENT: {
    label: 'Announcement',
    audience: 'The roles and guardians chosen for each announcement',
    channels: ['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP'],
    defaultOn: ['IN_APP'],
    variables: ['title', 'body'],
    subject: '{{title}}',
    body: '{{body}}',
  },
};

/** Fill `{{name}}` placeholders; unknown names become empty. Whitespace is tidied afterwards. */
export function renderTemplate(template: string, vars: Readonly<Record<string, string | number | null | undefined>>): string {
  return template
    .replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, k: string) => {
      const v = vars[k];
      return v === null || v === undefined ? '' : String(v);
    })
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** "ali@example.com" → "a•••@example.com", "+92 300 1234567" → "•••• 4567". */
export function maskRecipient(value: string): string {
  const at = value.indexOf('@');
  if (at > 0) return `${value[0]}•••${value.slice(at)}`;
  const digits = value.replace(/\D/g, '');
  return digits.length <= 4 ? '••••' : `•••• ${digits.slice(-4)}`;
}
