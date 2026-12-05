import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { startApp, type ScenarioApp } from '../support/app';
import { InstituteFixture, signInPlatform } from '../support/builders';
import { Api } from '../support/client';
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
});
