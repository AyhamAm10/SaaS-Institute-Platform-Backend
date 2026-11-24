import { Inject, Injectable } from '@nestjs/common';
import { FeesReportDataService } from '../../fees/fees-report-data.service';
import { SectionsService } from '../../sections/sections.service';
import { EnrollmentsService } from '../../enrollments/enrollments.service';
import { badge, money, ReportBody, ReportRow } from '../document/report-document';
import { CURRENCY_LABELS, dateText, isoDate, periodText } from '../document/report-format';
import { AGING_BUCKETS, agingBucket, daysBetween, percent, resolvePeriod } from '../reports.rules';
import { capped, ReportBuilderGroup, ReportContext, requireYear } from './report-context';
import { CURRENCY_ORDER, currencyStats, currencyTotals, groupBy, num, openAmount } from './report-helpers';

import { BUCKET_TONES, sumMoney, round, weekStart } from './finance-helpers';

/** Receivable reports (D3): overdue, upcoming dues, section balances, discounts, students without a contract. */
@Injectable()
export class FinanceReceivableReports implements ReportBuilderGroup {
  constructor(
    @Inject(FeesReportDataService) private readonly fees: FeesReportDataService,
    @Inject(SectionsService) private readonly sections: SectionsService,
    @Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService,
  ) {}

  readonly builders = {
    'overdue-aging': (ctx: ReportContext) => this.overdueAging(ctx),
    'upcoming-dues': (ctx: ReportContext) => this.upcomingDues(ctx),
    'section-finance': (ctx: ReportContext) => this.sectionFinance(ctx),
    discounts: (ctx: ReportContext) => this.discounts(ctx),
    'students-without-contract': (ctx: ReportContext) => this.withoutContract(ctx),
  };

