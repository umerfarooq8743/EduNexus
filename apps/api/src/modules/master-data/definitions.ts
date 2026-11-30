import { BadRequestException } from '@nestjs/common';
import {
  academicSessionListQuerySchema,
  campusListQuerySchema,
  createAcademicSessionSchema,
  createAcademicYearSchema,
  createDepartmentSchema,
  createDesignationSchema,
  createGradingScaleSchema,
  createHolidaySchema,
  createLookupSchema,
  createPeriodSchema,
  createRoomSchema,
  createSchoolClassSchema,
  createSectionSchema,
  createShiftSchema,
  createSubjectSchema,
  listQuerySchema,
  lookupListQuerySchema,
  periodListQuerySchema,
  sectionListQuerySchema,
  updateAcademicSessionSchema,
  updateAcademicYearSchema,
  updateDepartmentSchema,
  updateDesignationSchema,
  updateGradingScaleSchema,
  updateHolidaySchema,
  updateLookupSchema,
  updatePeriodSchema,
  updateRoomSchema,
  updateSchoolClassSchema,
  updateSectionSchema,
  updateShiftSchema,
  updateSubjectSchema,
  type CampusListQuery,
  type CreateAcademicSessionInput,
  type CreateAcademicYearInput,
  type CreateGradingScaleInput,
  type CreateHolidayInput,
  type CreatePeriodInput,
  type CreateRoomInput,
  type CreateSectionInput,
  type AcademicSessionListQuery,
  type LookupListQuery,
  type PeriodListQuery,
  type SectionListQuery,
  type UpdateAcademicSessionInput,
  type UpdateAcademicYearInput,
  type UpdateGradingScaleInput,
  type UpdateHolidayInput,
  type UpdatePeriodInput,
  type UpdateRoomInput,
  type UpdateSectionInput,
} from '@school/validation';
import type { Tx } from '../../database/prisma.service.js';
import { fromDateOnly, minutesOf, rangesOverlap, toDateOnly } from '../../common/dates.js';
import type { CrudContext, CrudDefinition, Delegate, Row } from './crud.js';

// ── helpers ──────────────────────────────────────────────────────────────────

const asDelegate = (d: unknown): Delegate => d as Delegate;

const decimalToNumber = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number((v as { toString(): string }).toString());

/** Format DATE columns as YYYY-MM-DD and decimals as numbers for API consumers. */
function presentDates(row: Row, fields: string[]): Row {
  const out: Row = { ...row };
  for (const f of fields) {
    if (out[f] instanceof Date) out[f] = fromDateOnly(out[f]);
  }
  return out;
}

function assertDateOrder(start: string, end: string) {
  if (end < start) throw new BadRequestException('End date must be on or after the start date.');
}

function assertTimeOrder(start: string, end: string) {
  if (end <= start) throw new BadRequestException('End time must be after the start time.');
}

function dateOnlyFields<T extends Record<string, unknown>>(
  input: T,
  fields: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const f of fields) {
    if (typeof out[f] === 'string') out[f] = toDateOnly(out[f]);
  }
  return out;
}

async function assertInOrg(
  tx: Tx,
  model: 'department' | 'academicYear',
  id: string | null | undefined,
  organizationId: string,
  label: string,
) {
  if (!id) return;
  const found =
    model === 'department'
      ? await tx.department.count({ where: { id, organizationId } })
      : await tx.academicYear.count({ where: { id, organizationId } });
  if (!found) throw new BadRequestException(`${label} does not exist.`);
}

const isoDate = (v: unknown) => (v instanceof Date ? fromDateOnly(v) : String(v));

// ── Academic years ───────────────────────────────────────────────────────────

