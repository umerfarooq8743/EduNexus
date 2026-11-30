import type { z } from 'zod';
import {
  HOLIDAY_TYPES,
  HOLIDAY_TYPE_LABELS,
  LOOKUP_TYPES,
  LOOKUP_TYPE_LABELS,
  PERIOD_KINDS,
  PERIOD_KIND_LABELS,
  SUBJECT_TYPES,
  SUBJECT_TYPE_LABELS,
  type WEEKDAYS,
  WEEKDAY_LABELS,
} from '@school/shared';
import * as v from '@school/validation';
import { Badge } from '@school/ui/display';
import { formatDate } from '@/lib/format';
import type { AppColumnDef } from '@/components/data-table';

export type Row = { id: string; isActive?: boolean } & Record<string, unknown>;

export type FieldSpec =
  | {
      name: string;
      label: string;
      type: 'text' | 'textarea' | 'date' | 'time' | 'color';
      required?: boolean;
      hint?: string;
      createOnly?: boolean;
      span?: 2;
      placeholder?: string;
    }
  | {
      name: string;
      label: string;
      type: 'number';
      required?: boolean;
      hint?: string;
      createOnly?: boolean;
      span?: 2;
      min?: number;
      max?: number;
      step?: number;
    }
  | { name: string; label: string; type: 'switch'; hint?: string; createOnly?: boolean; span?: 2 }
  | {
      name: string;
      label: string;
      type: 'select';
      options: { value: string; label: string }[];
      required?: boolean;
      hint?: string;
      createOnly?: boolean;
      span?: 2;
    }
  | {
      name: string;
      label: string;
      type: 'relation';
      endpoint: string;
      labelKey: string;
      params?: Record<string, string>;
      required?: boolean;
      hint?: string;
      createOnly?: boolean;
      span?: 2;
      emptyLabel?: string;
    }
  | {
      name: string;
      label: string;
      type: 'campus';
      required?: boolean;
      allowAll?: boolean;
      hint?: string;
      createOnly?: boolean;
      span?: 2;
    }
  | { name: string; label: string; type: 'weekdays'; hint?: string; createOnly?: boolean; span?: 2 }
  | { name: string; label: string; type: 'bands'; hint?: string; createOnly?: boolean; span?: 2 };

export interface EntityConfig {
  key: string;
  title: string;
  singular: string;
  description: string;
  /** Campus-level records can be managed by campus administrators. */
  level: 'organization' | 'campus';
  createSchema: z.ZodType;
  updateSchema: z.ZodType;
  fields: FieldSpec[];
  defaults: Record<string, unknown>;
  columns: AppColumnDef<Row>[];
  /** Extra list filters shown in the toolbar. */
  filters?: ('campus' | 'lookupType' | 'class' | 'shift' | 'academicYear')[];
  dialogWidth?: 'md' | 'lg' | 'xl';
}

const opts = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

const text = (key: string, header: string, sortable = true): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => r[key],
  header,
  cell: (c) => {
    const v = c.getValue();
    return (
      <span className="font-medium">
        {typeof v === 'string' || typeof v === 'number' ? v : '—'}
      </span>
    );
  },
  meta: sortable ? { sortField: key, label: header } : { label: header },
});
const plain = (key: string, header: string, sortable = false): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => r[key],
  header,
  cell: (c) => (
    <span className="text-muted-foreground">
      {c.getValue() === null || c.getValue() === undefined || c.getValue() === ''
        ? '—'
        : String(c.getValue())}
    </span>
  ),
  meta: sortable ? { sortField: key, label: header } : { label: header },
});
const code = (key = 'code'): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => r[key],
  header: 'Code',
  cell: (c) => (
    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{String(c.getValue())}</code>
  ),
  meta: { sortField: key, label: 'Code' },
});
const date = (key: string, header: string): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => r[key],
  header,
  cell: (c) => <span className="tabular-nums">{formatDate(c.getValue() as string)}</span>,
  meta: { sortField: key, label: header },
});
const nested = (key: string, path: string, header: string, fallback = '—'): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => (r[key] as Record<string, unknown> | null)?.[path],
  header,
  cell: (c) => <span>{(c.getValue() as string | undefined) ?? fallback}</span>,
  meta: { label: header },
});
const labelled = <T extends string>(
  key: string,
  header: string,
  labels: Record<T, string>,
): AppColumnDef<Row> => ({
  id: key,
  accessorFn: (r) => r[key],
  header,
  cell: (c) => <Badge variant="secondary">{labels[c.getValue() as T] ?? '—'}</Badge>,
  meta: { sortField: key, label: header },
});
const count = (key: string, header: string): AppColumnDef<Row> => ({
  id: `count_${key}`,
  accessorFn: (r) => (r['_count'] as Record<string, number> | undefined)?.[key] ?? 0,
  header,
  cell: (c) => <span className="tabular-nums text-muted-foreground">{c.getValue() as number}</span>,
  meta: { label: header, className: 'text-right' },
});

