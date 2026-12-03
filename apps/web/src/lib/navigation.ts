import type { LucideIcon } from 'lucide-react';
import {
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
  CalendarDays,
  ListChecks,
  Network,
  UserRoundPlus,
  Contact,
  CalendarCheck,
  School,
  TrendingUp,
} from 'lucide-react';
import type { PermissionKey } from '@school/shared';

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Shown only if the user holds this permission somewhere. */
  permission?: PermissionKey;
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
        title: 'Promotions',
        href: '/students/promotions',
        icon: TrendingUp,
        permission: 'promotions:create',
        keywords: ['promote', 'year end', 'next class', 'repeat'],
      },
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
