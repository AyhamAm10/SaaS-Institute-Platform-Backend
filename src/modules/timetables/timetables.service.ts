import { Inject, Injectable, Optional } from '@nestjs/common';
import { StudyNotificationEventsService } from '../notifications/study-notification-events.service';
import { TeacherAssignment, TeacherAvailability } from '@prisma/client';
import { TimetableRepository } from './timetable.repository';
import { TimetableEntryRepository } from './timetable-entry.repository';
import { TimetableConflictService } from './services/timetable-conflict.service';
import {
  SchedulerResult,
  TimetableSchedulerService,
} from './services/timetable-scheduler.service';
import { InstituteScheduleConfigService } from '../institute-schedule-config/institute-schedule-config.service';
import { SectionRepository } from '../sections/section.repository';
import { TeacherScopeService } from '../sections/teacher-scope.service';
import { SectionSubjectRepository } from '../sections/section-subject.repository';
import { TeacherRepository } from '../teachers/teacher.repository';
import { TeacherAssignmentRepository } from '../teachers/teacher-assignment.repository';
import { TeacherAvailabilityRepository } from '../teachers/teacher-availability.repository';
import { RoomRepository } from '../rooms/room.repository';
import { RoomAvailabilityRepository } from '../rooms/room-availability.repository';
import { AcademicYearRepository } from '../academic-years/academic-year.repository';
import { TransactionHelper } from '../../database/transaction.helper';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { RequestContext } from '../../context/request-context';
import { GenerateTimetableDto } from './dto/generate-timetable.dto';
import { SaveTimetableEntryDto } from './dto/save-timetable-entry.dto';
import { LockService } from '../../infrastructure/lock/lock.service';
import { LockKeys } from '../../infrastructure/lock/lock-keys';

/** One section's outcome of a generation run. */
export interface SectionGenerationResult {
  sectionId: number;
  sectionName: string;
  success: boolean;
  totalGenerated: number;
  totalConflicts: number;
  conflicts: SchedulerResult['conflicts'];
  unassignedRequirements: SchedulerResult['unassignedRequirements'];
  unassigned: SchedulerResult['unassignedRequirements'];
  timetable: unknown;
}

@Injectable()
export class TimetablesService {
  constructor(
    @Inject(TimetableRepository)
    private readonly timetableRepository: TimetableRepository,
    @Inject(TimetableEntryRepository)
    private readonly entryRepository: TimetableEntryRepository,
    @Inject(TimetableConflictService)
    private readonly conflictService: TimetableConflictService,
    @Inject(TimetableSchedulerService)
    private readonly schedulerService: TimetableSchedulerService,
    @Inject(InstituteScheduleConfigService)
    private readonly configService: InstituteScheduleConfigService,
    @Inject(SectionRepository)
    private readonly sectionRepository: SectionRepository,
    @Inject(SectionSubjectRepository)
    private readonly sectionSubjectRepository: SectionSubjectRepository,
    @Inject(TeacherRepository)
    private readonly teacherRepository: TeacherRepository,
    @Inject(TeacherAssignmentRepository)
    private readonly teacherAssignmentRepository: TeacherAssignmentRepository,
    @Inject(TeacherAvailabilityRepository)
    private readonly teacherAvailabilityRepository: TeacherAvailabilityRepository,
    @Inject(RoomRepository)
    private readonly roomRepository: RoomRepository,
    @Inject(RoomAvailabilityRepository)
    private readonly roomAvailabilityRepository: RoomAvailabilityRepository,
    @Inject(AcademicYearRepository)
    private readonly academicYearRepository: AcademicYearRepository,
    @Inject(TransactionHelper)
    private readonly transactionHelper: TransactionHelper,
    @Inject(LockService)
    private readonly lockService: LockService,
    @Inject(TeacherScopeService)
    private readonly teacherScope: TeacherScopeService,
    /** Optional so unit tests that do not cover notifications need no mock. */
    @Optional()
    @Inject(StudyNotificationEventsService)
    private readonly events?: StudyNotificationEventsService,
  ) {}