async function clearCurrentYear(tx: Tx, organizationId: string, exceptId?: string) {
  await tx.academicYear.updateMany({
    where: { organizationId, isCurrent: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { isCurrent: false },
  });
}

export const academicYears: CrudDefinition = {
  path: 'academic-years',
  entityType: 'AcademicYear',
  label: 'Academic year',
  delegate: (db) => asDelegate(db.academicYear),
  campusMode: 'none',
  createSchema: createAcademicYearSchema,
  updateSchema: updateAcademicYearSchema,
  listSchema: listQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code', 'startDate', 'endDate'],
  defaultSort: [{ startDate: 'desc' }],
  include: { _count: { select: { sessions: true } } },
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as CreateAcademicYearInput;
    if (input.isCurrent) await clearCurrentYear(tx, scope.organizationId);
    return dateOnlyFields(input, ['startDate', 'endDate']);
  },
  async prepareUpdate(raw, existing, { tx, scope }) {
    const input = raw as UpdateAcademicYearInput;
    assertDateOrder(
      input.startDate ?? isoDate(existing['startDate']),
      input.endDate ?? isoDate(existing['endDate']),
    );
    if (input.isCurrent === true) await clearCurrentYear(tx, scope.organizationId, existing.id);
    if (input.isCurrent === true && existing['isActive'] === false) {
      throw new BadRequestException('Activate the academic year before making it current.');
    }
    return dateOnlyFields(input, ['startDate', 'endDate']);
  },
  present: (row) => presentDates(row, ['startDate', 'endDate']),
};

// ── Academic sessions (terms) ────────────────────────────────────────────────

async function assertWithinYear(
  tx: Tx,
  yearId: string,
  organizationId: string,
  start: string,
  end: string,
) {
  const year = await tx.academicYear.findFirst({
    where: { id: yearId, organizationId },
    select: { startDate: true, endDate: true },
  });
  if (!year) throw new BadRequestException('Academic year does not exist.');
  if (start < fromDateOnly(year.startDate) || end > fromDateOnly(year.endDate)) {
    throw new BadRequestException(
      `Term dates must fall within the academic year (${fromDateOnly(year.startDate)} to ${fromDateOnly(year.endDate)}).`,
    );
  }
}

export const academicSessions: CrudDefinition = {
  path: 'academic-sessions',
  entityType: 'AcademicSession',
  label: 'Academic term',
  delegate: (db) => asDelegate(db.academicSession),
  campusMode: 'none',
  createSchema: createAcademicSessionSchema,
  updateSchema: updateAcademicSessionSchema,
  listSchema: academicSessionListQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'startDate', 'sortOrder'],
  defaultSort: [{ startDate: 'asc' }, { sortOrder: 'asc' }],
  include: { academicYear: { select: { id: true, name: true } } },
  listWhere: (q) =>
    (q as AcademicSessionListQuery).academicYearId
      ? { academicYearId: (q as AcademicSessionListQuery).academicYearId }
      : {},
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as CreateAcademicSessionInput;
    await assertWithinYear(
      tx,
      input.academicYearId,
      scope.organizationId,
      input.startDate,
      input.endDate,
    );
    return dateOnlyFields(input, ['startDate', 'endDate']);
  },
  async prepareUpdate(raw, existing, { tx, scope }) {
    const input = raw as UpdateAcademicSessionInput;
    const start = input.startDate ?? isoDate(existing['startDate']);
    const end = input.endDate ?? isoDate(existing['endDate']);
    assertDateOrder(start, end);
    await assertWithinYear(
      tx,
      existing['academicYearId'] as string,
      scope.organizationId,
      start,
      end,
    );
    return dateOnlyFields(input, ['startDate', 'endDate']);
  },
  present: (row) => presentDates(row, ['startDate', 'endDate']),
};

// ── Classes ──────────────────────────────────────────────────────────────────

const campusFilter = (q: unknown) =>
  (q as CampusListQuery).campusId ? { campusId: (q as CampusListQuery).campusId } : {};