const campusField = (allowAll = false): FieldSpec => ({
  name: 'campusId',
  label: 'Campus',
  type: 'campus',
  required: !allowAll,
  allowAll,
  createOnly: !allowAll,
});

export const ENTITY_CONFIGS: Record<string, EntityConfig> = {
  'academic-years': {
    key: 'academic-years',
    title: 'Academic years',
    singular: 'academic year',
    description:
      'School years used across admissions, attendance, examinations and fees. Only one year can be current.',
    level: 'organization',
    createSchema: v.createAcademicYearSchema,
    updateSchema: v.updateAcademicYearSchema,
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, placeholder: '2026–27' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'AY2627' },
      { name: 'startDate', label: 'Start date', type: 'date', required: true },
      { name: 'endDate', label: 'End date', type: 'date', required: true },
      {
        name: 'isCurrent',
        label: 'Current academic year',
        type: 'switch',
        hint: 'Marking this year current un-marks the previous one.',
        span: 2,
      },
    ],
    defaults: { name: '', code: '', startDate: '', endDate: '', isCurrent: false },
    columns: [
      text('name', 'Name'),
      code(),
      date('startDate', 'Starts'),
      date('endDate', 'Ends'),
      {
        id: 'isCurrent',
        accessorFn: (r) => r['isCurrent'],
        header: 'Status',
        cell: (c) =>
          c.getValue() ? (
            <Badge variant="success" dot>
              Current
            </Badge>
          ) : null,
        meta: { label: 'Current' },
      },
      count('sessions', 'Terms'),
    ],
  },
  'academic-sessions': {
    key: 'academic-sessions',
    title: 'Academic terms',
    singular: 'term',
    description: 'Terms or semesters within an academic year. Dates must fall inside the year.',
    level: 'organization',
    createSchema: v.createAcademicSessionSchema,
    updateSchema: v.updateAcademicSessionSchema,
    fields: [
      {
        name: 'academicYearId',
        label: 'Academic year',
        type: 'relation',
        endpoint: '/master-data/academic-years',
        labelKey: 'name',
        required: true,
        createOnly: true,
        span: 2,
      },
      { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Term 1' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'T1' },
      { name: 'startDate', label: 'Start date', type: 'date', required: true },
      { name: 'endDate', label: 'End date', type: 'date', required: true },
      { name: 'sortOrder', label: 'Display order', type: 'number', min: 0 },
    ],
    defaults: { academicYearId: '', name: '', code: '', startDate: '', endDate: '', sortOrder: 0 },
    columns: [
      text('name', 'Name'),
      code(),
      nested('academicYear', 'name', 'Academic year'),
      date('startDate', 'Starts'),
      date('endDate', 'Ends'),
    ],
    filters: ['academicYear'],
  },
  subjects: {
    key: 'subjects',
    title: 'Subjects',
    singular: 'subject',
    description: 'The subject catalog shared by every campus.',
    level: 'organization',
    createSchema: v.createSubjectSchema,
    updateSchema: v.updateSubjectSchema,
    fields: [
      { name: 'name', label: 'Subject name', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      {
        name: 'type',
        label: 'Type',
        type: 'select',
        options: opts(SUBJECT_TYPES, SUBJECT_TYPE_LABELS),
        required: true,
      },
      {
        name: 'departmentId',
        label: 'Department',
        type: 'relation',
        endpoint: '/master-data/departments',
        labelKey: 'name',
        emptyLabel: 'No department',
      },
      { name: 'color', label: 'Colour', type: 'color', hint: 'Used in timetables and charts.' },
      { name: 'requiresLab', label: 'Requires a laboratory', type: 'switch' },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
    ],
    defaults: {
      name: '',
      code: '',
      type: 'CORE',
      departmentId: '',
      color: '#4F46E5',
      requiresLab: false,
      description: '',
    },
    columns: [
      {
        id: 'name',
        accessorFn: (r) => r['name'],
        header: 'Subject',
        cell: (c) => (
          <span className="flex items-center gap-2 font-medium">
            <span
              className="size-2.5 rounded-full"
              style={{
                background: (c.row.original['color'] as string | null) ?? 'var(--muted-foreground)',
              }}
            />
            {String(c.getValue())}
          </span>
        ),
        meta: { sortField: 'name', label: 'Subject' },
      },
      code(),
      labelled('type', 'Type', SUBJECT_TYPE_LABELS),
      nested('department', 'name', 'Department'),
      {
        id: 'requiresLab',
        accessorFn: (r) => r['requiresLab'],
        header: 'Lab',
        cell: (c) => (c.getValue() ? <Badge variant="teal">Lab</Badge> : null),
        meta: { label: 'Lab' },
      },
    ],
  },
  'grading-scales': {
    key: 'grading-scales',
    title: 'Grading scales',
    singular: 'grading scale',
    description: 'Grade bands used for examinations and report cards. Bands may not overlap.',
    level: 'organization',
    createSchema: v.createGradingScaleSchema,
    updateSchema: v.updateGradingScaleSchema,
    fields: [
      { name: 'name', label: 'Scale name', type: 'text', required: true },
      {
        name: 'passingPercent',
        label: 'Passing percentage',
        type: 'number',
        min: 0,
        max: 100,
        step: 0.01,
      },
      { name: 'isDefault', label: 'Default scale', type: 'switch', span: 2 },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
      { name: 'bands', label: 'Grade bands', type: 'bands', span: 2 },
    ],
    defaults: {
      name: '',
      passingPercent: 40,
      isDefault: false,
      description: '',
      bands: [
        { grade: 'A', minPercent: 80, maxPercent: 100, gradePoint: 4, remark: '', isPassing: true },
        {
          grade: 'F',
          minPercent: 0,
          maxPercent: 39.99,
          gradePoint: 0,
          remark: '',
          isPassing: false,
        },
      ],
    },
    columns: [
      text('name', 'Name'),
      {
        id: 'passingPercent',
        accessorFn: (r) => r['passingPercent'],
        header: 'Pass mark',
        cell: (c) => `${String(c.getValue())}%`,
        meta: { label: 'Pass mark' },
      },
      {
        id: 'bands',
        accessorFn: (r) => r['bands'],
        header: 'Grades',
        cell: (c) => (
          <div className="flex flex-wrap gap-1">
            {((c.getValue() as { grade: string; isPassing: boolean }[]) ?? []).map((b) => (
              <Badge key={b.grade} variant={b.isPassing ? 'secondary' : 'destructive'}>
                {b.grade}
              </Badge>
            ))}
          </div>
        ),
        meta: { label: 'Grades' },
      },
      {
        id: 'isDefault',
        accessorFn: (r) => r['isDefault'],
        header: 'Default',
        cell: (c) =>
          c.getValue() ? (
            <Badge variant="success" dot>
              Default
            </Badge>
          ) : null,
        meta: { label: 'Default' },
      },
    ],
    dialogWidth: 'xl',
  },
  holidays: {
    key: 'holidays',
    title: 'Holidays',
    singular: 'holiday',
    description: 'Closures that apply to every campus or a single campus.',
    level: 'campus',
    createSchema: v.createHolidaySchema,
    updateSchema: v.updateHolidaySchema,
    fields: [
      { name: 'name', label: 'Holiday name', type: 'text', required: true, span: 2 },
      {
        name: 'type',
        label: 'Type',
        type: 'select',
        options: opts(HOLIDAY_TYPES, HOLIDAY_TYPE_LABELS),
        required: true,
      },
      campusField(true),
      { name: 'startDate', label: 'Start date', type: 'date', required: true },
      { name: 'endDate', label: 'End date', type: 'date', required: true },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
    ],
    defaults: {
      name: '',
      type: 'PUBLIC',
      campusId: '',
      startDate: '',
      endDate: '',
      description: '',
    },
    columns: [
      text('name', 'Holiday'),
      labelled('type', 'Type', HOLIDAY_TYPE_LABELS),
      nested('campus', 'name', 'Campus', 'All campuses'),
      date('startDate', 'From'),
      date('endDate', 'To'),
    ],
    filters: ['campus'],
  },
  classes: {
    key: 'classes',
    title: 'Classes',
    singular: 'class',
    description: 'Grade levels offered at each campus.',
    level: 'campus',
    createSchema: v.createSchoolClassSchema,
    updateSchema: v.updateSchoolClassSchema,
    fields: [
      campusField(),
      { name: 'name', label: 'Class name', type: 'text', required: true, placeholder: 'Grade 1' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'G1' },
      {
        name: 'gradeLevel',
        label: 'Grade level',
        type: 'number',
        required: true,
        min: -3,
        max: 20,
        hint: 'Used for ordering and promotion (pre-school may be negative).',
      },
      { name: 'sortOrder', label: 'Display order', type: 'number', min: 0 },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
    ],
    defaults: { campusId: '', name: '', code: '', gradeLevel: 1, sortOrder: 0, description: '' },
    columns: [
      text('name', 'Class'),
      code(),
      plain('gradeLevel', 'Grade level', true),
      nested('campus', 'name', 'Campus'),
      count('sections', 'Sections'),
    ],
    filters: ['campus'],
  },
  sections: {
    key: 'sections',
    title: 'Sections',
    singular: 'section',
    description: 'Sections within each class, with capacity, home room and shift.',
    level: 'campus',
    createSchema: v.createSectionSchema,
    updateSchema: v.updateSectionSchema,
    fields: [
      {
        name: 'classId',
        label: 'Class',
        type: 'relation',
        endpoint: '/master-data/classes',
        labelKey: 'name',
        required: true,
        createOnly: true,
        span: 2,
      },
      { name: 'name', label: 'Section name', type: 'text', required: true, placeholder: 'A' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'A' },
      { name: 'capacity', label: 'Capacity', type: 'number', min: 1, max: 500 },
      {
        name: 'roomId',
        label: 'Home room',
        type: 'relation',
        endpoint: '/master-data/rooms',
        labelKey: 'name',
        emptyLabel: 'No room',
      },
      {
        name: 'shiftId',
        label: 'Shift',
        type: 'relation',
        endpoint: '/master-data/shifts',
        labelKey: 'name',
        emptyLabel: 'No shift',
      },
    ],
    defaults: { classId: '', name: '', code: '', capacity: 40, roomId: '', shiftId: '' },
    columns: [
      {
        id: 'name',
        accessorFn: (r) => r['name'],
        header: 'Section',
        cell: (c) => (
          <span className="font-medium">
            {(c.row.original['schoolClass'] as { name: string } | undefined)?.name} –{' '}
            {String(c.getValue())}
          </span>
        ),
        meta: { sortField: 'name', label: 'Section' },
      },
      nested('campus', 'name', 'Campus'),
      plain('capacity', 'Capacity', true),
      nested('room', 'name', 'Room'),
      nested('shift', 'name', 'Shift'),
    ],
    filters: ['campus', 'class'],
  },
  shifts: {
    key: 'shifts',
    title: 'Shifts',
    singular: 'shift',
    description: 'School hours and working days for each campus.',
    level: 'campus',
    createSchema: v.createShiftSchema,
    updateSchema: v.updateShiftSchema,
    fields: [
      campusField(),
      { name: 'name', label: 'Shift name', type: 'text', required: true, placeholder: 'Morning' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'AM' },
      { name: 'startTime', label: 'Starts at', type: 'time', required: true },
      { name: 'endTime', label: 'Ends at', type: 'time', required: true },
      { name: 'workingDays', label: 'Working days', type: 'weekdays', span: 2 },
    ],
    defaults: {
      campusId: '',
      name: '',
      code: '',
      startTime: '08:00',
      endTime: '13:30',
      workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
    },
    columns: [
      text('name', 'Shift'),
      code(),
      nested('campus', 'name', 'Campus'),
      {
        id: 'hours',
        accessorFn: (r) => `${String(r['startTime'])} – ${String(r['endTime'])}`,
        header: 'Hours',
        cell: (c) => <span className="tabular-nums">{c.getValue() as string}</span>,
        meta: { label: 'Hours' },
      },
      {
        id: 'workingDays',
        accessorFn: (r) => r['workingDays'],
        header: 'Days',
        cell: (c) => (
          <span className="text-muted-foreground">
            {((c.getValue() as (typeof WEEKDAYS)[number][]) ?? [])
              .map((d) => WEEKDAY_LABELS[d].slice(0, 3))
              .join(', ')}
          </span>
        ),
        meta: { label: 'Days' },
      },
      count('periods', 'Periods'),
    ],
    filters: ['campus'],
  },
  periods: {
    key: 'periods',
    title: 'Periods',
    singular: 'period',
    description:
      'Lesson, break and assembly timings. Periods must fit inside the shift and cannot overlap.',
    level: 'campus',
    createSchema: v.createPeriodSchema,
    updateSchema: v.updatePeriodSchema,
    fields: [
      {
        name: 'shiftId',
        label: 'Shift',
        type: 'relation',
        endpoint: '/master-data/shifts',
        labelKey: 'name',
        required: true,
        createOnly: true,
        span: 2,
      },
      { name: 'name', label: 'Period name', type: 'text', required: true, placeholder: 'Period 1' },
      {
        name: 'kind',
        label: 'Kind',
        type: 'select',
        options: opts(PERIOD_KINDS, PERIOD_KIND_LABELS),
        required: true,
      },
      { name: 'startTime', label: 'Starts at', type: 'time', required: true },
      { name: 'endTime', label: 'Ends at', type: 'time', required: true },
      { name: 'sortOrder', label: 'Display order', type: 'number', min: 0 },
    ],
    defaults: { shiftId: '', name: '', kind: 'LESSON', startTime: '', endTime: '', sortOrder: 0 },
    columns: [
      text('name', 'Period'),
      labelled('kind', 'Kind', PERIOD_KIND_LABELS),
      nested('shift', 'name', 'Shift'),
      {
        id: 'startTime',
        accessorFn: (r) => `${String(r['startTime'])} – ${String(r['endTime'])}`,
        header: 'Time',
        cell: (c) => <span className="tabular-nums">{c.getValue() as string}</span>,
        meta: { sortField: 'startTime', label: 'Time' },
      },
    ],
    filters: ['shift'],
  },
  rooms: {
    key: 'rooms',
    title: 'Rooms',
    singular: 'room',
    description: 'Classrooms, laboratories and halls at each campus.',
    level: 'campus',
    createSchema: v.createRoomSchema,
    updateSchema: v.updateRoomSchema,
    fields: [
      campusField(),
      { name: 'name', label: 'Room name', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      {
        name: 'categoryId',
        label: 'Category',
        type: 'relation',
        endpoint: '/master-data/lookups',
        params: { type: 'ROOM_CATEGORY' },
        labelKey: 'label',
        emptyLabel: 'Uncategorised',
      },
      { name: 'capacity', label: 'Capacity', type: 'number', min: 1, max: 2000 },
      { name: 'building', label: 'Building', type: 'text' },
      { name: 'floor', label: 'Floor', type: 'text' },
      { name: 'isLab', label: 'Laboratory', type: 'switch', span: 2 },
    ],
    defaults: {
      campusId: '',
      name: '',
      code: '',
      categoryId: '',
      capacity: 40,
      building: '',
      floor: '',
      isLab: false,
    },
    columns: [
      text('name', 'Room'),
      code(),
      nested('campus', 'name', 'Campus'),
      nested('category', 'label', 'Category'),
      plain('capacity', 'Capacity', true),
      plain('building', 'Building'),
    ],
    filters: ['campus'],
  },
  departments: {
    key: 'departments',
    title: 'Departments',
    singular: 'department',
    description: 'Academic and administrative departments.',
    level: 'organization',
    createSchema: v.createDepartmentSchema,
    updateSchema: v.updateDepartmentSchema,
    fields: [
      { name: 'name', label: 'Department name', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
    ],
    defaults: { name: '', code: '', description: '' },
    columns: [
      text('name', 'Department'),
      code(),
      count('subjects', 'Subjects'),
      count('designations', 'Designations'),
    ],
  },
  designations: {
    key: 'designations',
    title: 'Designations',
    singular: 'designation',
    description: 'Job titles used for employees and teachers.',
    level: 'organization',
    createSchema: v.createDesignationSchema,
    updateSchema: v.updateDesignationSchema,
    fields: [
      { name: 'name', label: 'Designation', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      {
        name: 'departmentId',
        label: 'Department',
        type: 'relation',
        endpoint: '/master-data/departments',
        labelKey: 'name',
        emptyLabel: 'Any department',
        span: 2,
      },
      { name: 'isTeaching', label: 'Teaching position', type: 'switch', span: 2 },
    ],
    defaults: { name: '', code: '', departmentId: '', isTeaching: false },
    columns: [
      text('name', 'Designation'),
      code(),
      nested('department', 'name', 'Department'),
      {
        id: 'isTeaching',
        accessorFn: (r) => r['isTeaching'],
        header: 'Teaching',
        cell: (c) => (c.getValue() ? <Badge variant="violet">Teaching</Badge> : null),
        meta: { label: 'Teaching' },
      },
    ],
  },
  lookups: {
    key: 'lookups',
    title: 'Configurable lists',
    singular: 'value',
    description:
      'Values used in dropdowns across the system. Built-in values can be renamed or deactivated but not deleted.',
    level: 'organization',
    createSchema: v.createLookupSchema,
    updateSchema: v.updateLookupSchema,
    fields: [
      {
        name: 'type',
        label: 'List',
        type: 'select',
        options: opts(LOOKUP_TYPES, LOOKUP_TYPE_LABELS),
        required: true,
        createOnly: true,
        span: 2,
      },
      { name: 'label', label: 'Label', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'sortOrder', label: 'Display order', type: 'number', min: 0 },
      { name: 'description', label: 'Description', type: 'textarea', span: 2 },
    ],
    defaults: { type: 'PAYMENT_METHOD', label: '', code: '', sortOrder: 0, description: '' },
    columns: [
      text('label', 'Label'),
      code(),
      labelled('type', 'List', LOOKUP_TYPE_LABELS),
      {
        id: 'isSystem',
        accessorFn: (r) => r['isSystem'],
        header: 'Source',
        cell: (c) => (
          <Badge variant={c.getValue() ? 'muted' : 'teal'}>
            {c.getValue() ? 'Built-in' : 'Custom'}
          </Badge>
        ),
        meta: { label: 'Source' },
      },
    ],
    filters: ['lookupType'],
  },
};
