/**
 * Permission catalog — the single source of truth for every authorizable capability.
 *
 * A permission key has the form `<module>:<action>` (e.g. `students:view`).
 * The backend enforces these keys (deny-by-default); the frontend only uses them
 * to decide what to render. Never rely on frontend visibility for security.
 */

export const PERMISSION_ACTIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'reject',
  'export',
  'import',
  'print',
  'download',
  'manage',
  'configure',
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export const PERMISSION_ACTION_LABELS: Record<PermissionAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  approve: 'Approve',
  reject: 'Reject',
  export: 'Export',
  import: 'Import',
  print: 'Print',
  download: 'Download',
  manage: 'Manage',
  configure: 'Configure',
};

export interface PermissionModuleDefinition {
  readonly key: string;
  readonly label: string;
  readonly group: PermissionGroup;
  readonly description: string;
  readonly actions: readonly PermissionAction[];
  /** Sensitive modules (medical, salary) are never granted by role templates implicitly. */
  readonly sensitive?: boolean;
  /** Platform modules are only meaningful to platform (super) administrators. */
  readonly platform?: boolean;
}

export const PERMISSION_GROUPS = [
  'Platform',
  'Administration',
  'Students',
  'Academics',
  'Assessment',
  'Finance',
  'Human Resources',
  'Intelligence & Automation',
  'Operations',
] as const;

export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];

const defineModules = <const T extends readonly PermissionModuleDefinition[]>(modules: T) =>
  modules;

