import { Inject, Injectable } from '@nestjs/common';
import { ExamSupervisor } from '@prisma/client';
import { TenantAwareRepository } from '../../database/tenant-aware.repository';
import { PrismaService } from '../../database/prisma.service';
import { dateOnly } from '../../common/time/timezone';

/** One supervision of a user, as `GET /supervision/my` returns it. */
export interface SupervisionRow {
  examId: number;
  title: string;
  /** YYYY-MM-DD */
  examDate: string;
  section: { id: number; name: string };
  subject: { id: number; name: string };
  branch: { id: number; name: string };
  /** The other supervisors of the same exam. */
  colleagues: { id: number; fullName: string }[];
}

/** Supervisors assigned to exams (rows are replaced as a whole per exam). */
@Injectable()
export class ExamSupervisorRepository extends TenantAwareRepository<ExamSupervisor> {
  // the table has no actor columns
  protected override readonly actorColumns = false;

  constructor(@Inject(PrismaService) prisma: PrismaService) {
    super(prisma, 'examSupervisor');
  }

  /** User ids currently assigned to the exam. */
  async userIdsOf(examId: number): Promise<number[]> {
    const rows: { userId: number }[] = await this.client.examSupervisor.findMany({
      where: { instituteId: this.getInstituteId(), examId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  /** Makes `userIds` exactly the supervisors of the exam. */
  async replace(examId: number, userIds: number[]): Promise<void> {
    const instituteId = this.getInstituteId();
    await this.client.examSupervisor.deleteMany({ where: { instituteId, examId, userId: { notIn: userIds } } });
    await this.client.examSupervisor.createMany({
      data: userIds.map((userId) => ({ instituteId, examId, userId })),
      skipDuplicates: true,
    });
  }

  /** Removes every supervisor of the exam (it no longer needs supervision). */
  async clear(examId: number): Promise<void> {
    await this.client.examSupervisor.deleteMany({ where: { instituteId: this.getInstituteId(), examId } });
  }

  /** The supervisions of one user from a local date on (inclusive), soonest first. */
  async upcomingOf(userId: number, from: string, take: number): Promise<SupervisionRow[]> {
    const rows: {
      exam: {
        id: number;
        title: string;
        examDate: Date;
        section: { id: number; name: string; branch: { id: number; name: string } };
        subject: { id: number; name: string };
        supervisors: { user: { id: number; fullName: string } }[];
      };
    }[] = await this.client.examSupervisor.findMany({
      where: { instituteId: this.getInstituteId(), userId, exam: { examDate: { gte: dateOnly(from) } } },
      select: {
        exam: {
          select: {
            id: true,
            title: true,
            examDate: true,
            section: { select: { id: true, name: true, branch: { select: { id: true, name: true } } } },
            subject: { select: { id: true, name: true } },
            supervisors: { select: { user: { select: { id: true, fullName: true } } } },
          },
        },
      },
      orderBy: [{ exam: { examDate: 'asc' } }, { examId: 'asc' }],
      take,
    });
    return rows.map(({ exam }) => ({
      examId: exam.id,
      title: exam.title,
      examDate: exam.examDate.toISOString().slice(0, 10),
      section: { id: exam.section.id, name: exam.section.name },
      subject: exam.subject,
      branch: exam.section.branch,
      colleagues: exam.supervisors.map((s) => s.user).filter((u) => u.id !== userId),
    }));
  }
}
