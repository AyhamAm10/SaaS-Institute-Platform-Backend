import { Inject, Injectable } from '@nestjs/common';
import { Currency, PaymentStatus } from '@prisma/client';
import { FeesReportDataService } from '../../fees/fees-report-data.service';
import { StaffActivityService } from '../../staff/staff-activity.service';
import { ReportPayment } from '../../fees/repositories/payment.repository';
import { money, ReportBody, ReportRow } from '../document/report-document';
import {
  CURRENCY_LABELS,
  dateText,
  isoDate,
  PAYMENT_METHOD_LABELS,
  periodText,
} from '../document/report-format';
import { monthKeysBetween, percent, resolvePeriod } from '../reports.rules';
import { capped, ReportBuilderGroup, ReportContext, requireYear } from './report-context';
import { CURRENCY_ORDER, currencyStats, currencyTotals, groupBy, num } from './report-helpers';

import { RECEIPT_COLUMNS, ids, sumMoney, round, receiptRow, monthOf } from './finance-helpers';

/** Finance reports (D3): the cash register, payments, collection by month and cancelled payments. */
@Injectable()
export class FinanceReports implements ReportBuilderGroup {
  constructor(
    @Inject(FeesReportDataService) private readonly fees: FeesReportDataService,
    @Inject(StaffActivityService) private readonly staff: StaffActivityService,
  ) {}

  readonly builders = {
    'daily-cashbox': (ctx: ReportContext) => this.dailyCashbox(ctx),
    'payments-register': (ctx: ReportContext) => this.paymentsRegister(ctx),
    'monthly-collection': (ctx: ReportContext) => this.monthlyCollection(ctx),
    'cancelled-payments': (ctx: ReportContext) => this.cancelledPayments(ctx),
  };