  private async overdueAging(ctx: ReportContext): Promise<ReportBody> {
    const sectionName = await this.sectionName(ctx);
    const rows = capped(ctx, await this.fees.getOverdueInstallments({
      sectionId: ctx.query.sectionId,
      take: ctx.take,
    }));
    const items = rows
      .map((inst) => {
        const currency = inst.subscription.currency;
        const due = isoDate(inst.dueDate);
        return {
          inst,
          currency,
          due,
          late: daysBetween(due, ctx.today),
          bucket: agingBucket(due, ctx.today),
          open: openAmount(inst.amount, inst.paidAmount, currency),
        };
      })
      .sort((a, b) => b.late - a.late);

    const bucketRows: ReportRow[] = AGING_BUCKETS.flatMap((bucket) =>
      CURRENCY_ORDER.flatMap((currency) => {
        const list = items.filter((i) => i.bucket === bucket && i.currency === currency);
        if (list.length === 0) return [];
        return [
          {
            bucket: badge(`${bucket} يوم`, BUCKET_TONES[bucket]),
            count: list.length,
            students: new Set(list.map((i) => i.inst.subscription.student.id)).size,
            amount: sumMoney(list.map((i) => ({ amount: i.open, currency })), currency),
          },
        ];
      }),
    );

    return {
      title: 'الأقساط المتأخرة حسب المدة',
      subtitle: 'المبالغ المستحقة غير المدفوعة حتى اليوم، مرتّبة من الأقدم',
      orientation: 'landscape',
      meta: [
        { label: 'حتى تاريخ', value: dateText(ctx.today) },
        ...(sectionName ? [{ label: 'الشعبة', value: sectionName }] : []),
      ],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('إجمالي المتأخر', items.map((i) => ({ amount: i.open, currency: i.currency })), 'danger'),
            { label: 'أقساط متأخرة', value: items.length, tone: 'warning' },
            { label: 'طلاب متأخرون', value: new Set(items.map((i) => i.inst.subscription.student.id)).size, tone: 'warning' },
          ],
        },
        {
          type: 'table',
          title: 'حسب مدة التأخير',
          columns: [
            { key: 'bucket', title: 'المدة', kind: 'badge' },
            { key: 'count', title: 'الأقساط', kind: 'number' },
            { key: 'students', title: 'الطلاب', kind: 'number' },
            { key: 'amount', title: 'المبلغ', kind: 'money' },
          ],
          rows: bucketRows,
          emptyText: 'لا توجد أقساط متأخرة',
        },
        {
          type: 'table',
          title: 'التفاصيل',
          columns: [
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.5 },
            { key: 'family', title: 'ولي الأمر', kind: 'text' },
            { key: 'phone', title: 'الهاتف', kind: 'phone' },
            { key: 'section', title: 'الشعبة', kind: 'text' },
            { key: 'number', title: 'القسط', kind: 'number', width: 0.5 },
            { key: 'due', title: 'الاستحقاق', kind: 'date' },
            { key: 'late', title: 'أيام التأخير', kind: 'number', width: 0.7 },
            { key: 'amount', title: 'المتبقي', kind: 'money' },
          ],
          rows: items.map((i) => ({
            student: i.inst.subscription.student.fullName,
            family: i.inst.subscription.student.family?.familyName ?? '—',
            phone: i.inst.subscription.student.family?.phone ?? null,
            section: i.inst.subscription.section.name,
            number: i.inst.installmentNumber,
            due: i.due,
            late: i.late,
            amount: money(i.open, i.currency),
          })),
          totals: currencyTotals(items.map((i) => ({ currency: i.currency, amounts: { amount: i.open } })), 'student', ['amount']),
          emptyText: 'لا توجد أقساط متأخرة',
        },
      ],
    };
  }

  private async upcomingDues(ctx: ReportContext): Promise<ReportBody> {
    const { from, to } = resolvePeriod(ctx.today, ctx.query.from ?? ctx.today, ctx.query.to);
    const rows = capped(ctx, await this.fees.getUpcomingInstallments({ from, to }, { take: ctx.take }));
    const items = rows.map((inst) => ({
      inst,
      currency: inst.subscription.currency,
      open: openAmount(inst.amount, inst.paidAmount, inst.subscription.currency),
    }));
    const byWeek = [...groupBy(items, (i) => weekStart(isoDate(i.inst.dueDate), from))];

    return {
      title: 'المستحقات القادمة',
      subtitle: 'الأقساط غير المدفوعة المستحقة خلال الفترة: ما يُتوقع تحصيله',
      orientation: 'landscape',
      meta: [{ label: 'الفترة', value: periodText(from, to) }],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('المتوقع تحصيله', items.map((i) => ({ amount: i.open, currency: i.currency })), 'info'),
            { label: 'عدد الأقساط', value: items.length },
          ],
        },
        {
          type: 'table',
          title: 'حسب الأسبوع',
          columns: [
            { key: 'week', title: 'الأسبوع يبدأ', kind: 'date' },
            { key: 'count', title: 'الأقساط', kind: 'number' },
            ...CURRENCY_ORDER.map((c) => ({ key: c, title: `المبلغ (${CURRENCY_LABELS[c]})`, kind: 'money' as const })),
          ],
          rows: byWeek.map(([week, list]) => ({
            week,
            count: list.length,
            ...Object.fromEntries(
              CURRENCY_ORDER.map((c) => {
                const of = list.filter((i) => i.currency === c);
                return [c, of.length ? sumMoney(of.map((i) => ({ amount: i.open, currency: c })), c) : null];
              }),
            ),
          })),
          emptyText: 'لا توجد أقساط مستحقة في هذه الفترة',
        },
        {
          type: 'table',
          title: 'التفاصيل',
          columns: [
            { key: 'due', title: 'الاستحقاق', kind: 'date' },
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.5 },
            { key: 'phone', title: 'هاتف ولي الأمر', kind: 'phone' },
            { key: 'section', title: 'الشعبة', kind: 'text' },
            { key: 'number', title: 'القسط', kind: 'number', width: 0.5 },
            { key: 'amount', title: 'المتبقي', kind: 'money' },
          ],
          rows: items.map((i) => ({
            due: isoDate(i.inst.dueDate),
            student: i.inst.subscription.student.fullName,
            phone: i.inst.subscription.student.family?.phone ?? null,
            section: i.inst.subscription.section.name,
            number: i.inst.installmentNumber,
            amount: money(i.open, i.currency),
          })),
          totals: currencyTotals(items.map((i) => ({ currency: i.currency, amounts: { amount: i.open } })), 'student', ['amount']),
          emptyText: 'لا توجد أقساط مستحقة في هذه الفترة',
        },
      ],
    };
  }

  private async sectionFinance(ctx: ReportContext): Promise<ReportBody> {
    const year = requireYear(ctx);
    const sectionName = await this.sectionName(ctx);
    const contracts = capped(ctx, await this.fees.getYearContracts({
      academicYearId: year.id,
      sectionId: ctx.query.sectionId,
      take: ctx.take,
    }));
    const items = contracts.map((c) => {
      const total = num(c.totalAmount);
      const paid = c.installments.reduce((acc, i) => acc + num(i.paidAmount), 0);
      const overdue = c.installments
        .filter((i) => isoDate(i.dueDate) < ctx.today)
        .reduce((acc, i) => acc + openAmount(i.amount, i.paidAmount, c.currency), 0);
      return { c, total, paid: round(paid, c.currency), remaining: round(total - paid, c.currency), overdue: round(overdue, c.currency) };
    });

    return {
      title: 'الوضع المالي للشعبة',
      subtitle: 'رصيد كل طالب: الإجمالي بعد الحسم، المدفوع، المتبقي والمتأخر منه',
      orientation: 'landscape',
      meta: [
        { label: 'الشعبة', value: sectionName ?? '—' },
        { label: 'السنة الدراسية', value: year.name },
        { label: 'حتى تاريخ', value: dateText(ctx.today) },
      ],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('المدفوع', items.map((i) => ({ amount: i.paid, currency: i.c.currency })), 'success'),
            ...currencyStats('المتبقي', items.map((i) => ({ amount: i.remaining, currency: i.c.currency })), 'brand'),
            ...currencyStats('المتأخر', items.map((i) => ({ amount: i.overdue, currency: i.c.currency })), 'danger'),
          ],
        },
        {
          type: 'table',
          columns: [
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.5 },
            { key: 'phone', title: 'هاتف ولي الأمر', kind: 'phone' },
            { key: 'total', title: 'الإجمالي', kind: 'money' },
            { key: 'paid', title: 'المدفوع', kind: 'money' },
            { key: 'remaining', title: 'المتبقي', kind: 'money' },
            { key: 'overdue', title: 'المتأخر', kind: 'money' },
            { key: 'state', title: 'الحالة', kind: 'badge', width: 0.8 },
          ],
          rows: items.map((i) => ({
            student: i.c.student.fullName,
            phone: i.c.student.family?.phone ?? null,
            total: money(i.total, i.c.currency),
            paid: money(i.paid, i.c.currency),
            remaining: money(i.remaining, i.c.currency),
            overdue: money(i.overdue, i.c.currency),
            state:
              i.remaining <= 0 ? badge('مسدّد', 'success') : i.overdue > 0 ? badge('متأخر', 'danger') : badge('منتظم', 'info'),
          })),
          totals: currencyTotals(
            items.map((i) => ({
              currency: i.c.currency,
              amounts: { total: i.total, paid: i.paid, remaining: i.remaining, overdue: i.overdue },
            })),
            'student',
            ['total', 'paid', 'remaining', 'overdue'],
          ),
          emptyText: 'لا توجد عقود في هذه الشعبة',
        },
      ],
    };
  }

  private async discounts(ctx: ReportContext): Promise<ReportBody> {
    const year = requireYear(ctx);
    const sectionName = await this.sectionName(ctx);
    const contracts = capped(ctx, await this.fees.getYearContracts({
      academicYearId: year.id,
      sectionId: ctx.query.sectionId,
      withDiscount: true,
      take: ctx.take,
    }));

    return {
      title: 'الحسومات',
      subtitle: 'العقود التي مُنح عليها حسم، مع السبب والنسبة (تقرير رقابي)',
      orientation: 'landscape',
      meta: [
        { label: 'السنة الدراسية', value: year.name },
        ...(sectionName ? [{ label: 'الشعبة', value: sectionName }] : []),
      ],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('مجموع الحسومات', contracts.map((c) => ({ amount: num(c.discountAmount), currency: c.currency })), 'warning'),
            { label: 'عقود عليها حسم', value: contracts.length },
          ],
        },
        {
          type: 'table',
          columns: [
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.5 },
            { key: 'section', title: 'الشعبة', kind: 'text' },
            { key: 'gross', title: 'القيمة قبل الحسم', kind: 'money' },
            { key: 'discount', title: 'الحسم', kind: 'money' },
            { key: 'rate', title: 'النسبة', kind: 'percent', width: 0.6 },
            { key: 'total', title: 'الصافي', kind: 'money' },
            { key: 'reason', title: 'السبب', kind: 'text', width: 1.6 },
          ],
          rows: contracts.map((c) => ({
            student: c.student.fullName,
            section: c.section.name,
            gross: money(num(c.grossAmount), c.currency),
            discount: money(num(c.discountAmount), c.currency),
            rate: percent(num(c.discountAmount), num(c.grossAmount)),
            total: money(num(c.totalAmount), c.currency),
            reason: c.discountReason ?? '—',
          })),
          totals: currencyTotals(
            contracts.map((c) => ({
              currency: c.currency,
              amounts: { gross: num(c.grossAmount), discount: num(c.discountAmount), total: num(c.totalAmount) },
            })),
            'student',
            ['gross', 'discount', 'total'],
          ),
          emptyText: 'لا توجد حسومات',
        },
      ],
    };
  }

  private async withoutContract(ctx: ReportContext): Promise<ReportBody> {
    const year = requireYear(ctx);
    const sectionName = await this.sectionName(ctx);
    const rows = capped(ctx, await this.enrollments.getYearEnrollments({
      academicYearId: year.id,
      sectionId: ctx.query.sectionId,
      branchId: ctx.branchId,
      activeOnly: true,
      withoutContract: true,
      take: ctx.take,
    }));

    return {
      title: 'طلاب بدون عقد مالي',
      subtitle: 'تسجيلات فعالة لم يُنشأ لها عقد بعد: لا أقساط ولا متابعة دفع',
      orientation: 'portrait',
      meta: [
        { label: 'السنة الدراسية', value: year.name },
        ...(sectionName ? [{ label: 'الشعبة', value: sectionName }] : []),
      ],
      blocks: [
        { type: 'stats', items: [{ label: 'طلاب بدون عقد', value: rows.length, tone: rows.length ? 'warning' : 'success' }] },
        {
          type: 'table',
          columns: [
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.5 },
            { key: 'family', title: 'العائلة', kind: 'text' },
            { key: 'phone', title: 'الهاتف', kind: 'phone' },
            { key: 'section', title: 'الشعبة', kind: 'text' },
            { key: 'enrolledAt', title: 'تاريخ التسجيل', kind: 'date' },
          ],
          rows: rows.map((e) => ({
            student: e.student.fullName,
            family: e.student.family?.familyName ?? '—',
            phone: e.student.family?.phone ?? null,
            section: e.section.name,
            enrolledAt: isoDate(e.enrolledAt),
          })),
          emptyText: 'كل الطلاب المسجّلين لديهم عقود',
        },
      ],
    };
  }

  private async sectionName(ctx: ReportContext): Promise<string | null> {
    if (!ctx.query.sectionId) return null;
    return (await this.sections.findById(ctx.query.sectionId)).name;
  }
}