export const classes: CrudDefinition = {
  path: 'classes',
  entityType: 'SchoolClass',
  label: 'Class',
  delegate: (db) => asDelegate(db.schoolClass),
  campusMode: 'required',
  createSchema: createSchoolClassSchema,
  updateSchema: updateSchoolClassSchema,
  listSchema: campusListQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code', 'gradeLevel', 'sortOrder'],
  defaultSort: [{ gradeLevel: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
  include: {
    campus: { select: { id: true, name: true, code: true } },
    _count: { select: { sections: true } },
  },
  listWhere: campusFilter,
  prepareCreate: (input) => Promise.resolve({ ...(input as Record<string, unknown>) }),
  prepareUpdate: (input) => Promise.resolve({ ...(input as Record<string, unknown>) }),
};

// ── Sections ─────────────────────────────────────────────────────────────────

async function assertCampusResource(
  tx: Tx,
  kind: 'room' | 'shift',
  id: string | null | undefined,
  campusId: string,
) {
  if (!id) return;
  const count =
    kind === 'room'
      ? await tx.room.count({ where: { id, campusId } })
      : await tx.shift.count({ where: { id, campusId } });
  if (!count) throw new BadRequestException(`The selected ${kind} does not belong to this campus.`);
}

export const sections: CrudDefinition = {
  path: 'sections',
  entityType: 'Section',
  label: 'Section',
  delegate: (db) => asDelegate(db.section),
  campusMode: 'required',
  createSchema: createSectionSchema,
  updateSchema: updateSectionSchema,
  listSchema: sectionListQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code', 'capacity'],
  defaultSort: [{ name: 'asc' }],
  include: {
    schoolClass: { select: { id: true, name: true, code: true } },
    campus: { select: { id: true, name: true } },
    room: { select: { id: true, name: true } },
    shift: { select: { id: true, name: true } },
  },
  listWhere: (q) => {
    const query = q as SectionListQuery;
    return {
      ...(query.campusId ? { campusId: query.campusId } : {}),
      ...(query.classId ? { classId: query.classId } : {}),
    };
  },
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as CreateSectionInput;
    const schoolClass = await tx.schoolClass.findFirst({
      where: { id: input.classId, organizationId: scope.organizationId },
      select: { campusId: true },
    });
    if (!schoolClass) throw new BadRequestException('Class does not exist.');
    await assertCampusResource(tx, 'room', input.roomId, schoolClass.campusId);
    await assertCampusResource(tx, 'shift', input.shiftId, schoolClass.campusId);
    return { ...input, campusId: schoolClass.campusId };
  },
  async prepareUpdate(raw, existing, { tx }) {
    const input = raw as UpdateSectionInput;
    await assertCampusResource(tx, 'room', input.roomId, existing['campusId'] as string);
    await assertCampusResource(tx, 'shift', input.shiftId, existing['campusId'] as string);
    return { ...input };
  },
};

// ── Subjects, departments, designations ──────────────────────────────────────

export const subjects: CrudDefinition = {
  path: 'subjects',
  entityType: 'Subject',
  label: 'Subject',
  delegate: (db) => asDelegate(db.subject),
  campusMode: 'none',
  createSchema: createSubjectSchema,
  updateSchema: updateSubjectSchema,
  listSchema: listQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code', 'type'],
  defaultSort: [{ name: 'asc' }],
  include: { department: { select: { id: true, name: true } } },
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as { departmentId: string | null };
    await assertInOrg(tx, 'department', input.departmentId, scope.organizationId, 'Department');
    return { ...(raw as Record<string, unknown>) };
  },
  async prepareUpdate(raw, _existing, { tx, scope }) {
    const input = raw as { departmentId?: string | null };
    await assertInOrg(tx, 'department', input.departmentId, scope.organizationId, 'Department');
    return { ...(raw as Record<string, unknown>) };
  },
};

export const departments: CrudDefinition = {
  path: 'departments',
  entityType: 'Department',
  label: 'Department',
  delegate: (db) => asDelegate(db.department),
  campusMode: 'none',
  createSchema: createDepartmentSchema,
  updateSchema: updateDepartmentSchema,
  listSchema: listQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code'],
  defaultSort: [{ name: 'asc' }],
  include: { _count: { select: { subjects: true, designations: true } } },
  prepareCreate: (input) => Promise.resolve({ ...(input as Record<string, unknown>) }),
  prepareUpdate: (input) => Promise.resolve({ ...(input as Record<string, unknown>) }),
};

