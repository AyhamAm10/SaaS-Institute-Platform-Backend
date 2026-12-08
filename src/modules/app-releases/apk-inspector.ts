import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { AndroidApp, PublishReleaseDto } from './dto/app-release.dto';

const run = promisify(execFile);
const applicationIds = {
  [AndroidApp.Parents]: 'me.ayhamashram.jil.parents',
  [AndroidApp.Teacher]: 'me.ayhamashram.jil.teacher',
  [AndroidApp.InstituteParents]: 'me.ayhamashram.institute.parents',
  [AndroidApp.InstituteTeacher]: 'me.ayhamashram.institute.teacher',
};
const trustedFingerprint = {
  [AndroidApp.Parents]: 'APK_PARENTS_CERT_SHA256',
  [AndroidApp.Teacher]: 'APK_TEACHER_CERT_SHA256',
  [AndroidApp.InstituteParents]: 'APK_INSTITUTE_PARENTS_CERT_SHA256',
  [AndroidApp.InstituteTeacher]: 'APK_INSTITUTE_TEACHER_CERT_SHA256',
};

@Injectable()
export class ApkInspector {
  private readonly logger = new Logger(ApkInspector.name);

  private expectedFingerprint(app: AndroidApp): string {
    const expected = process.env[trustedFingerprint[app]]?.replace(/:/g, '').trim().toLowerCase();
    Ensure.custom(!expected || !/^[a-f0-9]{64}$/.test(expected), ErrorMessages.get('service_unavailable'), 503);
    return expected ?? '';
  }

  async checkReadiness(app: AndroidApp): Promise<void> {
    this.expectedFingerprint(app);
    try {
      await Promise.all([
        run(process.env.APK_AAPT_PATH || 'aapt', ['version'], { timeout: 5000 }),
        run(process.env.APK_SIGNER_PATH || 'apksigner', ['version'], { timeout: 5000 }),
      ]);
    } catch {
      Ensure.custom(true, ErrorMessages.get('service_unavailable'), 503);
    }
  }

  async verify(content: Buffer, release: PublishReleaseDto): Promise<void> {
    const expected = this.expectedFingerprint(release.app);
    const directory = await mkdtemp(join(tmpdir(), 'platform-apk-'));
    const path = join(directory, 'release.apk');
    try {
      await writeFile(path, content);
      const badging = await run(process.env.APK_AAPT_PATH || 'aapt', ['dump', 'badging', path], { timeout: 20000 });
      const signature = await run(process.env.APK_SIGNER_PATH || 'apksigner', ['verify', '--print-certs', path], { timeout: 20000 });
      const manifest = /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m.exec(badging.stdout);
      const certificates = [...signature.stdout.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]+)\s*$/gim)];
      const valid = manifest?.[1] === applicationIds[release.app] &&
        manifest[2] === String(release.versionCode) && manifest[3] === release.version &&
        certificates.length === 1 && certificates[0][1].toLowerCase() === expected;
      Ensure.custom(!valid, ErrorMessages.get('apk_release_mismatch'), 400);
    } catch (error) {
      if (error instanceof Error && 'code' in error) {
        const unavailable = typeof error.code === 'string';
        if (unavailable) this.logger.error('Unable to run the Android SDK APK verification tools', error.code);
        Ensure.custom(true, ErrorMessages.get(unavailable ? 'service_unavailable' : 'apk_release_mismatch'), unavailable ? 503 : 400);
      }
      throw error;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
