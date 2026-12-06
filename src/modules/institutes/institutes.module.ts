import { Module } from '@nestjs/common';
import { InstitutesController } from './institutes.controller';
import { InstitutesService } from './institutes.service';
import { InstituteRepository } from './institute.repository';
import { InstituteClockService } from './institute-clock.service';
import { UsersModule } from '../users/users.module';
import { AcademicBranchesModule } from '../academic-branches/academic-branches.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [UsersModule, AcademicBranchesModule, ReferenceDataModule, StorageModule],
  controllers: [InstitutesController],
  providers: [InstitutesService, InstituteRepository, InstituteClockService],
  exports: [InstitutesService, InstituteRepository, InstituteClockService],
})
export class InstitutesModule {}
