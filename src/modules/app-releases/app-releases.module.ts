import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { ApkInspector } from './apk-inspector';
import { AppReleasesController } from './app-releases.controller';
import { AppReleasesRepository } from './app-releases.repository';
import { AppReleasesService } from './app-releases.service';

@Module({
  imports: [PrismaModule, StorageModule],
  controllers: [AppReleasesController],
  providers: [ApkInspector, AppReleasesRepository, AppReleasesService],
})
export class AppReleasesModule {}