export const designations: CrudDefinition = {
  path: 'designations',
  entityType: 'Designation',
  label: 'Designation',
  delegate: (db) => asDelegate(db.designation),
  campusMode: 'none',
  createSchema: createDesignationSchema,
  updateSchema: updateDesignationSchema,
  listSchema: listQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'code'],
  defaultSort: [{ name: 'asc' }],
  include: { department: { select: { id: true, name: true } } },
  async prepareCreate(raw, { tx, scope }) {
    await assertInOrg(
      tx,
      'department',
      (raw as { departmentId: string | null }).departmentId,
      scope.organizationId,
      'Department',
    );
    return { ...(raw as Record<string, unknown>) };
  },
  async prepareUpdate(raw, _existing, { tx, scope }) {
    await assertInOrg(
      tx,
      'department',
      (raw as { departmentId?: string | null }).departmentId,
      scope.organizationId,
      'Department',
    );
    return { ...(raw as Record<string, unknown>) };
  },
};

// ── Holidays ─────────────────────────────────────────────────────────────────

export const holidays: CrudDefinition = {
  path: 'holidays',
  entityType: 'Holiday',
  label: 'Holiday',
  delegate: (db) => asDelegate(db.holiday),
  campusMode: 'optional',
  createSchema: createHolidaySchema,
  updateSchema: updateHolidaySchema,
  listSchema: campusListQuerySchema,
  searchFields: ['name'],
  sortFields: ['name', 'startDate', 'type'],
  defaultSort: [{ startDate: 'asc' }],
  include: { campus: { select: { id: true, name: true } } },
  listWhere: campusFilter,
  prepareCreate: (raw) =>
    Promise.resolve(dateOnlyFields(raw as CreateHolidayInput, ['startDate', 'endDate'])),
  prepareUpdate(raw, existing) {
    const input = raw as UpdateHolidayInput;
    assertDateOrder(
      input.startDate ?? isoDate(existing['startDate']),
      input.endDate ?? isoDate(existing['endDate']),
    );
    return Promise.resolve(dateOnlyFields(input, ['startDate', 'endDate']));
  },
  present: (row) => presentDates(row, ['startDate', 'endDate']),
};

// ── Shifts & periods ─────────────────────────────────────────────────────────

export const shifts: CrudDefinition = {
  path: 'shifts',
  entityType: 'Shift',
  label: 'Shift',
  delegate: (db) => asDelegate(db.shift),
  campusMode: 'required',
  createSchema: createShiftSchema,
  updateSchema: updateShiftSchema,
  listSchema: campusListQuerySchema,
  searchFields: ['name', 'code'],
  sortFields: ['name', 'startTime'],
  defaultSort: [{ startTime: 'asc' }],
  include: { campus: { select: { id: true, name: true } }, _count: { select: { periods: true } } },
  listWhere: campusFilter,
  prepareCreate: (input) => Promise.resolve({ ...(input as Record<string, unknown>) }),
  async prepareUpdate(raw, existing, { tx }) {
    const input = raw as { startTime?: string; endTime?: string };
    const start = input.startTime ?? (existing['startTime'] as string);
    const end = input.endTime ?? (existing['endTime'] as string);
    assertTimeOrder(start, end);
    const outside = await tx.periodDefinition.count({
      where: { shiftId: existing.id, OR: [{ startTime: { lt: start } }, { endTime: { gt: end } }] },
    });
    if (outside)
      throw new BadRequestException(
        'Some periods fall outside the new shift hours. Adjust them first.',
      );
    return { ...(raw as Record<string, unknown>) };
  },
};

