import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SectionsModule } from '../sections/sections.module';
import { AcademicYearsModule } from '../academic-years/academic-years.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { StaffModule } from '../staff/staff.module';
import { InstitutesModule } from '../institutes/institutes.module';
import { ExamsController } from './exams.controller';
import { SupervisionController } from './supervision.controller';
import { ExamSupervisorRepository } from './exam-supervisor.repository';
import { ExamsService } from './exams.service';
import { ExamRepository, ExamResultRepository } from './exam.repository';

/** Exams and marks (E9). */
@Module({
  imports: [
    SectionsModule,
    AcademicYearsModule,
    ReferenceDataModule,
    EnrollmentsModule,
    NotificationsModule,
    StaffModule,
    InstitutesModule,
  ],
  controllers: [ExamsController, SupervisionController],
  providers: [ExamsService, ExamRepository, ExamResultRepository, ExamSupervisorRepository],
  exports: [ExamsService],
})
export class ExamsModule {}
