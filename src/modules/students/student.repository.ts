import { Inject, Injectable } from '@nestjs/common';
import { EnrollmentStatus, Gender, Prisma, Student } from '@prisma/client';
import { ContextScopedRepository } from '../../database/context-scoped.repository';
import { PrismaService } from '../../database/prisma.service';
import { StudentQueryDto } from './dto/student-query.dto';
import { PaginatedResult } from '../../common/pagination/paginated-result';
import { StudentDeletionReport } from './dto/student-deletion-report.dto';

/** Reference-data links returned with every student (id + display fields). */
const STUDENT_REFERENCE_INCLUDE = {
  city: { select: { id: true, name: true } },
  school: { select: { id: true, name: true } },
  bus: { select: { id: true, name: true, plateNumber: true, driverName: true, driverPhone: true } },
  knowWay: { select: { id: true, name: true } },
  status: { select: { id: true, name: true, tone: true } },
  nationality: { select: { id: true, name: true } },
  religion: { select: { id: true, name: true } },
  language: { select: { id: true, name: true } },
} as const;

/** What a student list row carries: family, branch, references and the context year's enrollment. */
function studentListInclude(contextYearId: number | null) {
  return {
    family: {
      select: {
        id: true,
        familyName: true,
        fatherName: true,
        motherName: true,
        phone: true,
      },
    },
    branch: {
      select: {
        id: true,
        name: true,
      },
    },
    ...STUDENT_REFERENCE_INCLUDE,
    // Only the enrollment of the context year (one per student per year)
    studentEnrollments: {
      where: { academicYearId: contextYearId ?? -1 },
      include: {
        situation: { select: { id: true, name: true } },
        examLanguage: { select: { id: true, name: true } },
        section: {
          select: {
            id: true,
            name: true,
            grade: true,
          },
        },
        academicYear: {
          select: {
            id: true,
            name: true,
            isCurrent: true,
          },
        },
      },
    },
  } satisfies Prisma.StudentInclude;
}

export type StudentListRow = Prisma.StudentGetPayload<{
  include: ReturnType<typeof studentListInclude>;
}>;

/** A student as the mobile apps read it (branch, status, bus, family, current enrollment). */
export interface MobileStudentRow {
  id: number;
  fullName: string;
  gender: Gender;
  birthDate: Date;
  branchId: number;
  branch: { id: number; name: string };
  status: { id: number; name: string } | null;
  bus: {
    id: number;
    name: string;
    driverName: string | null;
    driverPhone: string | null;
  } | null;
  family: { id: number; familyName: string; phone: string | null };
  /** The ACTIVE enrollment of the latest year (at most one). */
  studentEnrollments: {
    id: number;
    sectionId: number;
    academicYearId: number;
    section: { id: number; name: string };
  }[];
}

/** Who a mobile caller owns: the students of their families, or themselves. */
export type MobileStudentOwner =
  | { familyIds: number[]; userId?: undefined }
  | { userId: number; familyIds?: undefined };

@Injectable()
export class StudentRepository extends ContextScopedRepository<Student> {
  protected override readonly branchKey = 'branchId';
  protected override readonly softDelete = true;
  protected override readonly audited = true;

  constructor(@Inject(PrismaService) prisma: PrismaService) {
    super(prisma, 'student');
  }

  /**
   * Students of the header branch and context year.
   * `contextYearId` (header year, else current year) restricts the list to
   * students enrolled in that year plus new students never enrolled anywhere
   * (or, with `unassigned`, students not enrolled in that year).
   * null = no year yet (falls back to all branch students).
   */
  async findFiltered(
    query: StudentQueryDto,
    contextYearId: number | null,
    customFilters?: Record<string, unknown>,
  ): Promise<PaginatedResult<StudentListRow>> {
    const instituteId = this.getInstituteId();
    const where: Prisma.StudentWhereInput = { instituteId };

    if (query.familyId !== undefined) {
      where.familyId = query.familyId;
    }
    if (query.statusId !== undefined) where.statusId = query.statusId;
    if (query.busId !== undefined) where.busId = query.busId;
    if (query.cityId !== undefined) where.cityId = query.cityId;
    if (query.schoolId !== undefined) where.schoolId = query.schoolId;
    if (query.knowWayId !== undefined) where.knowWayId = query.knowWayId;
    if (query.nationalityId !== undefined) where.nationalityId = query.nationalityId;
    if (query.religionId !== undefined) where.religionId = query.religionId;
    if (query.languageId !== undefined) where.languageId = query.languageId;
    if (query.gender !== undefined) where.gender = query.gender;

    const andConditions: Prisma.StudentWhereInput[] = [];
    if (query.sectionId !== undefined) {
      andConditions.push({
        studentEnrollments: { some: { sectionId: query.sectionId } },
      });
    } else if (query.unassigned && contextYearId !== null) {
      andConditions.push({
        studentEnrollments: { none: { academicYearId: contextYearId } },
      });
    } else if (contextYearId !== null) {
      // Enrolled in the year, or registered but never enrolled yet (a new
      // student must not vanish until they are added to a section)
      andConditions.push({
        OR: [
          { studentEnrollments: { some: { academicYearId: contextYearId } } },
          { studentEnrollments: { none: {} } },
        ],
      });
    }

    // Per-year enrollment data: in the chosen section, else in the context year
    if (query.situationId !== undefined || query.examCandidate !== undefined) {
      andConditions.push({
        studentEnrollments: {
          some: {
            ...(query.sectionId !== undefined
              ? { sectionId: query.sectionId }
              : contextYearId !== null && { academicYearId: contextYearId }),
            ...(query.situationId !== undefined && { situationId: query.situationId }),
            ...(query.examCandidate !== undefined && { isExamCandidate: query.examCandidate }),
          },
        },
      });
    }

    if (customFilters && Object.keys(customFilters).length > 0) {
      for (const [key, value] of Object.entries(customFilters)) {
        andConditions.push({
          customFields: {
            path: [key],
            equals: value as Prisma.InputJsonValue,
          },
        });
      }
    }

    if (andConditions.length > 0) where.AND = andConditions;

    if (query.search && query.search.trim()) {
      const q = query.search.trim();
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { family: { familyName: { contains: q, mode: 'insensitive' } } },
        { family: { fatherName: { contains: q, mode: 'insensitive' } } },
        { family: { phone: { contains: q } } },
      ];
    }