  /**
   * Retrieve timetable with full entries and conflict detection report.
   */
  /**
   * Read-only entries of a year for reports (D3): a section, a teacher, or
   * every section (teacher load). Never creates a timetable.
   */
  async getEntriesForReport(
    academicYearId: number,
    filter: { sectionId?: number; teacherId?: number; branchId?: number },
  ) {
    return this.entryRepository.findForReport(academicYearId, filter);
  }

  async getTimetable(academicYearId?: number, sectionId?: number) {
    const targetYearId =
      academicYearId ??
      RequestContext.getAcademicYearId() ??
      (await this.academicYearRepository.getOrCreateCurrentYear()).id;

    const section = await this.sectionRepository.findById(sectionId || 0);
    Ensure.exists(section, 'Section');
    // A teacher reads only the timetables of the sections they teach in (role.md §8.6)
    await this.teacherScope.assertTeachesSection(section.id);

    const contextBranchId = RequestContext.getBranchId();
    Ensure.custom(
      Boolean(contextBranchId && section.branchId !== contextBranchId),
      ErrorMessages.get('section_branch_mismatch'),
      400,
    );

    const year = await this.academicYearRepository.findById(targetYearId);
    Ensure.exists(year, 'Academic year');

    let timetable = await this.timetableRepository.findBySectionAndYear(
      section.id,
      targetYearId,
    );

    if (!timetable) {
      timetable = await this.timetableRepository.upsertTimetable(
        targetYearId,
        section.id,
        `جدول ${section.name}`,
      );
    }

    const fullTimetable = await this.timetableRepository.findWithEntries(
      timetable.id,
    );
    const entries = fullTimetable?.entries || [];

    // All institute entries for cross-section collision checks
    const allInstituteEntries =
      await this.entryRepository.findInstituteEntriesForYear(targetYearId);
    const sectionSubjects =
      await this.sectionSubjectRepository.findSubjectsBySection(section.id);

    // Retrieve teacher assignments & availabilities for assigned teachers
    const teacherIds: number[] = Array.from(
      new Set(
        entries
          .map((e: { teacherId?: number | null }) => e.teacherId)
          .filter((id: unknown): id is number => typeof id === 'number'),
      ),
    );
    const teacherAvailabilities: TeacherAvailability[] = [];
    const teacherAssignments: TeacherAssignment[] = [];

    for (const tId of teacherIds) {
      const wins = await this.teacherAvailabilityRepository.findByTeacher(tId);
      teacherAvailabilities.push(...wins);
      const assigns = await this.teacherAssignmentRepository.findByTeacher(tId);
      teacherAssignments.push(...assigns);
    }

    const roomAvailabilities = await this.roomAvailabilityRepository.findMany(
      {},
    );
    const scheduleConfig = await this.configService.getConfig();

    const conflicts = this.conflictService.detectConflicts({
      entries: entries.map((e) => ({
        id: e.id,
        timetableId: e.timetableId,
        sectionId: section.id,
        sectionName: section.name,
        academicBranchId: section.academicBranchId,
        subjectId: e.subjectId,
        subjectName: e.subject?.name,
        teacherId: e.teacherId,
        teacherName: e.teacher?.user?.fullName,
        roomId: e.roomId,
        roomName: e.room?.name,
        dayOfWeek: e.dayOfWeek,
        periodNumber: e.periodNumber,
        startTime: e.startTime,
        endTime: e.endTime,
        isLocked: e.isLocked,
      })),
      allInstituteEntries: allInstituteEntries.map((e) => ({
        id: e.id,
        timetableId: e.timetableId,
        sectionId: e.timetable.sectionId,
        subjectId: e.subjectId,
        teacherId: e.teacherId,
        roomId: e.roomId,
        dayOfWeek: e.dayOfWeek,
        startTime: e.startTime,
        endTime: e.endTime,
      })),
      sectionSubjects: sectionSubjects.map((ss) => ({
        sectionId: ss.sectionId,
        subjectId: ss.subjectId,
        subjectName: ss.subject?.name,
        weeklyPeriods: ss.weeklyPeriods || 1,
        teacherId: ss.teacherId,
      })),
      teacherAssignments,
      teacherAvailabilities,
      roomAvailabilities,
      scheduleConfig,
    });

    return {
      ...fullTimetable,
      id: timetable.id,
      conflicts,
      stats: {
        totalEntries: entries.length,
        lockedEntries: entries.filter((e) => e.isLocked).length,
        hardConflicts: conflicts.filter((c) => c.severity === 'HARD').length,
        softConflicts: conflicts.filter((c) => c.severity === 'SOFT').length,
      },
    };
  }

