import { Inject, Injectable } from '@nestjs/common';
import { StudentsService } from '../../students/students.service';
import { StudentQueryDto } from '../../students/dto/student-query.dto';
import type { StudentListRow } from '../../students/student.repository';
import { StudentFieldsService } from '../../student-fields/student-fields.service';
import { badge, ReportBlock, ReportBody, ReportColumn, ReportRow } from '../document/report-document';
import { GENDER_LABELS, isoDate } from '../document/report-format';
import { REPORT_ROW_LIMIT } from '../reports.rules';
import { cappedTotal, ReportBuilderGroup, ReportContext } from './report-context';
import {
  candidateBlocks,
  groupedBlocks,
  groupStudents,
  ListedStudent,
  STUDENT_GROUP_LABELS,
  yearEnrollment,
} from './student-lists';
import { groupBy } from './report-helpers';

/** Student lists (D3): bus roster, directory and exam candidates. */
@Injectable()
export class StudentListReports implements ReportBuilderGroup {
  constructor(
    @Inject(StudentsService) private readonly students: StudentsService,
    @Inject(StudentFieldsService)
    private readonly studentFields: StudentFieldsService,
  ) {}

  readonly builders = {
    'bus-roster': (ctx: ReportContext) => this.busRoster(ctx),
    'students-directory': (ctx: ReportContext) => this.directory(ctx),
    'exam-candidates': (ctx: ReportContext) => this.candidates(ctx),
  };

  /** Students of each bus (all buses, or the one chosen) with the driver and the head count. */
  private async busRoster(ctx: ReportContext): Promise<ReportBody> {
    const paginated = await this.students.findAll(
      Object.assign(new StudentQueryDto(), {
        sectionId: ctx.query.sectionId,
        busId: ctx.query.busId,
        page: 1,
        limit: REPORT_ROW_LIMIT,
      }),
    );
    cappedTotal(ctx, paginated.total);
    type Row = {
      fullName: string;
      family?: { familyName: string; phone?: string | null } | null;
      bus?: { id: number; name: string; plateNumber?: string | null; driverName?: string | null; driverPhone?: string | null } | null;
      studentEnrollments?: { section?: { name: string } | null }[];
    };
    const students = ((paginated.data || []) as unknown as Row[]).filter((s) => s.bus);
    const byBus = groupBy(students, (s) => s.bus!.id);

    const blocks: ReportBlock[] = [
      {
        type: 'stats',
        items: [
          { label: 'عدد الباصات', value: byBus.size },
          { label: 'الطلاب المسجلون بباص', value: students.length, tone: 'brand' },
        ],
      },
    ];
    for (const list of byBus.values()) {
      const bus = list[0].bus!;
      const details = [
        bus.driverName && `السائق: ${bus.driverName}`,
        bus.driverPhone && `الهاتف: ${bus.driverPhone}`,
        bus.plateNumber && `اللوحة: ${bus.plateNumber}`,
        `الركاب: ${list.length}`,
      ].filter(Boolean);
      blocks.push({
        type: 'table',
        title: `${bus.name} · ${details.join(' · ')}`,
        columns: [
          { key: 'n', title: '#', kind: 'number', width: 0.35 },
          { key: 'student', title: 'الاسم', kind: 'text', width: 1.5 },
          { key: 'section', title: 'الشعبة', kind: 'text', width: 1 },
          { key: 'family', title: 'العائلة', kind: 'text' },
          { key: 'phone', title: 'الهاتف', kind: 'phone' },
        ],
        rows: list
          .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'))
          .map((s, i) => ({
            n: i + 1,
            student: s.fullName,
            section: s.studentEnrollments?.[0]?.section?.name ?? '—',
            family: s.family?.familyName ?? '—',
            phone: s.family?.phone ?? '',
          })),
      });
    }
    if (byBus.size === 0) blocks.push({ type: 'table', columns: [{ key: 'x', title: '', kind: 'text' }], rows: [], emptyText: 'لا طلاب مسجلون بباص' });

    return {
      title: 'كشف الباصات',
      subtitle: 'طلاب كل باص مع السائق والهاتف',
      orientation: 'portrait',
      meta: [],
      blocks,
    };
  }

