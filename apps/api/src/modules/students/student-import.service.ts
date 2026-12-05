import { BadRequestException, Injectable } from '@nestjs/common';
import { formatZodIssues } from '../../common/zod.js';
import {
  studentImportRowSchema,
  type StudentImportInput,
  type StudentImportRow,
} from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import { todayIso } from '../../common/dates.js';
import { fullCampusIds, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { StudentsService } from './students.service.js';

// A type alias (not an interface) so it is assignable to Prisma JSON input.
export type ImportRowError = {
  /** 1-based data row number (header excluded). */
  row: number;
  field: string | null;
  message: string;
};

const norm = (v: string) => v.trim().toLowerCase();

/**
 * Bulk student import from mapped CSV/Excel rows.
 * - Dry run validates every row and reports errors without writing anything.
 * - Commit is all-or-nothing: if any row is invalid, nothing is imported (safe rollback).
 * - Every attempt is recorded in the import history with its error report.
 */
@Injectable()
export class StudentImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
  ) {}

  async run(viewer: Viewer, input: StudentImportInput) {
    const orgId = viewer.scope.organizationId;
    if (!fullCampusIds(viewer.scope).includes(input.campusId)) {
      throw new BadRequestException('You cannot import students into this campus.');
    }
    const [year, sections, existing] = await Promise.all([
      this.prisma.academicYear.findFirst({ where: { organizationId: orgId, isCurrent: true }, select: { id: true } }),
      this.prisma.section.findMany({
        where: { organizationId: orgId, campusId: input.campusId, isActive: true },
        select: {
          id: true,
          campusId: true,
          classId: true,
          capacity: true,
          name: true,
          code: true,
          schoolClass: { select: { name: true, code: true, gradeLevel: true } },
          _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
        },
      }),
      this.prisma.student.findMany({
        where: { organizationId: orgId, deletedAt: null },
        select: { admissionNumber: true, firstName: true, lastName: true, dateOfBirth: true },
      }),
    ]);
    if (!year) throw new BadRequestException('Set a current academic year before importing students.');

    const admissionNumbers = new Set(existing.map((s) => norm(s.admissionNumber)));
    const identities = new Set(
      existing.map((s) => `${norm(s.firstName)}|${norm(s.lastName)}|${s.dateOfBirth.toISOString().slice(0, 10)}`),
    );
    const seats = new Map(sections.map((s) => [s.id, s.capacity - s._count.enrollments]));
    const errors: ImportRowError[] = [];
    const valid: { row: number; data: StudentImportRow; sectionId: string }[] = [];

    input.rows.forEach((raw, index) => {
      const rowNo = index + 1;
      const parsed = studentImportRowSchema.safeParse(
        Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined])),
      );
      if (!parsed.success) {
        for (const issue of formatZodIssues(parsed.error)) {
          errors.push({ row: rowNo, field: issue.path || null, message: issue.message });
        }
        return;
      }
      const r = parsed.data;
      const rowErrors: ImportRowError[] = [];
      const section = sections.find(
        (s) =>
          [norm(s.schoolClass.name), norm(s.schoolClass.code)].includes(norm(r.className)) &&
          [norm(s.name), norm(s.code)].includes(norm(r.sectionName)),
      );
      if (!section) rowErrors.push({ row: rowNo, field: 'sectionName', message: `No section "${r.sectionName}" in class "${r.className}" at this campus` });
      if (r.dateOfBirth >= todayIso()) rowErrors.push({ row: rowNo, field: 'dateOfBirth', message: 'Date of birth must be in the past' });
      const admissionDate = r.admissionDate ?? todayIso();
      if (r.dateOfBirth >= admissionDate) rowErrors.push({ row: rowNo, field: 'admissionDate', message: 'Admission date must be after the date of birth' });
      if (r.admissionNumber) {
        if (admissionNumbers.has(norm(r.admissionNumber))) {
          rowErrors.push({ row: rowNo, field: 'admissionNumber', message: `Admission number ${r.admissionNumber} already exists` });
        }
      }
      const identity = `${norm(r.firstName)}|${norm(r.lastName)}|${r.dateOfBirth}`;
      if (identities.has(identity)) {
        rowErrors.push({ row: rowNo, field: null, message: `Possible duplicate: ${r.firstName} ${r.lastName} born ${r.dateOfBirth} already exists` });
      }
      if (section && rowErrors.length === 0) {
        const left = seats.get(section.id) ?? 0;
        if (left <= 0) {
          rowErrors.push({ row: rowNo, field: 'sectionName', message: `${section.schoolClass.name} ${section.name} has no free seats` });
        } else {
          seats.set(section.id, left - 1);
        }
      }
      if (rowErrors.length) {
        errors.push(...rowErrors);
        return;
      }
      // Reserve identifiers so duplicates inside the same file are caught too.
      if (r.admissionNumber) admissionNumbers.add(norm(r.admissionNumber));
      identities.add(identity);
      valid.push({ row: rowNo, data: { ...r, admissionDate }, sectionId: section!.id });
    });

    const failedRows = new Set(errors.map((e) => e.row)).size;
    const summary = {
      totalRows: input.rows.length,
      validRows: valid.length,
      failedRows,
      errors: errors.slice(0, 1000),
      preview: valid.slice(0, 20).map((v) => ({ row: v.row, ...v.data })),
    };
    if (input.dryRun) return { ...summary, dryRun: true, imported: 0, jobId: null };

    if (errors.length) {
      const job = await this.prisma.importJob.create({
        data: {
          organizationId: orgId,
          campusId: input.campusId,
          type: 'students',
          fileName: input.fileName,
          totalRows: input.rows.length,
          importedRows: 0,
          failedRows,
          status: 'FAILED',
          errors: summary.errors,
          createdById: viewer.userId,
        },
        select: { id: true },
      });
      return { ...summary, dryRun: false, imported: 0, jobId: job.id };
    }

    const job = await this.prisma.$transaction(
      async (tx) => {
        for (const v of valid) {
          const section = sections.find((s) => s.id === v.sectionId)!;
          const r = v.data;
          await this.students.createInTx(
            tx,
            orgId,
            {
              firstName: r.firstName,
              lastName: r.lastName,
              gender: r.gender,
              dateOfBirth: r.dateOfBirth,
              admissionDate: r.admissionDate!,
              admissionNumber: r.admissionNumber,
              rollNumber: r.rollNumber,
              email: r.email,
              phone: r.phone,
              nationalId: null,
              nationality: null,
              religion: null,
              admissionCategoryId: null,
              previousSchool: null,
              address: { line1: null, line2: null, city: r.city, state: null, postalCode: null, country: null },
              guardians: [
                {
                  relationship: r.guardianRelationship,
                  isPrimary: true,
                  isEmergencyContact: true,
                  canPickUp: true,
                  receivesCommunication: true,
                  guardian: {
                    firstName: r.guardianFirstName,
                    lastName: r.guardianLastName,
                    phone: r.guardianPhone,
                    alternatePhone: null,
                    email: r.guardianEmail,
                    nationalId: null,
                    occupation: null,
                    address: { line1: null, line2: null, city: r.city, state: null, postalCode: null, country: null },
                  },
                },
              ],
            },
            section,
            year.id,
          );
        }
        const created = await tx.importJob.create({
          data: {
            organizationId: orgId,
            campusId: input.campusId,
            type: 'students',
            fileName: input.fileName,
            totalRows: input.rows.length,
            importedRows: valid.length,
            failedRows: 0,
            status: 'COMPLETED',
            createdById: viewer.userId,
          },
          select: { id: true },
        });
        await this.audit.record(
          {
            action: 'IMPORT',
            module: 'students',
            entityType: 'ImportJob',
            entityId: created.id,
            campusId: input.campusId,
            summary: `Imported ${valid.length} students from ${input.fileName}`,
          },
          tx,
        );
        return created;
      },
      { timeout: 180_000, maxWait: 10_000 },
    );
    return { ...summary, dryRun: false, imported: valid.length, jobId: job.id };
  }

  async history(viewer: Viewer) {
    return this.prisma.importJob.findMany({
      where: {
        organizationId: viewer.scope.organizationId,
        type: 'students',
        campusId: { in: [...viewer.scope.campusIds] },
      },
      select: {
        id: true,
        fileName: true,
        totalRows: true,
        importedRows: true,
        failedRows: true,
        status: true,
        errors: true,
        createdAt: true,
        createdBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}