  /**
   * Automatically generate timetable for a section using CSP solver.
   * Runs under a per-academic-year lock: concurrent generations would assign
   * the same teachers / rooms twice (409 if one is already running).
   */
  async generateTimetable(dto: GenerateTimetableDto) {
    const targetYearId =
      dto.academicYearId ??
      RequestContext.getAcademicYearId() ??
      (await this.academicYearRepository.getOrCreateCurrentYear()).id;

    return this.lockService.withLock(
      LockKeys.timetableGeneration,
      [targetYearId],
      () => this.runGeneration(dto, targetYearId),
    );
  }

  private async runGeneration(dto: GenerateTimetableDto, targetYearId: number) {
    const year = await this.academicYearRepository.findById(targetYearId);
    Ensure.exists(year, 'Academic year');

    // Single section or multi section
    let targetSectionIds = dto.sectionId
      ? [dto.sectionId]
      : dto.sectionIds && dto.sectionIds.length > 0
        ? dto.sectionIds
        : [];

    if (targetSectionIds.length === 0) {
      const yearSections =
        await this.sectionRepository.findByAcademicYear(targetYearId);
      targetSectionIds = yearSections.map((s) => s.id);
    }

    Ensure.custom(
      targetSectionIds.length === 0,
      'لا توجد شُعب دراسية مسجلة في هذا العام الدراسي لتوليد جدول لها',
      400,
    );

    const scheduleConfig = await this.configService.getConfig();

    const results: SectionGenerationResult[] = [];

    for (const secId of targetSectionIds) {
      const section = await this.sectionRepository.findById(secId);
      if (!section) continue;

      const contextBranchId = RequestContext.getBranchId();
      Ensure.custom(
        Boolean(contextBranchId && section.branchId !== contextBranchId),
        ErrorMessages.get('section_branch_mismatch'),
        400,
      );

      let timetable = await this.timetableRepository.findBySectionAndYear(
        secId,
        targetYearId,
      );

      if (!timetable) {
        timetable = await this.timetableRepository.upsertTimetable(
          targetYearId,
          secId,
          `جدول ${section.name}`,
        );
      }

      const existingFull = await this.timetableRepository.findWithEntries(
        timetable.id,
      );
      const existingEntries = existingFull?.entries || [];

      // Section subjects with quota and teacher
      const sectionSubjects =
        await this.sectionSubjectRepository.findSubjectsBySection(secId);

      // Load all teachers, assignments, availabilities, rooms
      const teachers = await this.teacherRepository.findMany({
        where: { isActive: true },
      });
      const teacherAssignments =
        await this.teacherAssignmentRepository.findMany({});
      const teacherAvailabilities =
        await this.teacherAvailabilityRepository.findMany({});
      const rooms = await this.roomRepository.findMany({
        where: { branchId: section.branchId },
      });
      const roomAvailabilities = await this.roomAvailabilityRepository.findMany(
        {},
      );

      // Load all entries in institute for other sections to prevent collisions
      const allInstituteEntries =
        await this.entryRepository.findInstituteEntriesForYear(targetYearId);
      const otherSectionEntries = allInstituteEntries.filter(
        (e) => e.timetable?.sectionId !== secId,
      );

      // Run solver
      const solveResult = await this.schedulerService.solve({
        sections: [section],
        sectionSubjects: sectionSubjects.map((ss) => ({
          id: ss.id,
          sectionId: ss.sectionId,
          subjectId: ss.subjectId,
          subjectName: ss.subject?.name,
          teacherId: ss.teacherId,
          weeklyPeriods: ss.weeklyPeriods || 1,
        })),
        teachers: teachers.map((t) => ({ id: t.id })),
        teacherAssignments,
        teacherAvailabilities,
        rooms: rooms.map((r) => ({
          id: r.id,
          name: r.name,
          capacity: r.capacity,
        })),
        roomAvailabilities,
        scheduleConfig,
        existingEntries: [
          ...existingEntries.map((e) => ({
            id: e.id,
            timetableId: e.timetableId,
            sectionId: secId,
            subjectId: e.subjectId,
            teacherId: e.teacherId,
            roomId: e.roomId,
            dayOfWeek: e.dayOfWeek,
            periodNumber: e.periodNumber,
            startTime: e.startTime,
            endTime: e.endTime,
            isLocked: dto.lockExisting ? true : Boolean(e.isLocked),
          })),
          ...otherSectionEntries.map((e) => ({
            id: e.id,
            timetableId: e.timetableId,
            sectionId: e.timetable?.sectionId,
            subjectId: e.subjectId,
            teacherId: e.teacherId,
            roomId: e.roomId,
            dayOfWeek: e.dayOfWeek,
            periodNumber: e.periodNumber,
            startTime: e.startTime,
            endTime: e.endTime,
            isLocked: true, // Treat other sections as locked constraints
          })),
        ],
        options: {
          incremental: dto.incremental,
        },
      });

      // Filter entries belonging to THIS section
      const sectionGeneratedEntries = solveResult.entries.filter(
        (e) => e.sectionId === secId,
      );

      // Persist in transaction
      await this.transactionHelper.executeInTransaction(async () => {
        if (dto.lockExisting) {
          const client = this.entryRepository.rawClient;
          await client.timetableEntry.updateMany({
            where: {
              instituteId: this.timetableRepository.getInstituteId(),
              timetableId: timetable.id,
            },
            data: {
              isLocked: true,
            },
          });
        }
        await this.entryRepository.replaceUnlockedEntries(
          timetable.id,
          sectionGeneratedEntries.filter((e) => !e.isLocked),
        );
      });

      const updated = await this.getTimetable(targetYearId, secId);
      if (sectionGeneratedEntries.length > 0) {
        this.announceChange(
          section.id,
          section.name,
          sectionSubjects.flatMap((ss: { teacherId?: number | null }) => (ss.teacherId ? [ss.teacherId] : [])),
        );
      }
      results.push({
        sectionId: secId,
        sectionName: section.name,
        success: solveResult.success,
        totalGenerated: sectionGeneratedEntries.length,
        totalConflicts: solveResult.conflicts.length,
        conflicts: solveResult.conflicts,
        unassignedRequirements: solveResult.unassignedRequirements,
        unassigned: solveResult.unassignedRequirements,
        timetable: updated,
      });
    }

    if (targetSectionIds.length === 1) {
      return results[0];
    }

    const totalGenerated = results.reduce(
      (acc, r) => acc + (r.totalGenerated || 0),
      0,
    );
    const totalConflicts = results.reduce(
      (acc, r) => acc + (r.totalConflicts || 0),
      0,
    );
    const allConflicts = results.flatMap((r) => r.conflicts || []);
    const allUnassigned = results.flatMap(
      (r) => r.unassignedRequirements || [],
    );

    return {
      success: results.every((r) => r.success),
      totalGenerated,
      totalConflicts,
      conflicts: allConflicts,
      unassignedRequirements: allUnassigned,
      sections: results,
    };
  }

