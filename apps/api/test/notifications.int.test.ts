import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/common/dates.js';
import { SMS_OUTBOX } from '../src/modules/notifications/channels.js';
import { NotificationDispatcher } from '../src/modules/notifications/notification-dispatcher.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let orgAdmin: Client;
let campusAdmin: Client; // campus A: notifications:* at the campus, not organization-wide
let teacher: Client;
let accountant: Client; // no notification permissions
let staff: Client; // an employee with a sign-in account
let staffUserId: string;
let events: NotificationEvents;
let dispatcher: NotificationDispatcher;
let today: string;
let sectionId: string;
let absentee: string; // two guardians: one receives communication, one doesn't
let present: string;
let leaveId: string;
let applicationId: string;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  events = t.app.get(NotificationEvents);
  dispatcher = t.app.get(NotificationDispatcher);
  // Test files share one database: clear messages other suites left in the queue.
  while (await dispatcher.processDue()) { /* keep going until the queue is empty */ }
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
  campusAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: A }])).email);
  teacher = await loginAs(t.app, (await createUser(p, org, [{ role: 'teacher', campusId: A }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
  const staffUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  staffUserId = staffUser.id;
  staff = await loginAs(t.app, staffUser.email);
  const hrUser = await createUser(p, org, [{ role: 'hr_manager', campusId: null }]);

  today = (await campusAdmin.get('/dashboard/today')).body.today as string;
  const year = (await p.academicYear.create({ data: { organizationId: o, name: '2026–27', code: 'CUR', isCurrent: true, startDate: day(addDays(today, -100)), endDate: day(addDays(today, 200)) } })).id;
  const g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  sectionId = (await p.section.create({ data: { organizationId: o, campusId: A, classId: g5, name: 'A', code: 'A' } })).id;

  let n = 0;
  const student = async (first: string) => {
    n++;
    const s = await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `N-${n}`, firstName: first, lastName: 'Raza', gender: 'FEMALE', dateOfBirth: day('2015-01-01'), admissionDate: day(addDays(today, -90)) } });
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: s.id, academicYearId: year, classId: g5, sectionId, rollNumber: n, startDate: day(addDays(today, -90)) } });
    return s.id;
  };
  const guardian = async (studentId: string, first: string, email: string, phone: string, receivesCommunication: boolean) => {
    const g = await p.guardian.create({ data: { organizationId: o, firstName: first, lastName: 'Raza', email, phone } });
    await p.studentGuardian.create({ data: { studentId, guardianId: g.id, relationship: 'MOTHER', receivesCommunication } });
  };
  absentee = await student('Ayesha');
  present = await student('Bilal');
  await guardian(absentee, 'Sana', 'sana.raza@example.test', '+923001110001', true);
  await guardian(absentee, 'Omar', 'omar.raza@example.test', '+923001110002', false);
  await guardian(present, 'Zara', 'zara.raza@example.test', '+923001110003', true);

  const employee = await p.employee.create({ data: { organizationId: o, campusId: A, userId: staffUser.id, employeeNumber: 'E-1', firstName: 'Kamran', lastName: 'Ali', gender: 'MALE', employmentType: 'PERMANENT', status: 'ACTIVE', joinDate: day(addDays(today, -300)) } });
  const cl = await p.leaveType.create({ data: { organizationId: o, name: 'Casual leave', code: 'CL', daysPerYear: 10 } });
  const next = addDays(today, 10);
  leaveId = (await p.leaveRequest.create({ data: { organizationId: o, campusId: A, employeeId: employee.id, leaveTypeId: cl.id, startDate: day(next), endDate: day(next), days: 1, reason: 'Family event', requestedById: hrUser.id } })).id;

  applicationId = (
    await p.admissionApplication.create({
      data: {
        organizationId: o, campusId: A, academicYearId: year, classId: g5, applicationNumber: 'APP-N-1', status: 'SUBMITTED', firstName: 'Hamza', lastName: 'Khan', gender: 'MALE', dateOfBirth: day('2016-05-05'), address: {},
        guardian: { firstName: 'Hina', lastName: 'Khan', email: 'hina.khan@example.test', phone: '+923001110009' },
      },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await t?.close();
});

const deliveriesFor = (event: string) => t.prisma.notificationDelivery.findMany({ where: { organizationId: org.organizationId, event: event as never }, orderBy: [{ channel: 'asc' }, { recipient: 'asc' }] });

describe('notifications', () => {
  it('lets only organization-wide admins change channels and wording, and checks placeholders', async () => {
    expect((await campusAdmin.get('/notification-settings')).status).toBe(403);
    const list = await orgAdmin.get('/notification-settings');
    expect(list.status).toBe(200);
    const absence = list.body.events.find((e: { event: string }) => e.event === 'STUDENT_ABSENT');
    expect(absence.channels.map((c: { channel: string; isEnabled: boolean }) => [c.channel, c.isEnabled])).toEqual([['EMAIL', true], ['SMS', false], ['WHATSAPP', false]]);
    expect(list.body.channels.WHATSAPP.configured).toBe(false);
    expect(list.body.channels.SMS.provider).toBe('log');

    expect((await orgAdmin.put('/notification-settings/STUDENT_ABSENT/SMS', { isEnabled: true })).status).toBe(200);
    expect((await orgAdmin.put('/notification-settings/STUDENT_ABSENT/WHATSAPP', { isEnabled: true })).status).toBe(200);
    const bad = await orgAdmin.put('/notification-settings/STUDENT_ABSENT/EMAIL', { isEnabled: true, body: 'Hello {{password}}' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('{{password}}');
    expect((await orgAdmin.put('/notification-settings/STUDENT_ABSENT/IN_APP', { isEnabled: true })).status).toBe(400); // guardians have no inbox
    expect((await orgAdmin.put('/notification-settings/NOPE/EMAIL', { isEnabled: true })).status).toBe(400);
    expect((await campusAdmin.put('/notification-settings/STUDENT_ABSENT/SMS', { isEnabled: false })).status).toBe(403);
    const audit = await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, entityType: 'NotificationSetting', action: 'UPDATE' } });
    expect(audit).toBe(2);
  });

  it('tells guardians who receive communication when a student is marked absent, once', async () => {
    const mark = (status: 'ABSENT' | 'PRESENT') =>
      campusAdmin.put(`/attendance/sections/${sectionId}`, { date: today, records: [{ studentId: absentee, status }, { studentId: present, status: 'PRESENT' }] });
    expect((await mark('ABSENT')).status).toBe(200);
    await events.settle();
    let rows = await deliveriesFor('STUDENT_ABSENT');
    expect(rows.map((r) => [r.channel, r.recipient, r.status])).toEqual([
      ['EMAIL', 'sana.raza@example.test', 'QUEUED'],
      ['SMS', '+923001110001', 'QUEUED'],
      ['WHATSAPP', '+923001110001', 'QUEUED'],
    ]);
    expect(rows[0]!.subject).toBe('Ayesha Raza was absent today');
    expect(rows[1]!.body).toContain('(Grade 5 A)');

    expect(await dispatcher.processDue()).toBe(3);
    rows = await deliveriesFor('STUDENT_ABSENT');
    expect(rows.map((r) => r.status)).toEqual(['SENT', 'SENT', 'SKIPPED']);
    expect(rows[2]!.lastError).toContain("isn't set up");
    expect(t.mail.outbox.some((m) => m.to === 'sana.raza@example.test' && m.subject === 'Ayesha Raza was absent today')).toBe(true);
    expect(t.mail.outbox.some((m) => m.to === 'omar.raza@example.test' || m.to === 'zara.raza@example.test')).toBe(false);
    expect(SMS_OUTBOX.some((m) => m.to === '+923001110001')).toBe(true);

    // Saving the register again doesn't repeat the message.
    expect((await mark('ABSENT')).status).toBe(200);
    await events.settle();
    expect(await deliveriesFor('STUDENT_ABSENT')).toHaveLength(3);

    // The log is permission-scoped and masks addresses.
    expect((await accountant.get('/notification-deliveries')).status).toBe(403);
    const log = await campusAdmin.get('/notification-deliveries?event=STUDENT_ABSENT');
    expect(log.status).toBe(200);
    expect(log.body.total).toBe(3);
    expect(log.body.items.map((i: { recipient: string }) => i.recipient).join(' ')).not.toContain('sana.raza@');
    expect(log.body.totals).toMatchObject({ SENT: 2, SKIPPED: 1 });

    // Sent messages are a permanent record.
    await expect(t.prisma.notificationDelivery.update({ where: { id: rows[0]!.id }, data: { body: 'changed' } })).rejects.toThrow();
    await expect(t.prisma.notificationDelivery.delete({ where: { id: rows[0]!.id } })).rejects.toThrow();
  });

  it('puts the leave decision in the employee’s inbox and respects their opt-outs', async () => {
    expect((await staff.put('/notifications/preferences', { preferences: [{ event: 'LEAVE_DECIDED', channel: 'IN_APP', isEnabled: false }] })).status).toBe(400);
    const prefs = await staff.put('/notifications/preferences', { preferences: [{ event: 'LEAVE_DECIDED', channel: 'EMAIL', isEnabled: false }] });
    expect(prefs.status).toBe(200);
    expect(prefs.body.events.find((e: { event: string }) => e.event === 'LEAVE_DECIDED').channels).toContainEqual({ channel: 'EMAIL', isEnabled: false });

    expect((await campusAdmin.post(`/leave-requests/${leaveId}/decision`, { decision: 'APPROVED' })).status).toBeLessThan(300);
    await events.settle();
    const inbox = await staff.get('/notifications');
    expect(inbox.status).toBe(200);
    expect(inbox.body.unread).toBe(1);
    expect(inbox.body.items[0]).toMatchObject({ event: 'LEAVE_DECIDED', title: 'Your Casual leave was approved', link: '/hr/me', readAt: null });
    expect(await t.prisma.notificationDelivery.count({ where: { event: 'LEAVE_DECIDED', userId: staffUserId } })).toBe(0);

    const id = inbox.body.items[0].id as string;
    expect((await teacher.post(`/notifications/${id}/read`)).status).toBe(404); // someone else's
    const read = await staff.post(`/notifications/${id}/read`);
    expect(read.status).toBe(200);
    expect(read.body.unread).toBe(0);
    expect((await staff.get('/notifications?unread=true')).body.total).toBe(0);
    await expect(t.prisma.notification.update({ where: { id }, data: { title: 'changed' } })).rejects.toThrow();
  });

  it('writes to the guardian named on an approved application', async () => {
    expect((await campusAdmin.post(`/admissions/applications/${applicationId}/decision`, { status: 'APPROVED' })).status).toBeLessThan(300);
    await events.settle();
    const rows = await deliveriesFor('ADMISSION_APPROVED');
    expect(rows.map((r) => [r.channel, r.recipient, r.recipientName])).toEqual([['EMAIL', 'hina.khan@example.test', 'Hina Khan']]);
    expect(rows[0]!.subject).toBe('Admission approved for Hamza Khan');
    expect(rows[0]!.body).toContain('APP-N-1');
  });

  it('sends announcements to roles and guardians now or later, within the sender’s campus', async () => {
    const A = org.campuses.a;
    const opts = await campusAdmin.get('/notification-broadcasts/options');
    expect(opts.status).toBe(200);
    expect(opts.body.roles).toContainEqual({ id: org.roles.teacher, name: 'Teacher' });
    expect(opts.body.roles.some((r: { name: string }) => r.name === 'Super Admin')).toBe(false); // platform role
    expect((await teacher.get('/notification-broadcasts/options')).status).toBe(403);
    const now = await campusAdmin.post('/notification-broadcasts', { campusId: A, title: 'Sports day', body: 'Sports day is on Friday.', roleIds: [org.roles.teacher], toGuardians: true, channels: ['IN_APP', 'EMAIL'] });
    expect(now.status).toBe(201);
    expect(now.body.status).toBe('SENT');
    const teacherInbox = await teacher.get('/notifications');
    expect(teacherInbox.body.items[0]).toMatchObject({ event: 'ANNOUNCEMENT', title: 'Sports day', body: 'Sports day is on Friday.' });
    const mails = await t.prisma.notificationDelivery.findMany({ where: { broadcastId: now.body.id }, select: { recipient: true } });
    const recipients = mails.map((m) => m.recipient);
    expect(recipients).toEqual(expect.arrayContaining(['sana.raza@example.test', 'zara.raza@example.test']));
    expect(recipients).not.toContain('omar.raza@example.test');

    expect((await campusAdmin.post('/notification-broadcasts', { campusId: org.campuses.b, title: 'Elsewhere', body: 'Not yours.', roleIds: [org.roles.teacher], channels: ['IN_APP'] })).status).toBe(403);
    expect((await campusAdmin.post('/notification-broadcasts', { title: 'Everyone', body: 'Whole school.', roleIds: [], toGuardians: true, channels: ['EMAIL'] })).status).toBe(400);
    expect((await teacher.post('/notification-broadcasts', { campusId: A, title: 'Hi', body: 'Hello.', roleIds: [org.roles.teacher], channels: ['IN_APP'] })).status).toBe(403);

    const later = new Date(Date.now() + 86_400_000).toISOString();
    const scheduled = await campusAdmin.post('/notification-broadcasts', { campusId: A, title: 'Parents meeting', body: 'Saturday at 10.', roleIds: [org.roles.teacher], channels: ['IN_APP'], scheduledFor: later });
    expect(scheduled.body.status).toBe('SCHEDULED');
    expect((await campusAdmin.post(`/notification-broadcasts/${scheduled.body.id}/cancel`)).status).toBe(200);
    expect((await campusAdmin.post(`/notification-broadcasts/${scheduled.body.id}/cancel`)).status).toBe(409);

    const due = await campusAdmin.post('/notification-broadcasts', { campusId: A, title: 'Uniform check', body: 'Monday.', roleIds: [org.roles.teacher], channels: ['IN_APP'], scheduledFor: later });
    await t.prisma.notificationBroadcast.update({ where: { id: due.body.id }, data: { scheduledFor: new Date(Date.now() - 1000) } });
    expect(await dispatcher.sendDueBroadcasts()).toBe(1);
    expect(await dispatcher.sendDueBroadcasts()).toBe(0); // claimed once
    expect((await teacher.get('/notifications')).body.items[0].title).toBe('Uniform check');

    const list = await campusAdmin.get('/notification-broadcasts');
    expect(list.body.items.map((b: { title: string; status: string }) => [b.title, b.status])).toEqual([
      ['Uniform check', 'SENT'],
      ['Parents meeting', 'CANCELLED'],
      ['Sports day', 'SENT'],
    ]);
    expect(list.body.items[0].roles[0].name).toBe('Teacher');
    expect(await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, entityType: 'NotificationBroadcast' } })).toBe(4); // 3 created + 1 cancelled
  });
});