/** A period must sit inside its shift and must not overlap another period of the same shift. */
export async function assertPeriodFits(
  tx: Tx,
  shift: { id: string; startTime: string; endTime: string },
  start: string,
  end: string,
  exceptId?: string,
) {
  assertTimeOrder(start, end);
  if (start < shift.startTime || end > shift.endTime) {
    throw new BadRequestException(
      `Period must be within the shift hours (${shift.startTime}–${shift.endTime}).`,
    );
  }
  const siblings = await tx.periodDefinition.findMany({
    where: { shiftId: shift.id, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true, startTime: true, endTime: true },
  });
  const clash = siblings.find((p) =>
    rangesOverlap(minutesOf(start), minutesOf(end), minutesOf(p.startTime), minutesOf(p.endTime)),
  );
  if (clash)
    throw new BadRequestException(
      `Period overlaps with "${clash.name}" (${clash.startTime}–${clash.endTime}).`,
    );
}

export const periods: CrudDefinition = {
  path: 'periods',
  entityType: 'PeriodDefinition',
  label: 'Period',
  delegate: (db) => asDelegate(db.periodDefinition),
  campusMode: 'required',
  createSchema: createPeriodSchema,
  updateSchema: updatePeriodSchema,
  listSchema: periodListQuerySchema,
  searchFields: ['name'],
  sortFields: ['sortOrder', 'startTime', 'name'],
  defaultSort: [{ startTime: 'asc' }],
  include: { shift: { select: { id: true, name: true } } },
  listWhere: (q) =>
    (q as PeriodListQuery).shiftId ? { shiftId: (q as PeriodListQuery).shiftId } : {},
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as CreatePeriodInput;
    const shift = await tx.shift.findFirst({
      where: { id: input.shiftId, organizationId: scope.organizationId },
      select: { id: true, campusId: true, startTime: true, endTime: true },
    });
    if (!shift) throw new BadRequestException('Shift does not exist.');
    await assertPeriodFits(tx, shift, input.startTime, input.endTime);
    return { ...input, campusId: shift.campusId };
  },
  async prepareUpdate(raw, existing, { tx }) {
    const input = raw as UpdatePeriodInput;
    const shift = await tx.shift.findUniqueOrThrow({
      where: { id: existing['shiftId'] as string },
      select: { id: true, startTime: true, endTime: true },
    });
    await assertPeriodFits(
      tx,
      shift,
      input.startTime ?? (existing['startTime'] as string),
      input.endTime ?? (existing['endTime'] as string),
      existing.id,
    );
    return { ...input };
  },
};

// ── Rooms ────────────────────────────────────────────────────────────────────

async function assertRoomCategory(
  tx: Tx,
  categoryId: string | null | undefined,
  organizationId: string,
) {
  if (!categoryId) return;
  const ok = await tx.lookup.count({
    where: { id: categoryId, organizationId, type: 'ROOM_CATEGORY' },
  });
  if (!ok) throw new BadRequestException('Room category does not exist.');
}

export const rooms: CrudDefinition = {
  path: 'rooms',
  entityType: 'Room',
  label: 'Room',
  delegate: (db) => asDelegate(db.room),
  campusMode: 'required',
  createSchema: createRoomSchema,
  updateSchema: updateRoomSchema,
  listSchema: campusListQuerySchema,
  searchFields: ['name', 'code', 'building'],
  sortFields: ['name', 'code', 'capacity'],
  defaultSort: [{ name: 'asc' }],
  include: {
    campus: { select: { id: true, name: true } },
    category: { select: { id: true, label: true } },
  },
  listWhere: campusFilter,
  async prepareCreate(raw, { tx, scope }) {
    const input = raw as CreateRoomInput;
    await assertRoomCategory(tx, input.categoryId, scope.organizationId);
    return { ...input };
  },
  async prepareUpdate(raw, _existing, { tx, scope }) {
    const input = raw as UpdateRoomInput;
    await assertRoomCategory(tx, input.categoryId, scope.organizationId);
    return { ...input };
  },
};

// ── Grading scales ───────────────────────────────────────────────────────────