export const PERMISSION_MODULES = defineModules([
  // Platform
  {
    key: 'platform',
    label: 'Organizations (Platform)',
    group: 'Platform',
    description: 'Register and manage organizations across the platform.',
    actions: ['view', 'create', 'edit', 'manage'],
    platform: true,
  },
  // Administration
  {
    key: 'organization',
    label: 'Organization Profile',
    group: 'Administration',
    description: 'Organization details, branding and organization-wide settings.',
    actions: ['view', 'edit', 'configure'],
  },
  {
    key: 'campuses',
    label: 'Campuses',
    group: 'Administration',
    description: 'Campuses and branches of the organization.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'master_data',
    label: 'Master Data',
    group: 'Administration',
    description: 'Academic years, classes, subjects, departments and other configurable lists.',
    actions: ['view', 'create', 'edit', 'delete', 'import', 'export'],
  },
  {
    key: 'users',
    label: 'Users',
    group: 'Administration',
    description: 'User accounts, invitations, suspension and sessions.',
    actions: ['view', 'create', 'edit', 'delete', 'manage', 'export'],
  },
  {
    key: 'roles',
    label: 'Roles & Permissions',
    group: 'Administration',
    description: 'Role definitions, permission matrices and role assignments.',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    key: 'audit_logs',
    label: 'Audit Logs',
    group: 'Administration',
    description: 'Immutable history of changes across the system.',
    actions: ['view', 'export'],
  },
  // Students
  {
    key: 'admissions',
    label: 'Admissions',
    group: 'Students',
    description: 'Enquiries, applications, reviews and admission confirmation.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'reject', 'import', 'export', 'print'],
  },
  {
    key: 'students',
    label: 'Students',
    group: 'Students',
    description: 'Student profiles, documents and history.',
    actions: ['view', 'create', 'edit', 'delete', 'import', 'export', 'print', 'download'],
  },
  {
    key: 'student_medical',
    label: 'Student Medical Records',
    group: 'Students',
    description: 'Restricted medical information of students.',
    actions: ['view', 'edit'],
    sensitive: true,
  },
  {
    key: 'guardians',
    label: 'Guardians',
    group: 'Students',
    description: 'Parent and guardian records and relationships.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'student_attendance',
    label: 'Student Attendance',
    group: 'Students',
    description: 'Daily, period-wise attendance and correction requests.',
    actions: ['view', 'create', 'edit', 'approve', 'reject', 'export'],
  },
  // Academics
  {
    key: 'academics',
    label: 'Academic Structure',
    group: 'Academics',
    description: 'Class-subject mapping, teacher allocation, enrollment and calendar.',
    actions: ['view', 'create', 'edit', 'delete', 'configure'],
  },
  {
    key: 'promotions',
    label: 'Promotions & Transfers',
    group: 'Academics',
    description: 'Student promotion, transfer and withdrawal.',
    actions: ['view', 'create', 'approve', 'reject'],
  },
  {
    key: 'timetable',
    label: 'Timetable',
    group: 'Academics',
    description: 'Timetable builder, generator and publishing.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'configure', 'print', 'export'],
  },
  // Assessment
  {
    key: 'exams',
    label: 'Examinations',
    group: 'Assessment',
    description: 'Examination setup, schedules and grading configuration.',
    actions: ['view', 'create', 'edit', 'delete', 'configure'],
  },
  {
    key: 'marks',
    label: 'Marks Entry',
    group: 'Assessment',
    description: 'Entry and verification of examination marks.',
    actions: ['view', 'create', 'edit', 'approve'],
  },
  {
    key: 'results',
    label: 'Results',
    group: 'Assessment',
    description: 'Result approval, publishing and rechecking.',
    actions: ['view', 'approve', 'reject', 'export', 'print'],
  },
  {
    key: 'quizzes',
    label: 'Quizzes',
    group: 'Assessment',
    description: 'Question banks, quizzes and attempts.',
    actions: ['view', 'create', 'edit', 'delete'],
  },
  {
    key: 'assignments',
    label: 'Assignments & Homework',
    group: 'Assessment',
    description: 'Assignments, submissions and feedback.',
    actions: ['view', 'create', 'edit', 'delete'],
  },
  {
    key: 'report_cards',
    label: 'Report Cards',
    group: 'Assessment',
    description: 'Report card generation and distribution.',
    actions: ['view', 'print', 'download'],
  },
  // Finance
  {
    key: 'fees',
    label: 'Fee Setup & Vouchers',
    group: 'Finance',
    description: 'Fee structures, installments and voucher generation.',
    actions: ['view', 'create', 'edit', 'delete', 'export', 'print', 'configure'],
  },
  {
    key: 'fee_collection',
    label: 'Fee Collection',
    group: 'Finance',
    description: 'Receiving payments, receipts and reversals.',
    actions: ['view', 'create', 'export', 'print'],
  },
  {
    key: 'fee_concessions',
    label: 'Discounts & Scholarships',
    group: 'Finance',
    description: 'Discounts, concessions and scholarships.',
    actions: ['view', 'create', 'approve', 'reject'],
  },
  {
    key: 'fee_refunds',
    label: 'Fee Refunds',
    group: 'Finance',
    description: 'Refund requests and processing.',
    actions: ['view', 'create', 'approve', 'reject'],
  },
  {
    key: 'finance',
    label: 'Accounting',
    group: 'Finance',
    description: 'Chart of accounts, journals, ledgers and financial statements.',
    actions: ['view', 'create', 'edit', 'approve', 'export', 'configure'],
  },
  {
    key: 'expenses',
    label: 'Expenses',
    group: 'Finance',
    description: 'Expense claims, petty cash and approvals.',
    actions: ['view', 'create', 'edit', 'approve', 'reject', 'export'],
  },
  // Human Resources
  {
    key: 'employees',
    label: 'Employees',
    group: 'Human Resources',
    description: 'Employee and teacher profiles, documents and assignments.',
    actions: ['view', 'create', 'edit', 'delete', 'import', 'export'],
  },
  {
    key: 'staff_attendance',
    label: 'Staff Attendance',
    group: 'Human Resources',
    description: 'Employee check-in/out, overtime, corrections and attendance devices.',
    actions: ['view', 'create', 'edit', 'approve', 'reject', 'export', 'configure'],
  },
  {
    key: 'leave',
    label: 'Leave',
    group: 'Human Resources',
    description: 'Leave applications, balances and approvals.',
    actions: ['view', 'create', 'approve', 'reject', 'configure'],
  },
  {
    key: 'payroll',
    label: 'Payroll',
    group: 'Human Resources',
    description: 'Salary structures, payroll runs and payslips.',
    actions: ['view', 'create', 'edit', 'approve', 'reject', 'export', 'download', 'configure'],
    sensitive: true,
  },
  // Intelligence & Automation
  {
    key: 'analytics',
    label: 'Performance Analytics',
    group: 'Intelligence & Automation',
    description: 'Student performance insights, risk indicators and comparisons.',
    actions: ['view', 'export', 'configure'],
  },
  {
    key: 'workflows',
    label: 'Workflow Builder',
    group: 'Intelligence & Automation',
    description: 'Approval workflow definitions and versions.',
    actions: ['view', 'create', 'edit', 'delete', 'configure'],
  },
  {
    key: 'approvals',
    label: 'Approvals',
    group: 'Intelligence & Automation',
    description: 'Approval tasks assigned through workflows.',
    actions: ['view', 'approve', 'reject'],
  },
  {
    key: 'reports',
    label: 'Report Designer',
    group: 'Intelligence & Automation',
    description: 'Custom reports, schedules and exports.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  // Operations
  {
    key: 'notifications',
    label: 'Notifications',
    group: 'Operations',
    description: 'Templates, broadcasts and delivery tracking.',
    actions: ['view', 'create', 'configure'],
  },
  {
    key: 'library',
    label: 'Library',
    group: 'Operations',
    description: 'Catalog, circulation and fines.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'transport',
    label: 'Transport',
    group: 'Operations',
    description: 'Vehicles, routes, stops and allocations.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'inventory',
    label: 'Inventory & Assets',
    group: 'Operations',
    description: 'Assets, stock, suppliers and purchase orders.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    key: 'documents',
    label: 'Documents',
    group: 'Operations',
    description: 'Secure document storage and downloads.',
    actions: ['view', 'create', 'delete', 'download'],
  },
]);

export type PermissionModuleKey = (typeof PERMISSION_MODULES)[number]['key'];

type ModuleActions<M> = M extends {
  key: infer K extends string;
  actions: readonly (infer A extends string)[];
}
  ? `${K}:${A}`
  : never;

/** Union of every valid permission key, derived from the catalog at compile time. */
export type PermissionKey = ModuleActions<(typeof PERMISSION_MODULES)[number]>;

export const permissionKey = <K extends PermissionKey>(key: K): K => key;

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_MODULES.flatMap((m) =>
  m.actions.map((a) => `${m.key}:${a}` as PermissionKey),
);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(ALL_PERMISSION_KEYS);

export function isPermissionKey(value: string): value is PermissionKey {
  return PERMISSION_KEY_SET.has(value);
}

export function parsePermissionKey(key: PermissionKey): {
  module: PermissionModuleKey;
  action: PermissionAction;
} {
  const [module, action] = key.split(':') as [PermissionModuleKey, PermissionAction];
  return { module, action };
}

export function getPermissionModule(key: string): PermissionModuleDefinition | undefined {
  return PERMISSION_MODULES.find((m) => m.key === key);
}

export function describePermission(key: PermissionKey): string {
  const { module, action } = parsePermissionKey(key);
  const def = getPermissionModule(module);
  return `${PERMISSION_ACTION_LABELS[action]} ${def?.label ?? module}`;
}

/** Permissions that only platform administrators may hold. */
export const PLATFORM_PERMISSION_KEYS: readonly PermissionKey[] = ALL_PERMISSION_KEYS.filter(
  (k) => getPermissionModule(parsePermissionKey(k).module)?.platform === true,
);

/** Permissions tied to sensitive data (medical, salary). */
export const SENSITIVE_PERMISSION_KEYS: readonly PermissionKey[] = ALL_PERMISSION_KEYS.filter(
  (k) => getPermissionModule(parsePermissionKey(k).module)?.sensitive === true,
);
