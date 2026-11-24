/**
 * [2026-11-23] Exam supervision: the SUPERVISOR staff role, exams marked for supervision, choosing
 * the supervisors, and "my supervisions" (the only thing a supervisor sees).
 * Today: Friday 2026-11-20 (a day with no school; only the date matters here).
 * Supervisors: منى and هالة (active), ريما (deactivated); a registrar عبير; a teacher رامي.
 * Exams of التاسع - أ: E1 11-25 (supervised), E2 11-26 (not supervised), E3 11-24 (supervised), E4 11-10 (past, supervised).
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { startApp, type ScenarioApp } from '../support/app';
import { CHANGED_PASSWORD, InstituteFixture, signIn } from '../support/builders';
import { Api, uniquePhone } from '../support/client';
import { realClock, setClock } from '../support/clock';

type Person = { id: number; phone: string };

describe('[2026-11-23] exam supervision', () => {
  let s: ScenarioApp;
  let inst: InstituteFixture;
  let rami: Api;
  let mona: Api;
  let registrar: Api;
  const sup: Record<string, Person> = {};
  const ex: Record<string, number> = {};
  let section: number;
  let subject: number;

  const staff = async (key: string, fullName: string, role: string): Promise<Person> => {
    const phone = uniquePhone();
    const row = await inst.admin.post('/staff', { fullName, phone, role });
    return (sup[key] = { id: row.id, phone });
  };
  const exam = (title: string, examDate: string, needsSupervision?: boolean, api: Api = inst.admin) =>
    api.post('/exams', { sectionId: section, subjectId: subject, title, examDate, maxMark: 20, passMark: 10, ...(needsSupervision !== undefined && { needsSupervision }) });
  const names = (list: { fullName: string }[]) => list.map((x) => x.fullName);

  beforeAll(async () => {
    setClock('2026-11-20 09:00');
    s = await startApp();
    inst = await InstituteFixture.create(s, 'المراقبة');
    const ab = await inst.anyAcademicBranch();
    subject = await inst.subject('الرياضيات');
    section = await inst.section({ name: 'التاسع - أ', academicBranchId: ab });
    const ramiPhone = uniquePhone();
    const t = await inst.admin.post('/teachers', { fullName: 'أ. رامي', phone: ramiPhone, branchIds: [inst.branchId], qualifications: [{ academicBranchId: ab, subjectId: subject }] });
    await inst.admin.post(`/sections/${section}/subjects`, { subjectId: subject, weeklyPeriods: 5, teacherId: t.id ?? t.teacher?.id });
    await staff('mona', 'منى', 'SUPERVISOR');
    await staff('hala', 'هالة', 'SUPERVISOR');
    await staff('rima', 'ريما', 'SUPERVISOR');
    await staff('abeer', 'عبير', 'REGISTRAR');
    await inst.admin.patch(`/accounts/${sup.rima.id}/active`, { isActive: false });
    rami = await signIn(s, ramiPhone);
    mona = await signIn(s, sup.mona.phone);
    registrar = await signIn(s, sup.abeer.phone);
    ex.e1 = (await exam('مذاكرة 1', '2026-11-25', true)).id;
    ex.e2 = (await exam('مذاكرة 2', '2026-11-26')).id;
    ex.e3 = (await exam('مذاكرة 3', '2026-11-24', true)).id;
    ex.e4 = (await exam('مذاكرة قديمة', '2026-11-10', true)).id;
  });

  afterAll(async () => {
    realClock();
    await s?.close();
  });

  it('[SUP-01] the options list has only active supervisors, by name (not the registrar, not the deactivated one)', async () => {
    expect(names(await inst.admin.get('/exams/supervisors'))).toEqual(['منى', 'هالة'].sort((a, b) => a.localeCompare(b)));
  });

  it('[SUP-02] an exam not marked for supervision refuses supervisors; clearing is always fine', async () => {
    await inst.admin.fails('put', `/exams/${ex.e2}/supervisors`, 400, { userIds: [sup.mona.id] });
    expect((await inst.admin.put(`/exams/${ex.e2}/supervisors`, { userIds: [] })).supervisors).toEqual([]);
  });

  it('[SUP-03] only active supervisors of this institute can be chosen; nothing is saved on a bad list', async () => {
    for (const bad of [sup.abeer.id, sup.rima.id, 999_999]) {
      await inst.admin.fails('put', `/exams/${ex.e1}/supervisors`, 400, { userIds: [sup.mona.id, bad] });
    }
    const other = await InstituteFixture.create(s, 'مراقبة أخرى');
    const stranger = await other.admin.post('/staff', { fullName: 'غريبة', phone: uniquePhone(), role: 'SUPERVISOR' });
    await inst.admin.fails('put', `/exams/${ex.e1}/supervisors`, 400, { userIds: [stranger.id] });
    await other.admin.fails('put', `/exams/${ex.e1}/supervisors`, 404, { userIds: [] }); // another institute's exam
    expect(await s.prisma.examSupervisor.count({ where: { examId: ex.e1 } })).toBe(0);
  });

  it('[SUP-04] choosing and replacing: the list is the whole truth, shown in the exam and in the exams list', async () => {
    const both = await inst.admin.put(`/exams/${ex.e1}/supervisors`, { userIds: [sup.hala.id, sup.mona.id, sup.hala.id] });
    expect(names(both.supervisors).sort()).toEqual(['منى', 'هالة'].sort());
    const only = await inst.admin.put(`/exams/${ex.e1}/supervisors`, { userIds: [sup.mona.id] });
    expect(names(only.supervisors)).toEqual(['منى']);
    const list = await inst.admin.get('/exams?limit=50');
    const row = (list.data as { id: number; needsSupervision: boolean; supervisors: { fullName: string }[] }[]).find((e) => e.id === ex.e1)!;
    expect([row.needsSupervision, names(row.supervisors)]).toEqual([true, ['منى']]);
    expect((await inst.admin.get(`/exams/${ex.e2}`)).needsSupervision).toBe(false);
  });

  it('[SUP-05] a teacher can neither mark an exam for supervision nor choose supervisors (403); the rest of his work is unchanged', async () => {
    await rami.fails('put', `/exams/${ex.e1}/supervisors`, 403, { userIds: [sup.hala.id] });
    await rami.fails('patch', `/exams/${ex.e1}`, 403, { needsSupervision: false });
    await rami.fails('post', '/exams', 403, { sectionId: section, subjectId: subject, title: 'ص', examDate: '2026-11-27', maxMark: 20, passMark: 10, needsSupervision: true });
    expect((await rami.patch(`/exams/${ex.e1}`, { title: 'مذاكرة 1 - معدّلة' })).title).toBe('مذاكرة 1 - معدّلة');
    expect(names((await inst.admin.get(`/exams/${ex.e1}`)).supervisors)).toEqual(['منى']);
  });

  it('[SUP-06] "my supervisions": only hers, from today on, soonest first, with her colleagues', async () => {
    await inst.admin.put(`/exams/${ex.e3}/supervisors`, { userIds: [sup.mona.id, sup.hala.id] });
    await inst.admin.put(`/exams/${ex.e4}/supervisors`, { userIds: [sup.mona.id] }); // in the past
    const my = await mona.get('/supervision/my');
    expect(my.today).toBe('2026-11-20');
    expect(my.items.map((i: { examDate: string; title: string }) => [i.examDate, i.title])).toEqual([
      ['2026-11-24', 'مذاكرة 3'],
      ['2026-11-25', 'مذاكرة 1 - معدّلة'],
    ]);
    expect(my.items[0]).toMatchObject({ section: { name: 'التاسع - أ' }, subject: { name: 'الرياضيات' }, colleagues: [{ fullName: 'هالة' }] });
    expect(my.items[1].colleagues).toEqual([]);
    const hala = await signIn(s, sup.hala.phone);
    expect((await hala.get('/supervision/my')).items.map((i: { title: string }) => i.title)).toEqual(['مذاكرة 3']);
  });

  it('[SUP-07] a supervisor sees nothing else: no exams, students, dashboard or marks; her permission is exactly one', async () => {
    const me = await mona.get('/auth/me');
    expect(me.permissions).toEqual(['supervision.view']);
    for (const path of ['/exams', '/students', '/dashboard/overview', `/exams/${ex.e1}/results`, '/payments', '/families', '/teachers', '/sections', '/schedule-config', '/reports/catalog', '/attendance/daily']) {
      const status = await mona.get(path, { status: 403 }).then(() => 403).catch((e: Error) => Number(/-> (\d{3})/.exec(e.message)?.[1]));
      expect([path, status]).toEqual([path, 403]);
    }
    await registrar.fails('get', '/supervision/my', 403);
    await rami.fails('get', '/supervision/my', 403);
  });

  it('[SUP-08] turning supervision off releases the supervisors at once; deleting an exam removes its supervisions', async () => {
    await inst.admin.patch(`/exams/${ex.e1}`, { needsSupervision: false });
    expect(await s.prisma.examSupervisor.count({ where: { examId: ex.e1 } })).toBe(0);
    expect((await mona.get('/supervision/my')).items.map((i: { title: string }) => i.title)).toEqual(['مذاكرة 3']);
    await inst.admin.del(`/exams/${ex.e3}`);
    expect((await mona.get('/supervision/my')).items).toEqual([]);
    expect(await s.prisma.examSupervisor.count({ where: { examId: ex.e3 } })).toBe(0);
  });

  it('[SUP-09] a deactivated supervisor cannot sign in again and cannot be chosen again', async () => {
    await inst.admin.patch(`/exams/${ex.e1}`, { needsSupervision: true });
    await inst.admin.put(`/exams/${ex.e1}/supervisors`, { userIds: [sup.mona.id] });
    await inst.admin.patch(`/accounts/${sup.mona.id}/active`, { isActive: false });
    await new Api(s.app).fails('post', '/auth/login', 401, { phone: sup.mona.phone, password: CHANGED_PASSWORD });
    await inst.admin.fails('put', `/exams/${ex.e1}/supervisors`, 400, { userIds: [sup.mona.id] });
  });
});
