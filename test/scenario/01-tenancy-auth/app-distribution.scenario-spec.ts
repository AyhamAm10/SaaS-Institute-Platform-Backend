import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { startApp, type ScenarioApp } from '../support/app';
import { InstituteFixture, signInPlatform } from '../support/builders';
import { Api, uniquePhone } from '../support/client';
import { realClock, setClock } from '../support/clock';

describe('Institute branding and Android distribution', () => {
  let scenario: ScenarioApp;
  let institute: InstituteFixture;
  let other: InstituteFixture;
  let anonymous: Api;

  beforeAll(async () => {
    setClock('2026-11-18 09:00');
    scenario = await startApp();
    institute = await InstituteFixture.create(scenario, 'الهوية الأولى');
    other = await InstituteFixture.create(scenario, 'الهوية الثانية');
    anonymous = new Api(scenario.app);
  });

  afterAll(async () => {
    realClock();
    await scenario?.close();
  });

  it('lets an institute administrator publish only their own public brand fields', async () => {
    const saved = await institute.admin.patch<{ code: string; name: string }>('/institute/profile', {
      logoUrl: 'https://example.test/mark.png',
      primaryColor: '#134E53',
      secondaryColor: '#F6AE39',
    });
    const branding = {
      appDownloadTrack: 'GENERAL',
      code: saved.code,
      name: saved.name,
      logoUrl: 'https://example.test/mark.png',
      primaryColor: '#134E53',
      secondaryColor: '#F6AE39',
    };
    expect(await anonymous.get(`/institute/branding/${saved.code.toLowerCase()}`)).toEqual(branding);
    expect(await institute.admin.get('/institute/branding')).toEqual(branding);
    expect(await other.admin.get('/institute/branding')).toMatchObject({
      primaryColor: '#141416',
      secondaryColor: '#F16726',
    });
    await anonymous.fails('get', '/institute/branding', 401);
    await anonymous.fails('get', '/institute/branding/PLATFORM', 404);
    await institute.admin.fails('patch', '/institute/profile', 400, { primaryColor: 'red' });
    expect(await institute.admin.get('/institute/branding')).toEqual(branding);
  });

  it('serves the uploaded platform logo used by the signed-in dashboard', async () => {
    const platform = await signInPlatform(scenario);
    const previous = await platform.get<{ logoUrl: string }>('/institute/profile');
    const http = request(await scenario.app.getUrl());
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=',
      'base64',
    );
    const credentials = await anonymous.post<{ accessToken: string }>('/auth/login', {
      phone: process.env['SUPER_ADMIN_NUMBER'],
      password: process.env['SUPER_ADMIN_PASSWORD'],
    });
    try {
      await http.post('/api/institute/profile/logo')
        .set('Authorization', `Bearer ${credentials.accessToken}`)
        .attach('file', png, { filename: 'platform.png', contentType: 'image/png' })
        .expect(201);
      const { institute } = await platform.get<{ institute: { logoUrl: string } }>('/auth/me');
      expect(institute.logoUrl).toMatch(/^\/files\/institute-logo\/.+\.png$/);
      await http.get('/api/institute/branding/PLATFORM/logo').expect(200).expect('Content-Type', /image\/png/);
      await anonymous.fails('get', '/institute/branding/PLATFORM', 404);
    } finally {
      await platform.patch('/institute/profile', { logoUrl: previous.logoUrl });
    }
  });

  it('restricts publishing and history to the platform owner and exposes a public check', async () => {
    await institute.admin.fails('get', '/app-releases', 403);
    await institute.admin.fails('post', '/app-releases', 403);
    await anonymous.fails('get', '/app-releases', 401);
    const platform = await signInPlatform(scenario);
    expect(Array.isArray(await platform.get('/app-releases'))).toBe(true);
    expect(await anonymous.get('/app-releases/check?app=parents&versionCode=2100000000')).toEqual({
      hasUpdate: false,
      isMandatory: false,
      release: null,
    });
    await anonymous.fails('get', '/app-releases/check?app=teacher&versionCode=invalid', 400);
  });

  it('stores the uploaded institute logo at creation and replaces it on multipart edit', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=',
      'base64',
    );
    const credentials = await anonymous.post<{ accessToken: string }>('/auth/login', {
      phone: process.env['SUPER_ADMIN_NUMBER'],
      password: process.env['SUPER_ADMIN_PASSWORD'],
    });
    const http = request(await scenario.app.getUrl());
    const auth = `Bearer ${credentials.accessToken}`;
    const created = await http.post('/api/institutes')
      .set('Authorization', auth)
      .field('name', 'معهد تجربة رفع الشعار')
      .field('phone', uniquePhone())
      .field('address', 'دمشق')
      .field('appDownloadTrack', 'GENERAL')
      .field('adminFullName', 'مدير معهد التجربة')
      .field('adminPhone', uniquePhone())
      .field('adminPassword', 'Scenario#2026')
      .attach('logo', png, { filename: 'logo.png', contentType: 'image/png' })
      .expect(201);
    const { id, code, logoUrl } = created.body.institute as { id: number; code: string; logoUrl: string };
    expect(logoUrl).toMatch(/^\/files\/institute-logo\/.+\.png$/);

    const brandPath = `/institute/branding/${code}`;
    const before = await anonymous.get<{ logoUrl: string }>(brandPath);
    await http.get(`/api${before.logoUrl}`).expect(200).expect('Content-Type', /image\/png/);

    await http.patch(`/api/institutes/${id}`).set('Authorization', auth)
      .field('name', 'معهد تجربة معدل').field('appDownloadTrack', 'JEEL_AL_SALAM').expect(200);
    expect(await anonymous.get(brandPath)).toMatchObject({ logoUrl: before.logoUrl, appDownloadTrack: 'JEEL_AL_SALAM' });

    await http.patch(`/api/institutes/${id}`).set('Authorization', auth)
      .attach('logo', png, { filename: 'replacement.png', contentType: 'image/png' }).expect(200);
    const after = await anonymous.get<{ logoUrl: string }>(brandPath);
    expect(after.logoUrl).not.toBe(before.logoUrl);
    await http.get(`/api${after.logoUrl}`).expect(200).expect('Content-Type', /image\/png/);

    await http.patch(`/api/institutes/${id}`).set('Authorization', auth)
      .attach('logo', Buffer.from('not an image'), { filename: 'invalid.png', contentType: 'image/png' }).expect(400);
    expect(await anonymous.get(brandPath)).toMatchObject({ logoUrl: after.logoUrl });
  });

  it('only lets the platform owner delete an unused institute', async () => {
    const platform = await signInPlatform(scenario);
    const created = await platform.post<{ institute: { id: number; code: string } }>('/institutes', {
      name: 'معهد مؤقت للحذف',
      phone: uniquePhone(),
      address: 'دمشق',
      adminFullName: 'مدير تجريبي',
      adminPhone: uniquePhone(),
      adminPassword: 'Scenario#2026',
    });
    const path = `/institutes/${created.institute.id}`;
    await institute.admin.fails('delete', path, 403);
    await platform.fails('delete', `/institutes/${institute.id}`, 409);
    const owner = await platform.get<{ instituteId: number }>('/auth/me');
    await platform.fails('delete', `/institutes/${owner.instituteId}`, 403);
    await platform.del(path, undefined, { status: 204 });
    await platform.fails('get', path, 404);
    await anonymous.fails('get', `/institute/branding/${created.institute.code}`, 404);
  });
});