  /**
   * Save or update an individual timetable entry manually.
   */
  async saveEntry(
    timetableId: number,
    dto: SaveTimetableEntryDto,
    entryId?: number,
  ) {
    const timetable = await this.timetableRepository.findById(timetableId);
    Ensure.exists(timetable, 'Timetable');

    const section = await this.sectionRepository.findById(timetable.sectionId);
    Ensure.exists(section, 'Section');

    const contextBranchId = RequestContext.getBranchId();
    Ensure.custom(
      Boolean(contextBranchId && section.branchId !== contextBranchId),
      ErrorMessages.get('section_branch_mismatch'),
      400,
    );

    const teacher = await this.teacherRepository.findById(dto.teacherId);
    Ensure.exists(teacher, 'Teacher');
    Ensure.custom(
      !teacher.isActive,
      ErrorMessages.get('teacher_inactive'),
      400,
    );

    // Verify teacher is assigned to this section's branch
    const client = this.timetableRepository.rawClient;
    const branchTeacherCount = await client.branchTeacher.count({
      where: {
        instituteId: this.timetableRepository.getInstituteId(),
        teacherId: dto.teacherId,
        branchId: section.branchId,
      },
    });
    Ensure.custom(
      branchTeacherCount === 0,
      ErrorMessages.get('teacher_not_assigned_to_branch'),
      400,
    );

    if (dto.roomId) {
      const room = await this.roomRepository.findById(dto.roomId);
      Ensure.exists(room, 'Room');
      Ensure.custom(
        room.branchId !== section.branchId,
        ErrorMessages.get('room_branch_mismatch'),
        400,
      );
    }

    const teacherIds = [dto.teacherId];
    if (entryId) {
      const existing = await this.entryRepository.findById(entryId);
      Ensure.exists(existing, 'Timetable entry');
      teacherIds.push(existing.teacherId);
      await this.entryRepository.updateEntry(entryId, dto);
    } else {
      await this.entryRepository.createEntry(timetableId, dto);
    }
    this.announceChange(section.id, section.name, teacherIds);

    return this.getTimetable(timetable.academicYearId, timetable.sectionId);
  }

