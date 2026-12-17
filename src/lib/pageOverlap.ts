import type { Expense, ExpenseLine } from '../types';
import { toCents } from './money';
import { unitName } from './packaging';
import { priceBasis } from './priceTerms';
import { priceExclusion } from './priceExclusions';
import { supplierKeyResolver } from './suppliers';
import { legacyUnitWarning } from './unitCodes';

export interface PageOverlap {
  other: Expense;
  remainderCents: number;
}

/** Две страницы иногда сохраняли как разные расходы. Подсказка только при трёх
 * независимых признаках. Она не исправляет сумму и не удаляет вторую покупку. */
export function pageOverlaps(lines: ExpenseLine[], expenses: Expense[]) {
  const owner = supplierKeyResolver(expenses);
  const docs = new Map(expenses.map(e=>[e.id,e]));
  const byDay = new Map<string,Expense[]>();
  const days = new Map<string,string>();
  for (const doc of expenses) {
    if (!doc.isPurchase || doc.amount <= 0 || !doc.documentNumber.trim() ||
        (doc.sourceType !== 'image' && doc.sourceType !== 'pdf')) continue;
    const key = owner(doc);
    if (!key) continue;
    const day = JSON.stringify([key,doc.date,doc.currency]);
    const list = byDay.get(day) ?? [];
    list.push(doc);
    byDay.set(day,list);
    days.set(doc.id,day);
  }

  const single = new Map<string,ExpenseLine|null>();
  const signature = (doc:Expense,l:ExpenseLine,amount:number) => JSON.stringify([
    owner(doc),doc.currency,doc.documentNumber.trim().toLowerCase(),l.productId,unitName(l.docUnit),priceBasis(l.meta),amount,
  ]);
  for (const line of lines) {
    const doc = docs.get(line.expenseId);
    if (!doc || !days.has(doc.id)) continue;
    single.set(doc.id,single.has(doc.id) ? null : line);
  }
  const prior = new Map<string,string>();
  for (const [id,line] of single) {
    if (!line?.productId || line.meta?.service) continue;
    const doc = docs.get(id)!;
    if (priceExclusion(line,doc) || toCents(line.lineTotal)!==toCents(doc.amount)) continue;
    const sign = signature(doc,line,toCents(doc.amount));
    if (!prior.has(sign) || doc.date < prior.get(sign)!) prior.set(sign,doc.date);
  }
  const found = new Map<string,PageOverlap>();
  for (const [id,line] of single) {
    if (!line?.productId || line.meta?.service) continue;
    const doc = docs.get(id)!;
    // Только подозрительный скан с кодом единицы в графе количества.
    if (!legacyUnitWarning(line,doc.sourceType) || priceExclusion(line,doc) ||
        toCents(line.lineTotal) !== toCents(doc.amount)) continue;
    const candidates: PageOverlap[] = [];
    for (const other of byDay.get(days.get(id)!) ?? []) {
      if (doc.id === other.id || other.amount >= doc.amount || other.documentNumber === doc.documentNumber ||
          (doc.sourceHash && doc.sourceHash === other.sourceHash)) continue;
      const page = single.get(other.id);
      if (!page || page.meta?.service || page.productId === line.productId || priceExclusion(page,other) ||
          toCents(page.lineTotal)!==toCents(other.amount)) continue;
      // Разность до копейки равна прежней сумме того же товара с тем же номером.
      const remainderCents = toCents(doc.amount)-toCents(other.amount);
      const earlier = prior.get(signature(doc,line,remainderCents));
      if (earlier && earlier < doc.date) candidates.push({other,remainderCents});
    }
    if (candidates.length === 1) found.set(id,candidates[0]);
  }
  return found;
}
