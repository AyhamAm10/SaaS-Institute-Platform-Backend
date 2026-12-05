import { Inject, Injectable } from '@nestjs/common';
import type { AndroidRelease, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SystemRepository } from '../../database/system.repository';
import { AndroidApp } from './dto/app-release.dto';

/** Android builds are owned by the platform and published globally per app. */
@Injectable()
export class AppReleasesRepository extends SystemRepository<AndroidRelease> {
  constructor(@Inject(PrismaService) prisma: PrismaService) {
    super(prisma, 'androidRelease');
  }

  active(app: AndroidApp): Promise<AndroidRelease | null> {
    return this.client.androidRelease.findFirst({ where: { app }, orderBy: { versionCode: 'desc' } });
  }

  minimum(app: AndroidApp): Promise<AndroidRelease | null> {
    return this.client.androidRelease.findFirst({ where: { app, mandatory: true }, orderBy: { versionCode: 'desc' } });
  }

  history(): Promise<AndroidRelease[]> {
    return this.client.androidRelease.findMany({ orderBy: [{ app: 'asc' }, { versionCode: 'desc' }] });
  }

  byVersion(app: AndroidApp, versionCode: number): Promise<AndroidRelease | null> {
    return this.client.androidRelease.findUnique({ where: { app_versionCode: { app, versionCode } } });
  }

  publish(data: Prisma.AndroidReleaseCreateInput): Promise<AndroidRelease> {
    return this.client.androidRelease.create({ data });
  }

  async countDownload(id: number): Promise<void> {
    await this.client.androidRelease.update({ where: { id }, data: { downloads: { increment: 1 } } });
  }
}