    const scopedWhere = this.scopeWhere(where as Record<string, unknown>);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.client.student.findMany({
        where: scopedWhere,
        include: studentListInclude(contextYearId),
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.client.student.count({
        where: scopedWhere,
      }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
      data,
      total,
      page,
      limit,
      totalPages: totalPages > 0 ? totalPages : 1,
    };
  }

  async findStudentById(id: number) {
    const instituteId = this.getInstituteId();
    return this.client.student.findFirst({
      where: this.scopeWhere({ id, instituteId }),
      include: {
        family: true,
        branch: true,
        ...STUDENT_REFERENCE_INCLUDE,
        studentEnrollments: {
          include: {
            section: true,
            academicYear: true,
            situation: { select: { id: true, name: true } },
            examLanguage: { select: { id: true, name: true } },
          },
        },
        examResults: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        lessonAttendance: {
          take: 15,
          orderBy: { markedAt: 'desc' },
        },
      },
    });
  }

  /**
   * Live students owned by a guardian (their families) or by a student
   * account, optionally one id. Tenant scope always applies; the branch
   * scope applies only if the request context carries one (mobile callers
   * clear it, see MobileContextService).
   */
  async findForMobile(
    owner: MobileStudentOwner,
    studentId?: number,
  ): Promise<MobileStudentRow[]> {
    if (owner.familyIds && owner.familyIds.length === 0) return [];
    const ownership = owner.familyIds
      ? { familyId: { in: owner.familyIds }, family: { deletedAt: null } }
      : { userId: owner.userId };
    return this.client.student.findMany({
      where: this.scopeWhere({
        ...ownership,
        ...(studentId !== undefined && { id: studentId }),
      }),
      select: {
        id: true,
        fullName: true,
        gender: true,
        birthDate: true,
        branchId: true,
        branch: { select: { id: true, name: true } },
        status: { select: { id: true, name: true } },
        bus: {
          select: { id: true, name: true, driverName: true, driverPhone: true },
        },
        family: { select: { id: true, familyName: true, phone: true } },
        studentEnrollments: {
          where: { status: EnrollmentStatus.ACTIVE },
          orderBy: { academicYear: { startDate: 'desc' } },
          take: 1,
          select: {
            id: true,
            sectionId: true,
            academicYearId: true,
            section: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { fullName: 'asc' },
    }) as Promise<MobileStudentRow[]>;
  }

  /** Students without an enrollment in the year (branch from the header). */
  async countUnassigned(academicYearId: number): Promise<number> {
    return this.count({ studentEnrollments: { none: { academicYearId } } });
  }

  /** Students registered since an instant (branch from the header). */
  async countCreatedSince(since: Date): Promise<number> {
    return this.count({ createdAt: { gte: since } });
  }

  /** Counts of records attached to a student (used before soft delete). */
  async getDeletionReport(studentId: number): Promise<StudentDeletionReport> {
    const instituteId = this.getInstituteId();
    const where = { instituteId, studentId };
    const [
      enrollments,
      examResults,
      attendance,
      subscriptions,
      payments,
    ] = await Promise.all([
      this.client.studentEnrollment.count({ where }),
      this.client.examResult.count({ where }),
      // Daily attendance is the attendance the institute records (lesson attendance is unused)
      this.client.dailyAttendance.count({ where }),
      this.client.studentSubscription.count({ where }),
      this.client.payment.count({
        where: { instituteId, subscription: { studentId } },
      }),
    ]);
    return {
      studentId,
      enrollments,
      examResults,
      attendance,
      subscriptions,
      payments,
    };
  }
}
