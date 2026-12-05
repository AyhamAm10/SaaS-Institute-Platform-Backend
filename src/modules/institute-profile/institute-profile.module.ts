import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CacheModule } from '../../infrastructure/cache/cache.module';
import { InstituteProfileController } from './institute-profile.controller';
import { InstituteProfileService } from './institute-profile.service';
import { InstituteProfileRepository } from './institute-profile.repository';
import { InstituteBrandingController } from './institute-branding.controller';
import { InstituteLogoService } from './institute-logo.service';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [PrismaModule, CacheModule, StorageModule],
  controllers: [InstituteProfileController, InstituteBrandingController],
  providers: [InstituteProfileService, InstituteProfileRepository, InstituteLogoService],
  exports: [InstituteProfileService, InstituteProfileRepository],
})
export class InstituteProfileModule {}
