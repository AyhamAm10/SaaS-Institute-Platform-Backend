import { Currency } from '@prisma/client';
import { getLocalParts, shiftLocalDate } from '../../../common/time/timezone';
import { ReportPayment } from '../../fees/repositories/payment.repository';
import { money, ReportColumn, ReportRow } from '../document/report-document';
import { PAYMENT_METHOD_LABELS, timeText } from '../document/report-format';
import { daysBetween } from '../reports.rules';
import { num } from './report-helpers';


export const RECEIPT_COLUMNS: ReportColumn[] = [
  { key: 'receipt', title: 'الإيصال', kind: 'number', width: 0.7 },
  { key: 'time', title: 'الوقت', kind: 'text', width: 0.6 },
  { key: 'student', title: 'الطالب', kind: 'text', width: 1.6 },
  { key: 'section', title: 'الشعبة', kind: 'text' },
  { key: 'method', title: 'طريقة الدفع', kind: 'text', width: 0.8 },
  { key: 'staff', title: 'الموظف', kind: 'text' },
  { key: 'amount', title: 'المبلغ', kind: 'money' },
];

export const BUCKET_TONES = { '1-30': 'warning', '31-60': 'warning', '61-90': 'danger', '90+': 'danger' } as const;

export function ids(values: (number | null)[]): number[] {
  return [...new Set(values.filter((v): v is number => v !== null))];
}

export function sumMoney(items: { amount: number; currency: Currency }[], currency: Currency) {
  return money(round(items.filter((i) => i.currency === currency).reduce((acc, i) => acc + i.amount, 0), currency), currency);
}

export function round(value: number, currency: Currency): number {
  const factor = currency === 'USD' ? 100 : 1;
  return Math.round(value * factor) / factor;
}

export function receiptRow(p: ReportPayment, timeZone: string, names: Map<number, string>): ReportRow {
  return {
    receipt: p.receiptNumber,
    time: timeText(p.paidAt, timeZone),
    student: p.subscription.student.fullName,
    section: p.subscription.section.name,
    method: PAYMENT_METHOD_LABELS[p.paymentMethod],
    staff: names.get(p.createdById ?? 0) ?? '—',
    amount: money(num(p.amount), p.currency),
  };
}

/** Local month (YYYY-MM) of an instant. */
export function monthOf(at: Date, timeZone: string): string {
  return getLocalParts(at, timeZone).date.slice(0, 7);
}

/** Start of the 7-day window (counted from `from`) that holds `date`. */
export function weekStart(date: string, from: string): string {
  return shiftLocalDate(from, Math.floor(daysBetween(from, date) / 7) * 7);
}