  /**
   * Delete an individual timetable entry.
   */
  async deleteEntry(timetableId: number, entryId: number) {
    const timetable = await this.timetableRepository.findById(timetableId);
    Ensure.exists(timetable, 'Timetable');

    const section = await this.sectionRepository.findById(timetable.sectionId);
    Ensure.exists(section, 'Section');

    const contextBranchId = RequestContext.getBranchId();
    Ensure.custom(
      Boolean(contextBranchId && section.branchId !== contextBranchId),
      ErrorMessages.get('section_branch_mismatch'),
      400,
    );

    const entry = await this.entryRepository.findById(entryId);
    Ensure.exists(entry, 'Timetable entry');

    await this.entryRepository.deleteEntry(entryId);
    this.announceChange(section.id, section.name, [entry.teacherId]);
    return this.getTimetable(timetable.academicYearId, timetable.sectionId);
  }

  /** Students, families and the teachers concerned hear that the timetable changed (once a day). */
  private announceChange(sectionId: number, sectionName: string, teacherIds: number[]): void {
    void this.events?.timetableChanged({
      sectionId,
      sectionName,
      teacherIds: [...new Set(teacherIds)],
      date: new Date().toISOString().slice(0, 10),
    });
  }

  /**
   * Toggle lock status on an entry for incremental scheduling.
   */
  async toggleLock(timetableId: number, entryId: number, isLocked: boolean) {
    const timetable = await this.timetableRepository.findById(timetableId);
    Ensure.exists(timetable, 'Timetable');

    const section = await this.sectionRepository.findById(timetable.sectionId);
    Ensure.exists(section, 'Section');

    const contextBranchId = RequestContext.getBranchId();
    Ensure.custom(
      Boolean(contextBranchId && section.branchId !== contextBranchId),
      ErrorMessages.get('section_branch_mismatch'),
      400,
    );

    const entry = await this.entryRepository.findById(entryId);
    Ensure.exists(entry, 'Timetable entry');

    await this.entryRepository.toggleLock(entryId, isLocked);
    return this.getTimetable(timetable.academicYearId, timetable.sectionId);
  }

  /**
   * Get conflict audit report for a timetable.
   */
  async getConflicts(timetableId: number) {
    const timetable = await this.timetableRepository.findById(timetableId);
    Ensure.exists(timetable, 'Timetable');

    const section = await this.sectionRepository.findById(timetable.sectionId);
    Ensure.exists(section, 'Section');

    const contextBranchId = RequestContext.getBranchId();
    Ensure.custom(
      Boolean(contextBranchId && section.branchId !== contextBranchId),
      ErrorMessages.get('section_branch_mismatch'),
      400,
    );

    const result = await this.getTimetable(
      timetable.academicYearId,
      timetable.sectionId,
    );
    return result.conflicts;
  }
}