  private async directory(ctx: ReportContext): Promise<ReportBody> {
    const [allFields, paginated] = await Promise.all([
      this.studentFields.findAll(false),
      this.students.findAll(
        Object.assign(new StudentQueryDto(), {
          sectionId: ctx.query.sectionId,
          statusId: ctx.query.statusId,
          cityId: ctx.query.cityId,
          schoolId: ctx.query.schoolId,
          busId: ctx.query.busId,
          knowWayId: ctx.query.knowWayId,
          nationalityId: ctx.query.nationalityId,
          religionId: ctx.query.religionId,
          languageId: ctx.query.languageId,
          situationId: ctx.query.situationId,
          gender: ctx.query.gender,
          examCandidate: ctx.query.examCandidate,
          customFilters: ctx.query.customFilters,
          page: 1,
          limit: REPORT_ROW_LIMIT,
        }),
      ),
    ]);

    cappedTotal(ctx, paginated.total);
    const reportFields = allFields
      .filter((f) => f.displayInReport)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const students = paginated.data || [];
    const males = students.filter((s) => s.gender === 'MALE').length;

    const columns: ReportColumn[] = [
      { key: 'n', title: '#', kind: 'number', width: 0.35 },
      { key: 'student', title: 'الاسم', kind: 'text', width: 1.5 },
      { key: 'gender', title: 'الجنس', kind: 'text', width: 0.5 },
      { key: 'family', title: 'العائلة', kind: 'text' },
      { key: 'phone', title: 'الهاتف', kind: 'phone' },
      { key: 'status', title: 'الحالة', kind: 'badge', width: 0.8 },
      { key: 'section', title: 'الشعبة', kind: 'text', width: 1 },
      { key: 'situation', title: 'الوضع', kind: 'text', width: 0.8 },
      ...reportFields.map((f) => ({
        key: `cf_${f.name}`,
        title: f.label,
        kind: 'text' as const,
      })),
    ];

    const toRow = (s: StudentListRow, n: number): ReportRow => {
      const activeEnrollment = (s.studentEnrollments || []).find(
        (e) => e.status === 'ACTIVE',
      );
      const customData = (s.customFields as Record<string, unknown>) || {};
      const row: ReportRow = {
        n,
        student: s.fullName,
        gender: GENDER_LABELS[s.gender] ?? '—',
        family: s.family?.familyName ?? '—',
        phone: s.family?.phone ?? '—',
        status: badge(s.status?.name ?? '—', 'neutral'),
        section: activeEnrollment?.section?.name ?? '—',
        situation: yearEnrollment(s)?.situation?.name ?? '—',
      };

      for (const f of reportFields) {
        const val = customData[f.name];
        if (val === undefined || val === null || String(val).trim() === '') {
          row[`cf_${f.name}`] = '—';
        } else if (f.type === 'BOOLEAN') {
          row[`cf_${f.name}`] = val === true || val === 'true' ? 'نعم' : 'لا';
        } else if (f.type === 'DATE') {
          row[`cf_${f.name}`] = isoDate(val as string | Date);
        } else {
          row[`cf_${f.name}`] = String(val);
        }
      }

      return row;
    };
    const groupBy = ctx.query.groupBy;
    const listBlocks: ReportBlock[] = groupBy
      ? groupedBlocks(students, groupBy, columns, toRow)
      : [{ type: 'table', columns, rows: students.map((s, i) => toRow(s, i + 1)), emptyText: 'لا يوجد طلاب يطابقون هذه المعايير' }];

    return {
      title: 'قائمة الطلاب',
      subtitle: 'دليل الطلاب مع بيانات التواصل والشعب والحقول المخصصة',
      orientation: reportFields.length > 2 ? 'landscape' : 'portrait',
      meta: [
        ...(ctx.year ? [{ label: 'السنة الدراسية', value: ctx.year.name }] : []),
        { label: 'إجمالي النتائج', value: String(paginated.total) },
        ...(groupBy ? [{ label: 'التجميع حسب', value: STUDENT_GROUP_LABELS[groupBy] }] : []),
      ],
      blocks: [
        {
          type: 'stats',
          items: [
            { label: 'عدد الطلاب', value: paginated.total, tone: 'brand' },
            { label: 'ذكور', value: males, tone: 'info' },
            { label: 'إناث', value: students.length - males, tone: 'info' },
          ],
        },
        ...listBlocks,
      ],
    };
  }

  /**
   * Candidates of the official exams this year (enrollment flag), grouped by exam
   * language then gender. `languageId` filters on the EXAM language here.
   */
  private async candidates(ctx: ReportContext): Promise<ReportBody> {
    const paginated = await this.students.findAll(
      Object.assign(new StudentQueryDto(), {
        sectionId: ctx.query.sectionId,
        gender: ctx.query.gender,
        examCandidate: true,
        page: 1,
        limit: REPORT_ROW_LIMIT,
      }),
    );
    cappedTotal(ctx, paginated.total);
    const all = (paginated.data || []) as unknown as ListedStudent[];
    const students = ctx.query.languageId
      ? all.filter((s) => yearEnrollment(s)?.examLanguage?.id === ctx.query.languageId)
      : all;
    const languages = groupStudents(students, (s) => yearEnrollment(s)?.examLanguage?.name ?? 'غير محدد');
    return {
      title: 'المتقدمون للامتحان',
      subtitle: 'قوائم المتقدمين للامتحانات الرسمية حسب لغة الامتحان والجنس',
      orientation: 'landscape',
      meta: ctx.year ? [{ label: 'السنة الدراسية', value: ctx.year.name }] : [],
      blocks: [
        {
          type: 'stats',
          items: [
            { label: 'عدد المتقدمين', value: students.length, tone: 'brand' },
            ...languages.map(([name, list]) => ({ label: name, value: list.length, tone: 'info' as const })),
          ],
        },
        ...(students.length ? candidateBlocks(students) : [{ type: 'note' as const, tone: 'neutral' as const, text: 'لا يوجد متقدمون للامتحان هذه السنة' }]),
      ],
    };
  }
}