async function clearDefaultScale(tx: Tx, organizationId: string, exceptId?: string) {
  await tx.gradingScale.updateMany({
    where: { organizationId, isDefault: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { isDefault: false },
  });
}

async function replaceBands(tx: Tx, scaleId: string, bands: CreateGradingScaleInput['bands']) {
  await tx.gradeBand.deleteMany({ where: { gradingScaleId: scaleId } });
  const sorted = [...bands].sort((a, b) => b.minPercent - a.minPercent);
  await tx.gradeBand.createMany({
    data: sorted.map((b, i) => ({
      gradingScaleId: scaleId,
      grade: b.grade,
      minPercent: b.minPercent,
      maxPercent: b.maxPercent,
      gradePoint: b.gradePoint,
      remark: b.remark,
      isPassing: b.isPassing,
      sortOrder: i,
    })),
  });
}

export const gradingScales: CrudDefinition = {
  path: 'grading-scales',
  entityType: 'GradingScale',
  label: 'Grading scale',
  delegate: (db) => asDelegate(db.gradingScale),
  campusMode: 'none',
  createSchema: createGradingScaleSchema,
  updateSchema: updateGradingScaleSchema,
  listSchema: listQuerySchema,
  searchFields: ['name'],
  sortFields: ['name'],
  defaultSort: [{ isDefault: 'desc' }, { name: 'asc' }],
  include: { bands: { orderBy: { sortOrder: 'asc' } } },
  async prepareCreate(raw, { tx, scope }) {
    const { bands: _bands, ...input } = raw as CreateGradingScaleInput;
    if (input.isDefault) await clearDefaultScale(tx, scope.organizationId);
    return input;
  },
  async prepareUpdate(raw, existing, { tx, scope }) {
    const { bands: _bands, ...input } = raw as UpdateGradingScaleInput;
    if (input.isDefault === true) await clearDefaultScale(tx, scope.organizationId, existing.id);
    return input;
  },
  async afterWrite(row, raw, ctx: CrudContext) {
    const bands = (raw as Partial<CreateGradingScaleInput>).bands;
    if (bands) await replaceBands(ctx.tx, row.id, bands);
  },
  present: (row) => ({
    ...row,
    passingPercent: decimalToNumber(row['passingPercent']),
    bands: ((row['bands'] as Row[] | undefined) ?? []).map((b) => ({
      ...b,
      minPercent: decimalToNumber(b['minPercent']),
      maxPercent: decimalToNumber(b['maxPercent']),
      gradePoint: decimalToNumber(b['gradePoint']),
    })),
  }),
};

// ── Lookups ──────────────────────────────────────────────────────────────────

export const lookups: CrudDefinition = {
  path: 'lookups',
  entityType: 'Lookup',
  label: 'Lookup value',
  delegate: (db) => asDelegate(db.lookup),
  campusMode: 'none',
  createSchema: createLookupSchema,
  updateSchema: updateLookupSchema,
  listSchema: lookupListQuerySchema,
  searchFields: ['label', 'code'],
  sortFields: ['label', 'code', 'sortOrder', 'type'],
  defaultSort: [{ type: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }],
  listWhere: (q) => ((q as LookupListQuery).type ? { type: (q as LookupListQuery).type } : {}),
  prepareCreate: (input) =>
    Promise.resolve({ ...(input as Record<string, unknown>), isSystem: false }),
  prepareUpdate(raw, existing) {
    const input = raw as { code?: string };
    if (existing['isSystem'] === true && input.code && input.code !== existing['code']) {
      throw new BadRequestException('The code of a built-in value cannot be changed.');
    }
    return Promise.resolve({ ...(raw as Record<string, unknown>) });
  },
};

export const MASTER_DATA_DEFINITIONS: CrudDefinition[] = [
  academicYears,
  academicSessions,
  classes,
  sections,
  subjects,
  departments,
  designations,
  holidays,
  shifts,
  periods,
  rooms,
  gradingScales,
  lookups,
];
