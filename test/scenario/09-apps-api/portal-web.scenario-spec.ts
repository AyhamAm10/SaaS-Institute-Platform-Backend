/**
 * [2026-11-23] The follow-up portal on the web (the dashboard shell for guardians and students).
 * It reads the same /mobile API as the parents app; what it adds is the permission on /auth/me, the
 * institute time zone (every time of the day is shown in it) and the arrival / departure instants.
 * Wednesday 2026-11-18: يزن arrives 07:55 (04:55Z), is late the next day 08:20, leaves 12:30 (09:30Z).
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { startApp, type ScenarioApp } from '../support/app';
import { InstituteFixture, signIn } from '../support/builders';
import { type Api, uniquePhone } from '../support/client';
import { realClock, setClock } from '../support/clock';

describe('[2026-11-23] web portal', () => {
  let s: ScenarioApp;
  let inst: InstituteFixture;
  let family: Api;
  let student: Api;
  let yazan: number;

  beforeAll(async () => {
    setClock('2026-11-18 07:00');
    s = await startApp();
    inst = await InstituteFixture.create(s, 'البوابة');
    const section = await inst.section({ name: 'التاسع - أ', academicBranchId: await inst.anyAcademicBranch() });
    const phone = uniquePhone();
    yazan = (await inst.student({ fullName: 'يزن الخطيب', sectionId: section, newFamily: { familyName: 'الخطيب', fatherName: 'محمد', phone } })).id;
    const studentPhone = uniquePhone();
    await inst.admin.post('/accounts/students', { studentId: yazan, phone: studentPhone });
    family = await signIn(s, phone);
    student = await signIn(s, studentPhone);
  });

  afterAll(async () => {
    realClock();
    await s?.close();
  });

  it('[PORTAL-01] a guardian and a student have the portal permission and nothing else; no staff role has it', async () => {
    for (const who of [family, student]) expect((await who.get('/auth/me')).permissions).toEqual(['portal.view']);
    expect((await inst.admin.get('/auth/me')).permissions).not.toContain('portal.view');
  });

  it('[PORTAL-02] /auth/me carries the role and the institute time zone the portal shows times in', async () => {
    const me = await family.get('/auth/me');
    expect([me.role, me.institute.timezone]).toEqual(['FAMILY', 'Asia/Damascus']);
    expect((await student.get('/auth/me')).role).toBe('STUDENT');
  });

  it('[PORTAL-03] today: not arrived, then inside (the instant of the check-in), then left (the instant of the check-out)', async () => {
    const today = async (who: Api) => (await who.get(`/mobile/students/${yazan}/overview`)).today;
    expect(await today(family)).toMatchObject({ date: '2026-11-18', isWorkingDay: true, attendance: { status: null, checkInAt: null, checkOutAt: null } });
    setClock('2026-11-18 07:55');
    await inst.admin.post('/attendance/check-in', { studentId: yazan });
    expect((await today(family)).attendance).toMatchObject({ status: 'PRESENT', checkInAt: '2026-11-18T04:55:00.000Z', checkOutAt: null });
    setClock('2026-11-18 12:30');
    await inst.admin.post('/attendance/check-out', { studentId: yazan, note: 'موعد' });
    expect((await today(student)).attendance).toMatchObject({ status: 'PRESENT', checkInAt: '2026-11-18T04:55:00.000Z', checkOutAt: '2026-11-18T09:30:00.000Z' });
  });

  it('[PORTAL-04] a late arrival shows LATE with its instant; the month list has the day', async () => {
    setClock('2026-11-19 08:20');
    await inst.admin.post('/attendance/check-in', { studentId: yazan });
    const o = await family.get(`/mobile/students/${yazan}/overview`);
    expect(o.today.attendance).toMatchObject({ status: 'LATE', checkInAt: '2026-11-19T05:20:00.000Z' });
    const month = await family.get(`/mobile/students/${yazan}/attendance?month=2026-11`);
    expect(month.days.map((d: { date: string; status: string }) => [d.date, d.status])).toEqual([['2026-11-18', 'PRESENT'], ['2026-11-19', 'LATE']]);
  });

  it('[PORTAL-05] the student does not get the guardian parts (finance, notes: 403); the guardian does', async () => {
    await student.fails('get', `/mobile/students/${yazan}/finance`, 403);
    await student.fails('get', `/mobile/students/${yazan}/notes`, 403);
    expect((await family.get(`/mobile/students/${yazan}/finance`)).totals).toEqual([]);
    expect(await family.get(`/mobile/students/${yazan}/notes`)).toEqual([]);
  });
});
