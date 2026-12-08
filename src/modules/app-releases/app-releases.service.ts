import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type AndroidRelease } from '@prisma/client';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { StorageService } from '../storage/storage.service';
import { TransactionHelper } from '../../database/transaction.helper';
import type { IncomingFile } from '../storage/dto/upload-file.dto';
import { ApkInspector } from './apk-inspector';
import { AppReleasesRepository } from './app-releases.repository';
import { AndroidApp, PublishReleaseDto } from './dto/app-release.dto';

export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';
export const MAX_APK_BYTES = 200 * 1024 * 1024;
export type IncomingApk = IncomingFile & { originalname: string };

function publicRelease({ app, version, versionCode, releaseNotes, size, createdAt }: AndroidRelease) {
  return { app, version, versionCode, releaseNotes, size, publishedAt: createdAt, downloadPath: `/app-releases/${app}/download?versionCode=${versionCode}` };
}

@Injectable()
export class AppReleasesService {
  constructor(
    @Inject(AppReleasesRepository) private readonly repository: AppReleasesRepository,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ApkInspector) private readonly inspector: ApkInspector,
    @Inject(TransactionHelper) private readonly transaction: TransactionHelper,
  ) {}

  async publish(dto: PublishReleaseDto, file?: IncomingApk): Promise<ReturnType<typeof publicRelease>> {
    Ensure.required(file, 'file');
    Ensure.custom(!file.originalname.toLowerCase().endsWith('.apk'), ErrorMessages.get('apk_release_mismatch'), 400);
    await this.inspector.verify(file.buffer, dto);
    const fileName = `${randomUUID()}.apk`;
    await this.storage.putAndroidRelease(fileName, file.buffer, APK_CONTENT_TYPE);
    try {
      const row = await this.transaction.executeInTransaction(async () => {
        const current = await this.repository.active(dto.app);
        Ensure.custom(Boolean(current && current.versionCode >= dto.versionCode), ErrorMessages.get('apk_release_order'), 409);
        return this.repository.publish({
          app: dto.app, version: dto.version, versionCode: dto.versionCode, releaseNotes: dto.releaseNotes,
          mandatory: dto.policy === 'mandatory', size: file.size, fileName, originalName: file.originalname.slice(-255),
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return publicRelease(row);
    } catch (error) {
      await this.storage.deleteAndroidRelease(fileName);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        Ensure.custom(true, ErrorMessages.get('apk_release_order'), 409);
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        Ensure.custom(true, ErrorMessages.get('operation_in_progress'), 409);
      }
      throw error;
    }
  }

  async history(): Promise<Array<ReturnType<typeof publicRelease> & { id: number; active: boolean; mandatory: boolean; downloads: number; originalName: string }>> {
    const rows = await this.repository.history();
    const seen = new Set<string>();
    return rows.map((row) => {
      const active = !seen.has(row.app);
      seen.add(row.app);
      return { ...publicRelease(row), id: row.id, active, mandatory: row.mandatory, downloads: row.downloads, originalName: row.originalName };
    });
  }

  async checkReadiness(app: AndroidApp): Promise<void> {
    await this.inspector.checkReadiness(app);
  }

  async active(app: AndroidApp): Promise<ReturnType<typeof publicRelease> | null> {
    const row = await this.repository.active(app);
    return row && publicRelease(row);
  }

  async check(app: AndroidApp, installedCode: number): Promise<{ hasUpdate: boolean; isMandatory: boolean; release: ReturnType<typeof publicRelease> | null }> {
    const [active, minimum] = await Promise.all([this.repository.active(app), this.repository.minimum(app)]);
    const release = active && installedCode < active.versionCode ? publicRelease(active) : null;
    return { hasUpdate: !!release, isMandatory: Boolean(release && minimum && installedCode < minimum.versionCode), release };
  }

  async download(app: AndroidApp, versionCode?: number): Promise<{ stream: Readable; size: number; name: string }> {
    const row = versionCode ? await this.repository.byVersion(app, versionCode) : await this.repository.active(app);
    Ensure.exists(row, 'APK');
    const stream = await this.storage.readAndroidRelease(row.fileName);
    Ensure.exists(stream, 'APK');
    try {
      await this.repository.countDownload(row.id);
    } catch (error) {
      stream.destroy();
      throw error;
    }
    return { stream, size: row.size, name: `${app}-${row.versionCode}.apk` };
  }
}
