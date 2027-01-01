import { BadRequestException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { employeeName } from '@school/shared';
import type { DocumentListQuery, DocumentUploadInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { DocumentStorage, detectType, sha256 } from './document-storage.js';
import { StorageUnavailableError } from './s3-store.js';
import { ScannerUnavailableError, VirusScanner } from './virus-scanner.js';

export interface UploadedDocument {
  originalname: string;
  buffer: Buffer;
  size: number;
}

const SELECT = {
  id: true,
  campusId: true,
  title: true,
  category: true,
  fileName: true,
  mimeType: true,
  size: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
  employee: { select: { id: true, firstName: true, lastName: true, employeeNumber: true } },
  uploadedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.DocumentSelect;

/**
 * Stored files. Who sees one depends on whom it is about, on top of the documents permission:
 * - campus documents: everyone with the permission at the campus;
 * - a student's: full campus access and `students:view` (teachers limited to sections don't), and
 *   `student_medical:view` for medical ones;
 * - an employee's: full campus access and `employees:edit` (HR and administrators).
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorage,
    private readonly scanner: VirusScanner,
    private readonly audit: AuditService,
  ) {}

  private visible(scope: DataScope, access: AccessContext): Prisma.DocumentWhereInput {
    const full = fullCampusIds(scope);
    const where = (p: Parameters<AccessContext['hasAtCampus']>[0]) => ({ in: full.filter((c) => access.hasAtCampus(p, c)) });
    return {
      organizationId: scope.organizationId,
      OR: [
        { studentId: null, employeeId: null, campusId: { in: [...scope.campusIds] } },
        { studentId: { not: null }, category: { not: 'MEDICAL' }, campusId: where('students:view') },
        { studentId: { not: null }, category: 'MEDICAL', campusId: where('student_medical:view') },
        { employeeId: { not: null }, campusId: where('employees:edit') },
      ],
    };
  }

  async list(scope: DataScope, access: AccessContext, q: DocumentListQuery) {
    const where: Prisma.DocumentWhereInput = {
      AND: [
        this.visible(scope, access),
        q.campusId ? { campusId: q.campusId } : {},
        q.studentId ? { studentId: q.studentId } : {},
        q.employeeId ? { employeeId: q.employeeId } : {},
        q.category ? { category: q.category } : {},
        q.about === 'CAMPUS' ? { studentId: null, employeeId: null } : q.about === 'STUDENT' ? { studentId: { not: null } } : q.about === 'EMPLOYEE' ? { employeeId: { not: null } } : {},
        q.search
          ? {
              OR: [
                { title: { contains: q.search, mode: 'insensitive' } },
                { fileName: { contains: q.search, mode: 'insensitive' } },
                ...(['student', 'employee'] as const).map((k) => ({ [k]: { OR: [{ firstName: { contains: q.search, mode: 'insensitive' } }, { lastName: { contains: q.search, mode: 'insensitive' } }, { [k === 'student' ? 'admissionNumber' : 'employeeNumber']: { contains: q.search, mode: 'insensitive' } }] } })),
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.document.findMany({ where, select: SELECT, orderBy: orderByFor(q, ['title', 'size', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.document.count({ where }),
    ]);
    return paginated(items.map((d) => ({ ...d, canDownload: access.hasAtCampus('documents:download', d.campusId), canDelete: access.hasAtCampus('documents:delete', d.campusId) })), total, q);
  }

  async upload(scope: DataScope, access: AccessContext, userId: string, input: DocumentUploadInput, file: UploadedDocument | undefined) {
    if (!file?.size) throw new BadRequestException('Choose a file to upload.');
    const campusId = await this.campusFor(scope, access, input);
    const fileName = cleanName(file.originalname);
    const mimeType = detectType(fileName, file.buffer);
    if (!mimeType) throw new BadRequestException('Upload a PDF, JPG, PNG, WEBP, DOCX or XLSX file. The content must match the file type.');
    await this.scan(campusId, fileName, file.buffer);
    const { key: storageKey, backend: storageBackend } = await this.storage.save(scope.organizationId, file.buffer).catch(unavailable);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const d = await tx.document.create({
          data: { organizationId: scope.organizationId, campusId, title: input.title, category: input.category, studentId: input.studentId, employeeId: input.employeeId, fileName, mimeType, size: file.size, sha256: sha256(file.buffer), storageKey, storageBackend, uploadedById: userId },
          select: SELECT,
        });
        await this.log(tx, 'CREATE', d, 'Uploaded');
        return d;
      });
    } catch (e) {
      await this.storage.remove(storageBackend, storageKey).catch((err: unknown) => this.logger.warn(`Could not remove ${storageKey}: ${String(err)}`));
      throw e;
    }
  }

  /**
   * With ClamAV on, an infected file is refused and the refusal audited (the file is never stored). If the scanner gives
   * no answer the upload is refused too (fail closed).
   */
  private async scan(campusId: string, fileName: string, data: Buffer) {
    let result;
    try {
      result = await this.scanner.scan(data);
    } catch (e) {
      if (!(e instanceof ScannerUnavailableError)) throw e;
      this.logger.error(`Upload refused: ${e.message}`);
      throw new ServiceUnavailableException('Uploads are paused because the virus scanner could not check this file. Try again later, or ask your administrator to check the scanner.');
    }
    if (result && !result.clean) {
      await this.audit.record({ action: 'REJECT', module: 'documents', entityType: 'Document', campusId, summary: `Refused upload “${fileName}”: virus found (${result.signature})` });
      throw new UnprocessableEntityException(`This file contains a virus (${result.signature}) and was not saved.`);
    }
  }

  /** Every download is audited. */
  async download(scope: DataScope, access: AccessContext, id: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const d = await this.find(scope, access, id);
    const data = await this.storage.read(d.storageBackend, d.storageKey, d.sha256).catch(unavailable);
    if (!data) {
      this.logger.error(`Document ${id} is missing or damaged in storage (${d.storageKey})`);
      throw new InternalServerErrorException('This file is missing or damaged in storage. Restore it from a backup.');
    }
    await this.log(this.prisma, 'EXPORT', d, 'Downloaded');
    return { fileName: d.fileName, mimeType: d.mimeType, data };
  }

  async remove(scope: DataScope, access: AccessContext, id: string) {
    const d = await this.find(scope, access, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.document.delete({ where: { id } });
      await this.log(tx, 'DELETE', d, 'Deleted');
    });
    // The record is gone either way; a leftover file is unreachable and only wastes space.
    await this.storage.remove(d.storageBackend, d.storageKey).catch((e: unknown) => this.logger.warn(`Could not remove ${d.storageKey}: ${String(e)}`));
  }

  /** The campus of the person (or the chosen one), if the viewer may add documents there. */
  private async campusFor(scope: DataScope, access: AccessContext, input: DocumentUploadInput): Promise<string> {
    const full = fullCampusIds(scope);
    if (input.campusId) {
      if (!full.includes(input.campusId)) throw new NotFoundException('Campus not found.');
      return input.campusId;
    }
    const where = { organizationId: scope.organizationId, campusId: { in: full } };
    const person = input.studentId
      ? await this.prisma.student.findFirst({ where: { ...where, id: input.studentId, deletedAt: null }, select: { campusId: true } })
      : await this.prisma.employee.findFirst({ where: { ...where, id: input.employeeId }, select: { campusId: true } });
    if (!person) throw new NotFoundException(`${input.studentId ? 'Student' : 'Employee'} not found.`);
    const needed = input.employeeId ? 'employees:edit' : input.category === 'MEDICAL' ? 'student_medical:view' : 'students:view';
    if (!access.hasAtCampus(needed, person.campusId)) throw new ForbiddenException('You do not have access to documents of this kind.');
    return person.campusId;
  }

  private async find(scope: DataScope, access: AccessContext, id: string) {
    const d = await this.prisma.document.findFirst({ where: { AND: [{ id }, this.visible(scope, access)] }, select: { ...SELECT, storageKey: true, storageBackend: true, sha256: true } });
    if (!d) throw new NotFoundException('Document not found.');
    return d;
  }

  private log(tx: Prisma.TransactionClient, action: 'CREATE' | 'EXPORT' | 'DELETE', d: Prisma.DocumentGetPayload<{ select: typeof SELECT }>, verb: string) {
    const about = d.student ?? d.employee;
    return this.audit.record({ action, module: 'documents', entityType: 'Document', entityId: d.id, campusId: d.campusId, summary: `${verb} document “${d.title}”${about ? ` of ${employeeName(about)}` : ''}` }, tx);
  }
}

function unavailable(e: unknown): never {
  if (e instanceof StorageUnavailableError) throw new ServiceUnavailableException(`${e.message} Try again later.`);
  throw e;
}

/** Browsers send UTF-8 names that arrive as latin1; keep the last path part without control characters. */
function cleanName(name: string): string {
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  const base = (utf8.includes('\uFFFD') ? name : utf8).split(/[\\/]/).pop() ?? '';
  const clean = Array.from(base)
    .filter((c) => c >= ' ' && c !== '\u007F')
    .join('')
    .trim();
  const dot = clean.lastIndexOf('.');
  return dot > 0 ? clean.slice(0, dot).slice(0, 180) + clean.slice(dot).slice(0, 20) : clean.slice(0, 200);
}
