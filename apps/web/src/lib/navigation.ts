import type { LucideIcon } from 'lucide-react';
import {
  ClipboardCheck,
  Workflow,
  Building2,
  CalendarRange,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  ScrollText,
  Settings2,
  ShieldCheck,
  Users,
  BookOpen,
  Clock,
  DoorOpen,
  Layers,
  Briefcase,
  Award,
  Medal,
  CalendarDays,
  ListChecks,
  Network,
  UserRoundPlus,
  Contact,
  CalendarCheck,
  School,
  TrendingUp,
  FileSpreadsheet,
  NotebookPen,
  Wallet,
  ReceiptText,
  BadgePercent,
  AlertTriangle,
  Calculator,
  Landmark,
  FileStack,
  CalendarClock,
  LayoutGrid,
  IdCard,
  UserCheck,
  Plane,
  HandCoins,
  CircleUserRound,
  Receipt,
  Undo2,
  Library,
  Bus,
  Package,
  FolderLock,
  Bell,
  Megaphone,
  LineChart,
  CalendarCog,
} from 'lucide-react';
import type { PermissionKey } from '@school/shared';

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Shown only if the user holds this permission somewhere. */
  permission?: PermissionKey;
  /** Shown only if the user holds at least one of these somewhere. */
  anyOf?: PermissionKey[];
  keywords?: string[];
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