  private async dailyCashbox(ctx: ReportContext): Promise<ReportBody> {
    const day = ctx.query.date ?? ctx.today;
    const period = { from: day, to: day };
    const [paid, cancelled] = await Promise.all([
      this.fees.getPayments(period, { by: 'paidAt', take: ctx.take }).then((rows) => capped(ctx, rows)),
      this.fees.getPayments(period, { by: 'cancelledAt', status: PaymentStatus.CANCELLED, take: ctx.take }).then((rows) => capped(ctx, rows)),
    ]);
    const active = paid.filter((p) => p.status === PaymentStatus.ACTIVE);
    const names = await this.staff.getUserNames(ids(paid.map((p) => p.createdById)));
    const amountOf = (p: ReportPayment) => ({ amount: num(p.amount), currency: p.currency });

    const byMethod = [...groupBy(active, (p) => `${p.paymentMethod}|${p.currency}`)].map(([key, list]) => {
      const [method, currency] = key.split('|') as [keyof typeof PAYMENT_METHOD_LABELS, Currency];
      return { method: PAYMENT_METHOD_LABELS[method], count: list.length, amount: sumMoney(list.map(amountOf), currency) };
    });
    const byStaff = [...groupBy(active, (p) => `${p.createdById ?? 0}|${p.currency}`)].map(([key, list]) => {
      const [id, currency] = key.split('|');
      return {
        staff: names.get(Number(id)) ?? '—',
        count: list.length,
        amount: sumMoney(list.map(amountOf), currency as Currency),
      };
    });

    return {
      title: 'الصندوق اليومي',
      subtitle: 'إغلاق صندوق اليوم: المحصّل حسب العملة وطريقة الدفع والموظف',
      orientation: 'portrait',
      meta: [{ label: 'اليوم', value: dateText(day) }],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('المحصّل', active.map(amountOf), 'success'),
            { label: 'عدد الإيصالات', value: active.length, tone: 'brand' },
            { label: 'إيصالات ملغاة اليوم', value: cancelled.length, tone: cancelled.length ? 'danger' : 'neutral' },
          ],
        },
        {
          type: 'table',
          title: 'حسب طريقة الدفع',
          columns: [
            { key: 'method', title: 'طريقة الدفع', kind: 'text' },
            { key: 'count', title: 'عدد الإيصالات', kind: 'number' },
            { key: 'amount', title: 'المبلغ', kind: 'money' },
          ],
          rows: byMethod,
          emptyText: 'لا توجد دفعات في هذا اليوم',
        },
        {
          type: 'table',
          title: 'حسب الموظف',
          columns: [
            { key: 'staff', title: 'الموظف', kind: 'text' },
            { key: 'count', title: 'عدد الإيصالات', kind: 'number' },
            { key: 'amount', title: 'المبلغ', kind: 'money' },
          ],
          rows: byStaff,
          emptyText: 'لا توجد دفعات في هذا اليوم',
        },
        {
          type: 'table',
          title: 'الإيصالات',
          columns: RECEIPT_COLUMNS,
          rows: active.map((p) => receiptRow(p, ctx.timeZone, names)),
          totals: currencyTotals(active.map((p) => ({ currency: p.currency, amounts: { amount: num(p.amount) } })), 'student', ['amount']),
          emptyText: 'لا توجد دفعات في هذا اليوم',
        },
        ...(cancelled.length
          ? [
              {
                type: 'table' as const,
                title: 'إيصالات أُلغيت اليوم',
                columns: [
                  { key: 'receipt', title: 'الإيصال', kind: 'number' as const },
                  { key: 'student', title: 'الطالب', kind: 'text' as const },
                  { key: 'reason', title: 'السبب', kind: 'text' as const, width: 2 },
                  { key: 'amount', title: 'المبلغ', kind: 'money' as const },
                ],
                rows: cancelled.map((p) => ({
                  receipt: p.receiptNumber,
                  student: p.subscription.student.fullName,
                  reason: p.cancelReason ?? '—',
                  amount: money(num(p.amount), p.currency),
                })),
              },
            ]
          : []),
        { type: 'signatures', items: ['أمين الصندوق', 'المحاسب', 'المدير'] },
      ],
    };
  }

  private async paymentsRegister(ctx: ReportContext): Promise<ReportBody> {
    const { from, to } = resolvePeriod(ctx.today, ctx.query.from, ctx.query.to);
    const payments = await this.fees.getPayments(
      { from, to },
      {
        by: 'paidAt',
        status: PaymentStatus.ACTIVE,
        currency: ctx.query.currency,
        paymentMethod: ctx.query.paymentMethod,
        take: ctx.take,
      },
    );
    capped(ctx, payments);
    const names = await this.staff.getUserNames(ids(payments.map((p) => p.createdById)));
    const meta = [{ label: 'الفترة', value: periodText(from, to) }];
    if (ctx.query.currency) meta.push({ label: 'العملة', value: CURRENCY_LABELS[ctx.query.currency] });
    if (ctx.query.paymentMethod) meta.push({ label: 'طريقة الدفع', value: PAYMENT_METHOD_LABELS[ctx.query.paymentMethod] });

    return {
      title: 'سجل الدفعات',
      subtitle: 'كل الإيصالات الفعالة خلال الفترة',
      orientation: 'landscape',
      meta,
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('المجموع', payments.map((p) => ({ amount: num(p.amount), currency: p.currency })), 'success'),
            { label: 'عدد الإيصالات', value: payments.length },
            { label: 'عدد الطلاب', value: new Set(payments.map((p) => p.subscription.student.id)).size },
          ],
        },
        {
          type: 'table',
          columns: [{ key: 'date', title: 'التاريخ', kind: 'date', width: 0.8 }, ...RECEIPT_COLUMNS],
          rows: payments.map((p) => ({ date: isoDate(p.paidAt), ...receiptRow(p, ctx.timeZone, names) })),
          totals: currencyTotals(payments.map((p) => ({ currency: p.currency, amounts: { amount: num(p.amount) } })), 'student', ['amount']),
          emptyText: 'لا توجد دفعات في هذه الفترة',
        },
      ],
    };
  }

  private async monthlyCollection(ctx: ReportContext): Promise<ReportBody> {
    const year = requireYear(ctx);
    const last = year.endDate < ctx.today ? year.endDate : ctx.today;
    const [contracts, payments] = await Promise.all([
      this.fees.getYearContracts({ academicYearId: year.id, take: ctx.take }).then((rows) => capped(ctx, rows)),
      this.fees.getPayments(
        { from: year.startDate, to: last < year.startDate ? year.startDate : last },
        { by: 'paidAt', status: PaymentStatus.ACTIVE, take: ctx.take },
      ).then((rows) => capped(ctx, rows)),
    ]);
    const months = monthKeysBetween(year.startDate, year.endDate);
    const rows: ReportRow[] = [];
    const bars: { label: string; value: number; caption: string; tone: 'success' | 'warning' | 'danger' }[] = [];

    for (const month of months) {
      for (const currency of CURRENCY_ORDER) {
        const due = contracts
          .filter((c) => c.currency === currency)
          .flatMap((c) => c.installments)
          .filter((i) => isoDate(i.dueDate).startsWith(month))
          .reduce((acc, i) => acc + num(i.amount), 0);
        const collected = payments
          .filter((p) => p.currency === currency && monthOf(p.paidAt, ctx.timeZone) === month)
          .reduce((acc, p) => acc + num(p.amount), 0);
        if (due === 0 && collected === 0) continue;
        const rate = percent(collected, due);
        rows.push({
          month,
          currency: CURRENCY_LABELS[currency],
          due: money(round(due, currency), currency),
          collected: money(round(collected, currency), currency),
          rate,
        });
        if (rate !== null) {
          bars.push({
            label: `${month} (${CURRENCY_LABELS[currency]})`,
            value: Math.min(100, rate),
            caption: `${rate}%`,
            tone: rate >= 90 ? 'success' : rate >= 60 ? 'warning' : 'danger',
          });
        }
      }
    }

    return {
      title: 'التحصيل الشهري',
      subtitle: 'الأقساط المستحقة في كل شهر مقابل ما حُصّل فعلاً (كل عملة على حدة)',
      orientation: 'portrait',
      meta: [{ label: 'السنة الدراسية', value: year.name }],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('المحصّل خلال السنة', payments.map((p) => ({ amount: num(p.amount), currency: p.currency })), 'success'),
            { label: 'العقود', value: contracts.length },
          ],
        },
        { type: 'bars', title: 'نسبة التحصيل الشهرية', items: bars },
        {
          type: 'table',
          columns: [
            { key: 'month', title: 'الشهر', kind: 'text' },
            { key: 'currency', title: 'العملة', kind: 'text', width: 0.6 },
            { key: 'due', title: 'المستحق', kind: 'money' },
            { key: 'collected', title: 'المحصّل', kind: 'money' },
            { key: 'rate', title: 'النسبة', kind: 'percent', width: 0.7 },
          ],
          rows,
          emptyText: 'لا توجد عقود أو دفعات في هذه السنة',
        },
        {
          type: 'note',
          tone: 'info',
          text: 'المحصّل يُحسب بعملة الدفعة والمستحق بعملة العقد؛ الدفعة بعملة مختلفة عن عقدها تظهر في عملتها.',
        },
      ],
    };
  }

  private async cancelledPayments(ctx: ReportContext): Promise<ReportBody> {
    const { from, to } = resolvePeriod(ctx.today, ctx.query.from, ctx.query.to);
    const payments = capped(ctx, await this.fees.getPayments(
      { from, to },
      { by: 'cancelledAt', status: PaymentStatus.CANCELLED, take: ctx.take },
    ));
    const names = await this.staff.getUserNames(ids(payments.flatMap((p) => [p.createdById, p.updatedById])));

    return {
      title: 'الدفعات الملغاة',
      subtitle: 'إيصالات أُلغيت خلال الفترة مع السبب ومن ألغاها (تقرير رقابي)',
      orientation: 'landscape',
      meta: [{ label: 'فترة الإلغاء', value: periodText(from, to) }],
      blocks: [
        {
          type: 'stats',
          items: [
            ...currencyStats('قيمة الملغى', payments.map((p) => ({ amount: num(p.amount), currency: p.currency })), 'danger'),
            { label: 'عدد الإيصالات الملغاة', value: payments.length, tone: 'danger' },
          ],
        },
        {
          type: 'table',
          columns: [
            { key: 'receipt', title: 'الإيصال', kind: 'number', width: 0.6 },
            { key: 'paidAt', title: 'تاريخ الدفع', kind: 'date' },
            { key: 'cancelledAt', title: 'تاريخ الإلغاء', kind: 'date' },
            { key: 'student', title: 'الطالب', kind: 'text', width: 1.4 },
            { key: 'amount', title: 'المبلغ', kind: 'money' },
            { key: 'reason', title: 'السبب', kind: 'text', width: 1.6 },
            { key: 'receivedBy', title: 'استلمها', kind: 'text' },
            { key: 'cancelledBy', title: 'ألغاها', kind: 'text' },
          ],
          rows: payments.map((p) => ({
            receipt: p.receiptNumber,
            paidAt: isoDate(p.paidAt),
            cancelledAt: p.cancelledAt ? isoDate(p.cancelledAt) : null,
            student: p.subscription.student.fullName,
            amount: money(num(p.amount), p.currency),
            reason: p.cancelReason ?? '—',
            receivedBy: names.get(p.createdById ?? 0) ?? '—',
            cancelledBy: names.get(p.updatedById ?? 0) ?? '—',
          })),
          totals: currencyTotals(payments.map((p) => ({ currency: p.currency, amounts: { amount: num(p.amount) } })), 'student', ['amount']),
          emptyText: 'لا توجد دفعات ملغاة في هذه الفترة',
        },
      ],
    };
  }
}
