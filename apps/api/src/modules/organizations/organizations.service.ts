import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CreateOrganizationInput,
  ListQuery,
  UpdateOrganizationInput,
  UpdateSchoolSettingsInput,
} from '@school/validation';
import type { OrganizationStatus } from '@school/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService, INVITATION_TTL_MS } from '../auth/auth.service.js';
import { MailService } from '../auth/mail.service.js';
import { provisionOrganization } from './provisioning.js';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';

const ORG_SELECT = {
  id: true,
  name: true,
  slug: true,
  legalName: true,
  registrationNumber: true,
  email: true,
  phone: true,
  website: true,
  logoUrl: true,
  address: true,
  timezone: true,
  currency: true,
  locale: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

function presentSettings(s: {
  workingDays: string[];
  dateFormat: string;
  lowAttendanceThreshold: { toNumber(): number };
  lateArrivalGraceMinutes: number;
  admissionNumberPrefix: string;
  employeeNumberPrefix: string;
  aiInsightsEnabled: boolean;
  updatedAt: Date;
}) {
  return { ...s, lowAttendanceThreshold: s.lowAttendanceThreshold.toNumber() };
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── Platform operations ──────────────────────────────────────────────
  async list(q: ListQuery) {
    const where = searchWhere(q.search, ['name', 'slug']);
    const [items, total] = await Promise.all([
      this.prisma.organization.findMany({
        where,
        select: { ...ORG_SELECT, _count: { select: { campuses: true, users: true } } },
        orderBy: orderByFor(q, ['name', 'createdAt', 'status'], [{ name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.organization.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async create(input: CreateOrganizationInput) {
    const { admin, ...profile } = input;
    const existingUser = await this.prisma.user.findUnique({
      where: { email: admin.email },
      select: { id: true },
    });
    if (existingUser)
      throw new ConflictException('A user with the administrator email already exists.');

    const { organization, adminId } = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: profile, select: ORG_SELECT });
      const roleIds = await provisionOrganization(tx, organization.id);
      const adminUser = await tx.user.create({
        data: {
          organizationId: organization.id,
          email: admin.email,
          firstName: admin.firstName,
          lastName: admin.lastName,
          status: 'INVITED',
        },
        select: { id: true },
      });
      await tx.userRole.create({
        data: {
          userId: adminUser.id,
          roleId: roleIds.organization_admin,
          organizationId: organization.id,
          campusId: null,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'platform',
          entityType: 'Organization',
          entityId: organization.id,
          organizationId: organization.id,
          summary: `Registered organization ${organization.name}`,
          after: organization,
        },
        tx,
      );
      return { organization, adminId: adminUser.id };
    });

    const token = await this.auth.issueToken(adminId, 'INVITATION', INVITATION_TTL_MS);
    await this.mail.send({
      to: admin.email,
      subject: `You're invited to administer ${organization.name}`,
      text: `Hello ${admin.firstName},\n\nAn account has been created for you as Organization Admin of ${organization.name}.\nSet your password here (valid for 7 days):\n\n${this.env.APP_URL}/accept-invitation?token=${token}\n`,
    });
    return organization;
  }

  async setStatus(id: string, status: OrganizationStatus) {
    const before = await this.prisma.organization.findUnique({ where: { id }, select: ORG_SELECT });
    if (!before) throw new NotFoundException('Organization not found.');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.organization.update({
        where: { id },
        data: { status },
        select: ORG_SELECT,
      });
      await this.audit.record(
        {
          action: status === 'ACTIVE' ? 'ACTIVATE' : 'DEACTIVATE',
          module: 'platform',
          entityType: 'Organization',
          entityId: id,
          organizationId: id,
          summary: `Organization status changed to ${status}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  // ── Tenant operations (own organization) ─────────────────────────────
  async get(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { ...ORG_SELECT, _count: { select: { campuses: true, users: true } } },
    });
    if (!org) throw new NotFoundException('Organization not found.');
    return org;
  }

  async update(organizationId: string, input: UpdateOrganizationInput) {
    const before = await this.get(organizationId);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.organization.update({
        where: { id: organizationId },
        data: input,
        select: ORG_SELECT,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'organization',
          entityType: 'Organization',
          entityId: organizationId,
          summary: 'Updated organization profile',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async getSettings(organizationId: string) {
    const settings = await this.prisma.schoolSettings.findUnique({ where: { organizationId } });
    if (!settings) throw new NotFoundException('Settings not found.');
    return presentSettings(settings);
  }

  async updateSettings(organizationId: string, input: UpdateSchoolSettingsInput) {
    const before = await this.getSettings(organizationId);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.schoolSettings.update({ where: { organizationId }, data: input });
      const after = presentSettings(updated);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'organization',
          entityType: 'SchoolSettings',
          entityId: updated.id,
          summary: 'Updated school settings',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }
}