/**
 * Sidebar navigation. Only modules that are actually implemented appear here;
 * modules from later phases are added as they ship (no dead links).
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Overview',
    items: [
      {
        title: 'Dashboard',
        href: '/dashboard',
        icon: LayoutDashboard,
        keywords: ['home', 'overview'],
      },
    ],
  },
  {
    title: 'Students',
    items: [
      {
        title: 'Students',
        href: '/students',
        icon: Contact,
        permission: 'students:view',
        keywords: ['learners', 'pupils', 'profiles', 'guardians', 'parents'],
      },
      {
        title: 'Admissions',
        href: '/admissions',
        icon: UserRoundPlus,
        permission: 'admissions:view',
        keywords: ['enquiries', 'applications', 'enrol', 'register'],
      },
      {
        title: 'Attendance',
        href: '/attendance',
        icon: CalendarCheck,
        permission: 'student_attendance:view',
        keywords: ['present', 'absent', 'register', 'roll call', 'defaulters'],
      },
      {
        title: 'Academics',
        href: '/academics',
        icon: School,
        permission: 'academics:view',
        keywords: ['curriculum', 'class subjects', 'teachers', 'class teacher'],
      },
      {
        title: 'Timetables',
        href: '/timetable',
        icon: LayoutGrid,
        anyOf: ['timetable:create', 'timetable:edit', 'timetable:approve'],
        keywords: ['schedule', 'generate timetable', 'cp-sat', 'periods', 'publish timetable'],
      },
      {
        title: 'Timetable setup',
        href: '/timetable/setup',
        icon: CalendarCog,
        permission: 'timetable:configure',
        keywords: ['teacher availability', 'unavailable periods', 'part-time', 'double periods', 'preferred periods'],
      },
      {
        title: 'My timetable',
        href: '/timetable/mine',
        icon: CalendarClock,
        permission: 'timetable:view',
        keywords: ['my schedule', 'my lessons', 'classes today'],
      },
      {
        title: 'Promotions',
        href: '/students/promotions',
        icon: TrendingUp,
        permission: 'promotions:create',
        keywords: ['promote', 'year end', 'next class', 'repeat'],
      },
    ],
  },
  {
    title: 'Assessment',
    items: [
      {
        title: 'Exams & results',
        href: '/exams',
        icon: FileSpreadsheet,
        permission: 'exams:view',
        keywords: ['examination', 'marks entry', 'results', 'report card', 'date sheet', 'grades'],
      },
      {
        title: 'Term results',
        href: '/term-results',
        icon: Award,
        permission: 'results:view',
        keywords: ['annual result', 'final result', 'weighted', 'combined result', 'report card'],
      },
      {
        title: 'Co-scholastic areas',
        href: '/co-scholastic',
        icon: Medal,
        permission: 'exams:configure',
        keywords: ['conduct', 'sports', 'discipline', 'behaviour', 'co-curricular', 'grade scale'],
      },
      {
        title: 'Assignments',
        href: '/assignments',
        icon: NotebookPen,
        permission: 'assignments:view',
        keywords: ['homework', 'submissions', 'classwork'],
      },
      {
        title: 'Quizzes',
        href: '/quizzes',
        icon: ListChecks,
        permission: 'quizzes:view',
        keywords: ['online test', 'question bank', 'mcq', 'attempts'],
      },
    ],
  },
  {
    title: 'Finance',
    items: [
      { title: 'Fees overview', href: '/fees', icon: Wallet, permission: 'fees:view', keywords: ['finance', 'collections', 'outstanding'] },
      { title: 'Fee vouchers', href: '/fees/vouchers', icon: FileStack, permission: 'fees:view', keywords: ['challan', 'invoice', 'bill', 'generate', 'collect payment'] },
      { title: 'Receipts', href: '/fees/payments', icon: ReceiptText, permission: 'fee_collection:view', keywords: ['payments', 'cash', 'reversal', 'collection report'] },
      { title: 'Defaulters', href: '/fees/defaulters', icon: AlertTriangle, permission: 'fees:view', keywords: ['overdue', 'dues', 'arrears'] },
      { title: 'Concessions', href: '/fees/concessions', icon: BadgePercent, permission: 'fee_concessions:view', keywords: ['discount', 'scholarship', 'waiver'] },
      { title: 'Refunds', href: '/fees/refunds', icon: Undo2, permission: 'fee_refunds:view', keywords: ['return fee', 'pay back', 'withdrawal'] },
      { title: 'Fee setup', href: '/fees/setup', icon: Calculator, permission: 'fees:view', keywords: ['fee heads', 'fee structure', 'late fee'] },
      { title: 'Expenses', href: '/finance/expenses', icon: Receipt, permission: 'expenses:view', keywords: ['bills', 'spending', 'petty cash', 'supplier', 'pay bill'] },
      { title: 'Accounting', href: '/finance', icon: Landmark, permission: 'finance:view', keywords: ['ledger', 'journal', 'trial balance', 'chart of accounts', 'profit and loss', 'income statement', 'balance sheet'] },
    ],
  },
  {
    title: 'People',
    items: [
      { title: 'Employees', href: '/hr/employees', icon: IdCard, permission: 'employees:view', keywords: ['staff', 'teachers', 'hr', 'salary'] },
      { title: 'Staff attendance', href: '/hr/attendance', icon: UserCheck, permission: 'staff_attendance:view', keywords: ['staff register', 'absent', 'late'] },
      { title: 'Leave', href: '/hr/leave', icon: Plane, permission: 'leave:approve', keywords: ['leave requests', 'approve leave', 'holiday'] },
      { title: 'Payroll', href: '/payroll', icon: HandCoins, permission: 'payroll:view', keywords: ['salaries', 'payslips', 'pay run'] },
      { title: 'My leave & pay', href: '/hr/me', icon: CircleUserRound, permission: 'leave:view', keywords: ['my payslip', 'apply leave', 'leave balance'] },
    ],
  },
  {
    title: 'Operations',
    items: [
      { title: 'Library', href: '/library', icon: Library, permission: 'library:view', keywords: ['books', 'issue book', 'return book', 'overdue', 'library fine'] },
      { title: 'Transport', href: '/transport', icon: Bus, permission: 'transport:view', keywords: ['bus', 'van', 'route', 'driver', 'stop', 'pick up'] },
      { title: 'Inventory', href: '/inventory', icon: Package, permission: 'inventory:view', keywords: ['stock', 'store', 'purchase order', 'supplier', 'asset'] },
      { title: 'Documents', href: '/documents', icon: FolderLock, permission: 'documents:view', keywords: ['files', 'upload', 'scan', 'policy', 'certificate'] },
      { title: 'Notifications', href: '/notifications', icon: Bell, keywords: ['inbox', 'messages', 'alerts', 'notification preferences'] },
      { title: 'Manage notifications', href: '/notifications/manage', icon: Megaphone, permission: 'notifications:view', keywords: ['announcement', 'broadcast', 'sms', 'whatsapp', 'email', 'delivery log', 'templates'] },
    ],
  },
  {
    title: 'Insights & automation',
    items: [
      { title: 'Performance analytics', href: '/analytics', icon: TrendingUp, permission: 'analytics:view', keywords: ['at risk', 'risk', 'weak students', 'section comparison', 'subject difficulty', 'ai summary'] },
      { title: 'Analytics trends', href: '/analytics/trends', icon: LineChart, permission: 'analytics:view', keywords: ['history', 'snapshot', 'over time', 'trend', 'export analytics'] },
      { title: 'Campus comparison', href: '/analytics/campuses', icon: Building2, permission: 'analytics:view', keywords: ['compare campuses', 'campus performance', 'branches', 'retention', 'collections by campus'] },
      { title: 'Approvals', href: '/approvals', icon: ClipboardCheck, keywords: ['requests', 'approve', 'reject', 'purchase request', 'sign-off'] },
      { title: 'Reports', href: '/reports', icon: FileSpreadsheet, permission: 'reports:view', keywords: ['report designer', 'export', 'csv', 'custom report', 'student list'] },
      { title: 'Workflows', href: '/workflows', icon: Workflow, permission: 'workflows:view', keywords: ['approval chain', 'workflow builder', 'request types'] },
    ],
  },
  {
    title: 'Organization',
    items: [
      {
        title: 'Campuses',
        href: '/campuses',
        icon: Building2,
        permission: 'campuses:view',
        keywords: ['branches', 'schools'],
      },
      {
        title: 'Users',
        href: '/users',
        icon: Users,
        permission: 'users:view',
        keywords: ['staff', 'accounts', 'invite'],
      },
      {
        title: 'Roles & permissions',
        href: '/roles',
        icon: ShieldCheck,
        permission: 'roles:view',
        keywords: ['rbac', 'access'],
      },
      {
        title: 'Organization settings',
        href: '/settings/organization',
        icon: Settings2,
        permission: 'organization:view',
        keywords: ['profile', 'branding'],
      },
    ],
  },
  {
    title: 'Configuration',
    items: [
      {
        title: 'Master data',
        href: '/master-data',
        icon: Layers,
        permission: 'master_data:view',
        keywords: ['setup', 'lists'],
      },
    ],
  },
  {
    title: 'Compliance',
    items: [
      {
        title: 'Audit logs',
        href: '/audit-logs',
        icon: ScrollText,
        permission: 'audit_logs:view',
        keywords: ['history', 'activity'],
      },
    ],
  },
];

export interface MasterDataLink {
  key: string;
  title: string;
  description: string;
  icon: LucideIcon;
  group: 'Academic' | 'Campus' | 'People' | 'Lists';
}

export const MASTER_DATA_LINKS: MasterDataLink[] = [
  {
    key: 'academic-years',
    title: 'Academic years',
    description: 'School years and the current year',
    icon: CalendarRange,
    group: 'Academic',
  },
  {
    key: 'academic-sessions',
    title: 'Academic terms',
    description: 'Terms and semesters within each year',
    icon: CalendarDays,
    group: 'Academic',
  },
  {
    key: 'subjects',
    title: 'Subjects',
    description: 'Subject catalog shared by all campuses',
    icon: BookOpen,
    group: 'Academic',
  },
  {
    key: 'grading-scales',
    title: 'Grading scales',
    description: 'Grade bands, grade points and pass marks',
    icon: Award,
    group: 'Academic',
  },
  {
    key: 'holidays',
    title: 'Holidays',
    description: 'Organization and campus holidays',
    icon: CalendarDays,
    group: 'Academic',
  },
  {
    key: 'classes',
    title: 'Classes',
    description: 'Grade levels offered at each campus',
    icon: GraduationCap,
    group: 'Campus',
  },
  {
    key: 'sections',
    title: 'Sections',
    description: 'Sections, capacity, rooms and shifts',
    icon: Network,
    group: 'Campus',
  },
  {
    key: 'shifts',
    title: 'Shifts',
    description: 'School hours and working days',
    icon: Clock,
    group: 'Campus',
  },
  {
    key: 'periods',
    title: 'Periods',
    description: 'Lesson, break and assembly timings',
    icon: ListChecks,
    group: 'Campus',
  },
  {
    key: 'rooms',
    title: 'Rooms',
    description: 'Classrooms and laboratories',
    icon: DoorOpen,
    group: 'Campus',
  },
  {
    key: 'departments',
    title: 'Departments',
    description: 'Academic and administrative departments',
    icon: Briefcase,
    group: 'People',
  },
  {
    key: 'designations',
    title: 'Designations',
    description: 'Job titles for employees',
    icon: ClipboardList,
    group: 'People',
  },
  {
    key: 'lookups',
    title: 'Configurable lists',
    description: 'Payment methods, document categories and more',
    icon: Layers,
    group: 'Lists',
  },
];
