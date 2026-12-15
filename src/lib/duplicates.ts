import type { Expense } from '../types';
import { lineSplitSuffix } from './splitExpense';
import { supplierName } from './suppliers';

export type DupFields = Pick<Expense, 'vendor' | 'vendorInn' | 'amount' | 'date' | 'documentNumber' | 'importKey' | 'sourceHash'>;

export { supplierName as normalizeVendor };

const normalizeNumber = (s: string) => s.toLowerCase().replace(/[\s№#]/g, '');

/**
 * Дубль: тот же контрагент и тот же непустой номер документа;
 * либо, если номера нет хотя бы у одного, — тот же контрагент, сумма и дата.
 */
export function isDuplicate(a: DupFields, b: DupFields): boolean {
  if (a.vendorInn && b.vendorInn) {
    if (a.vendorInn !== b.vendorInn) return false;
  } else {
    const va = supplierName(a.vendor);
    if (!va || va !== supplierName(b.vendor)) return false;
  }
  const na = normalizeNumber(a.documentNumber);
  const nb = normalizeNumber(b.documentNumber);
  // Строки, сохранённые одной операцией по разным направлениям, составляют один счёт.
  if (a.importKey && b.importKey && a.date === b.date && na === nb && a.sourceHash === b.sourceHash &&
      (a.importKey + lineSplitSuffix === b.importKey || b.importKey + lineSplitSuffix === a.importKey)) return false;
  if (na && nb) return na === nb;
  return Math.round(a.amount * 100) === Math.round(b.amount * 100) && a.date === b.date;
}

export function findMatchesFor(d: DupFields, expenses: Expense[], excludeExpenseId?: string): Expense[] {
  return expenses.filter((e) => e.id !== excludeExpenseId && isDuplicate(d, e));
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function findDuplicatePairs(expenses: Expense[], dismissed: Set<string>): Array<[Expense, Expense]> {
  // Два ключа позволяют узнать контрагента после переименования и не пропустить старую строку без ИНН.
  const groups = new Map<string, Expense[]>();
  const pairs: Array<[Expense, Expense]> = [];
  for (const doc of expenses) {
    const name = supplierName(doc.vendor);
    const keys = [name && 'name:' + name, doc.vendorInn && 'inn:' + doc.vendorInn].filter((k): k is string => !!k);
    const recent = new Set<Expense>();
    for (const key of keys) {
      const bucket = groups.get(key) ?? [];
      for (const other of bucket) recent.add(other);
      bucket.push(doc);
      groups.set(key, bucket);
    }
    for (const other of recent) {
      if (!dismissed.has(pairKey(doc.id, other.id)) && isDuplicate(doc, other)) {
        pairs.push(doc.id < other.id ? [doc, other] : [other, doc]);
      }
    }
  }
  return pairs;
}

/** Предотвращает молчаливый пропуск части пакета при повторной загрузке. */
export function checkImport(drafts: DupFields[], existing: Expense[]) {
  const keys = new Set(existing.map(e => e.importKey).filter(Boolean));
  const checked: DupFields[] = [];
  for (const row of drafts) {
    if (row.importKey && keys.has(row.importKey)) throw new Error('Этот документ из файла уже загружен. Сверьте его в реестре.');
    if (row.importKey) keys.add(row.importKey);
    if (normalizeNumber(row.documentNumber) && [...existing, ...checked].some(saved =>
      saved.date === row.date && !!normalizeNumber(saved.documentNumber) && isDuplicate(saved, row))) {
      throw new Error('Документ № ' + row.documentNumber + ' этого поставщика с той же датой уже есть. Сверьте его перед сохранением.');
    }
    checked.push(row);
  }
}
