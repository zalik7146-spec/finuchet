import { readFileSync } from 'node:fs';
import type { Expense, ExpenseLine, Product } from '../src/types';
import { comparisonIssue, conflictingProductIds } from '../src/lib/modelIdentity';
import { pricePoints, priceImpacts } from '../src/lib/prices';

interface Snapshot {
  expenses: Expense[];
  lines: ExpenseLine[];
  products: Product[];
}
const [oldFile, newFile, from, to] = process.argv.slice(2);
if (!oldFile || !newFile || !from || !to) throw new Error('tsx scripts/reconcile-models.ts before.json after.json YYYY-MM-DD YYYY-MM-DD');
function calculate(s: Snapshot, legacy: boolean) {
  const docs = s.expenses.filter((e) => e.date >= from && e.date <= to);
  const ids = new Set(docs.map((e) => e.id));
  const catalog = new Map(s.products.map((p) => [p.id, p]));
  const conflicts = conflictingProductIds(s.lines, s.products);
  const usable = legacy
    ? s.lines.map((l) => ({ ...l, meta: undefined }))
    : s.lines.filter((l) => !comparisonIssue(l, catalog.get(l.productId ?? ''), conflicts));
  const points = pricePoints(usable, s.expenses);
  if (legacy) {
    // Previous release used creation time to choose a prior document on the same date.
    const byId = new Map(s.expenses.map((e) => [e.id, e]));
    points.sort(
      (a, b) =>
        a.date.localeCompare(b.date) || byId.get(a.expenseId)!.createdAt - byId.get(b.expenseId)!.createdAt || a.expenseId.localeCompare(b.expenseId),
    );
  }
  const impacts = priceImpacts(points, s.products, ids);
  const effects = new Map<string, number>();
  for (const impact of impacts) {
    const { current, previous } = impact;
    if (current.lineId) {
      effects.set(current.lineId, Math.round(impact.amount * 100));
      continue;
    }
    const group = s.lines
      .filter((l) => l.expenseId === current.expenseId && l.productId === current.productId)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    let remainder = Math.round(impact.amount * 100);
    group.forEach((l, i) => {
      const cents = i === group.length - 1 ? remainder : Math.round((l.lineTotal - previous.unitPrice * l.baseQuantity!) * 100);
      effects.set(l.id, cents);
      remainder -= cents;
    });
  }
  return {
    docs,
    catalog,
    conflicts,
    effects,
    sum: docs.reduce((a, e) => a + Math.round(e.amount * 100), 0) / 100,
    net: impacts.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100,
  };
}
const load = (file: string): Snapshot => JSON.parse(readFileSync(file, 'utf8'));
const old = calculate(load(oldFile), true);
const data = load(newFile),
  next = calculate(data, false);
const docs = new Map(next.docs.map((e) => [e.id, e]));
const rows = data.lines
  .filter((l) => docs.has(l.expenseId))
  .map((l) => {
    const e = docs.get(l.expenseId)!,
      p = next.catalog.get(l.productId ?? '');
    const before = (old.effects.get(l.id) ?? 0) / 100,
      after = (next.effects.get(l.id) ?? 0) / 100;
    return {
      id: l.id,
      vendor: e.vendor,
      date: e.date,
      document: e.documentNumber,
      row: l.rawName,
      model: p?.name,
      before,
      after,
      delta: Math.round((after - before) * 100) / 100,
      status: comparisonIssue(l, p, next.conflicts) || (next.effects.has(l.id) ? 'Сопоставлено' : 'Первая сопоставимая цена'),
    };
  });
console.log(
  JSON.stringify(
    {
      before: { documents: old.docs.length, amount: old.sum, effect: old.net },
      after: { documents: next.docs.length, amount: next.sum, effect: next.net },
      rows,
    },
    null,
    2,
  ),
);
if (
  old.docs.length !== next.docs.length ||
  old.sum !== next.sum ||
  Math.round((next.net - old.net) * 100) !== rows.reduce((n, r) => n + Math.round(r.delta * 100), 0)
)
  throw new Error('Сверка не сошлась');
