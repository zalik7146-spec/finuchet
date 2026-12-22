import { comparisonIssue, conflictingProductIds } from './modelIdentity';
import { invoicePriceWarning, invoicePriceWarnings } from './documentReview';
import { findDuplicatePairs } from './duplicates';
import type { PositionHistory } from './positionHistory';
import { invoicePriceReport } from './invoicePrices';
import { coverageStatus, priceCoverage } from './priceCoverage';
import { vatGaps, vatLabel } from './priceTerms';
import { variantTitle } from './packaging';
import { priceChangeAmount, summarizePriceImpacts, type PriceImpact } from './prices';
import { reconcileDocuments, reconciliationLabel, reconciliationIssue } from './reconciliation';
import { allocateDocuments, groupAllocations } from './allocation';
import type { Worksheet } from 'exceljs';
import type { Category, Expense, ExpenseLine, Filter, Product } from '../types';
import { periodLabel, periodRange, sumAmounts, timeline, totalsByCategory } from './filters';
import { CONFIDENCE_LABEL, SOURCE_LABEL, documentDay, formatBucket } from './format';

const RUB = '#,##0.00 "₽"';
const UNIT_PRICE = '#,##0.00######';
const REGISTRY = 'Детальный реестр';
const FORMULA_TRIGGER = /^(?:[\t\r\n]|\s*[=+\-@])/;

export function safeCellText(value: string | null | undefined): string {
  if (!value) return '';
  return FORMULA_TRIGGER.test(value) ? `'${value}` : value;
}

function styleHeader(ws: Worksheet) {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.alignment = { vertical: 'middle' };
  row.height = 22;
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

function styleTotal(ws: Worksheet, rowNumber: number) {
  const row = ws.getRow(rowNumber);
  row.font = { bold: true };
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.border = { top: { style: 'thin', color: { argb: 'FF0F172A' } } };
  });
}

function autoWidth(ws: Worksheet, moneyCols: number[]) {
  ws.columns.forEach((col, i) => {
    let max = 8;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const v = cell.value;
      let len: number;
      if (v instanceof Date) len = 10;
      else if (typeof v === 'number') len = moneyCols.includes(i + 1) ? v.toFixed(2).length + 6 : String(v).length;
      else if (v && typeof v === 'object' && 'result' in v) len = moneyCols.includes(i + 1) ? Number(v.result ?? 0).toFixed(2).length + 6 : 10;
      else len = String(v ?? '').length;
      if (len > max) max = len;
    });
    col.width = Math.min(max + 2, 60);
  });
}

const isoToUtcDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/** Формирует .xlsx строго по переданной (уже отфильтрованной) выборке и скачивает его. */
/** Строки листа «Позиции»: только позиции расходов из выборки, по дате документа. */
export function buildPositionsRows(expenses: Expense[], lines: ExpenseLine[], products: Product[], warnings = invoicePriceWarnings(lines, products, findDuplicatePairs(expenses, new Set()), expenses), conflicts = conflictingProductIds(lines, products)): Array<Array<string | number | Date>> {
  const byExpense = new Map(expenses.map((e) => [e.id, e]));
  const byProduct = new Map(products.map((p) => [p.id, p]));
  const documents = reconcileDocuments(expenses, lines);
  return lines
    .filter((l) => byExpense.has(l.expenseId))
    .map((l) => ({ l, e: byExpense.get(l.expenseId)! }))
    .sort((a, b) => (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : a.e.createdAt - b.e.createdAt || a.l.position - b.l.position))
    .map(({ l, e }) => {
      const p = l.productId ? byProduct.get(l.productId) : undefined;
      const issue = reconciliationIssue(documents.get(e.id)?.status) ||
        invoicePriceWarning(warnings, e.id, l.id) || comparisonIssue(l, p, conflicts, e);
      const qty = !issue && p && l.baseQuantity ? l.baseQuantity : '';
      return [
        isoToUtcDate(e.date),
        safeCellText(e.vendor),
        safeCellText(e.documentNumber),
        safeCellText(p?.name),
        safeCellText(l.rawName),
        qty,
        safeCellText(p && qty !== '' ? p.unit : ''),
        l.lineTotal,
        typeof qty === 'number' ? l.lineTotal / qty : '',
        l.docQuantity ?? '', safeCellText(l.docUnit), safeCellText(issue ?? ''), vatLabel(l.meta), safeCellText(l.meta?.category),
      ];
    });
}

export async function downloadExcel(
  expenses: Expense[],
  categories: Category[],
  filter: Filter,
  lines: ExpenseLine[] = [],
  products: Product[] = [],
  impacts: PriceImpact[] = [],
  estimate?: ReturnType<typeof invoicePriceReport>,
  warnings = invoicePriceWarnings(lines, products, findDuplicatePairs(expenses, new Set()), expenses),
  conflicts = conflictingProductIds(lines, products),
  taxGaps?: ReadonlySet<string>,
): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Закупки';
  wb.created = new Date();

  const n = expenses.length;
  const firstRow = 2;
  const lastRow = n + 1;
  const total = sumAmounts(expenses);
  const reconciliations = reconcileDocuments(expenses, lines);
  const invoicePrices = estimate ?? invoicePriceReport(
    lines.filter((line) => reconciliations.get(line.expenseId)?.status === 'exact' && !invoicePriceWarning(warnings, line.expenseId, line.id)),
    expenses,
    new Set(expenses.map(({ id }) => id)),
    products,
  );
  const covered = priceCoverage(expenses, lines, products, invoicePrices, impacts, reconciliations, conflicts, warnings,taxGaps);

  // Листы создаются в порядке вкладок: сводка, реестр, динамика
  const summary = wb.addWorksheet('Сводка по направлениям');
  const registry = wb.addWorksheet(REGISTRY);
  const dynamics = wb.addWorksheet('Динамика по периодам');

  // --- Детальный реестр ---
  const categoryNames = new Map(categories.map(c => [c.id, c.name]));
  registry.addRow(['Дата', 'Контрагент', 'Назначение', '№ документа', 'Направление', 'Сумма', 'Источник', 'Уверенность распознавания', 'Покупка', 'Получено', 'Код направления', 'ИНН']);
  const sorted = [...expenses].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt));
  for (const e of sorted) {
    registry.addRow([
      isoToUtcDate(e.date),
      safeCellText(e.vendor),
      safeCellText(e.description),
      safeCellText(e.documentNumber),
      safeCellText(categoryNames.get(e.categoryId) ?? e.categoryName),
      e.amount,
      SOURCE_LABEL[e.sourceType],
      e.sourceType === 'manual' ? '—' : CONFIDENCE_LABEL[e.aiConfidence],
      e.isPurchase ? 'да' : '',
      e.isPurchase && e.receivedAt ? isoToUtcDate(documentDay(new Date(e.receivedAt))) : e.isPurchase ? 'ожидает' : '',
      safeCellText(e.categoryId),
      safeCellText(e.vendorInn),
    ]);
  }
  const regTotal = registry.addRow(['Итого', '', '', '', '', n ? { formula: `SUM(F${firstRow}:F${lastRow})`, result: total } : 0]);
  registry.getColumn(1).numFmt = 'dd.mm.yyyy';
  registry.getColumn(1).alignment = { horizontal: 'left' };
  registry.getColumn(10).numFmt = 'dd.mm.yyyy';
  registry.getColumn(10).alignment = { horizontal: 'left' };
  registry.getColumn(6).numFmt = RUB;
  registry.getColumn(3).alignment = { wrapText: true, vertical: 'top' };
  styleHeader(registry);
  styleTotal(registry, regTotal.number);
  registry.autoFilter = { from: 'A1', to: `L${lastRow}` };
  autoWidth(registry, [6]);
  registry.getColumn(11).hidden = true;

  // --- Сводка по направлениям ---
  summary.addRow(['Направление', 'Документов', 'Сумма', 'Доля', 'Лимит в месяц', 'Код направления']);
  const totals = totalsByCategory(expenses, categories);
  const budgets = new Map(categories.map((c) => [c.id, c.monthlyBudget]));
  const catRange = `'${REGISTRY}'!$K$${firstRow}:$K$${lastRow}`;
  const sumRange = `'${REGISTRY}'!$F$${firstRow}:$F$${lastRow}`;
  const sumTotalRow = totals.length + 2;
  totals.forEach((t, i) => {
    const r = i + 2;
    summary.addRow([
      safeCellText(t.name),
      { formula: `SUMPRODUCT(--EXACT(${catRange},F${r}))`, result: t.count },
      { formula: `SUMPRODUCT(--EXACT(${catRange},F${r}),${sumRange})`, result: t.total },
      { formula: `IF(C$${sumTotalRow}=0,0,C${r}/C$${sumTotalRow})`, result: t.share },
      budgets.get(t.id) ?? null,
      safeCellText(t.id),
    ]);
  });
  summary.addRow([
    'Итого',
    n ? { formula: `SUM(B2:B${sumTotalRow - 1})`, result: n } : 0,
    n ? { formula: `SUM(C2:C${sumTotalRow - 1})`, result: total } : 0,
    n ? { formula: `SUM(D2:D${sumTotalRow - 1})`, result: 1 } : 0,
  ]);
  summary.getColumn(3).numFmt = RUB;
  summary.getColumn(4).numFmt = '0.0%';
  summary.getColumn(5).numFmt = RUB;
  styleHeader(summary);
  styleTotal(summary, sumTotalRow);
  summary.addRow([]);
  const note = summary.addRow([`Период: ${periodLabel(filter)} · сформировано ${documentDay().split('-').reverse().join('.')}`]);
  note.font = { italic: true, color: { argb: 'FF64748B' } };
  autoWidth(summary, [3, 5]);
  summary.getColumn(6).hidden = true;
  summary.getColumn(1).width = Math.max(28, Math.min(summary.getColumn(1).width ?? 28, 40));

  // --- Динамика по периодам ---
  const { granularity, buckets } = timeline(expenses, filter);
  dynamics.addRow([granularity === 'day' ? 'День' : 'Месяц', 'Заявок', 'Сумма']);
  for (const b of buckets) {
    dynamics.addRow([granularity === 'day' ? isoToUtcDate(b.key) : formatBucket(b.key), b.count, b.total]);
  }
  const dynLast = buckets.length + 1;
  const dynTotal = dynamics.addRow(['Итого', buckets.length ? { formula: `SUM(B2:B${dynLast})`, result: n } : 0, buckets.length ? { formula: `SUM(C2:C${dynLast})`, result: total } : 0]);
  if (granularity === 'day') dynamics.getColumn(1).numFmt = 'dd.mm.yyyy';
  dynamics.getColumn(1).alignment = { horizontal: 'left' };
  dynamics.getColumn(3).numFmt = RUB;
  styleHeader(dynamics);
  styleTotal(dynamics, dynTotal.number);
  autoWidth(dynamics, [3]);

  // --- Позиции ---
  const positionRows = buildPositionsRows(expenses, lines, products, warnings, conflicts);
  if (positionRows.length) {
    const positions = wb.addWorksheet('Позиции');
    positions.addRow(['Дата', 'Поставщик', '№ документа', 'Товар', 'Позиция в документе', 'Для сравнения', 'Ед.', 'Сумма строки', 'Цена за ед.', 'Кол-во в документе', 'Исходная ед.', 'Причина исключения', 'НДС', 'Товарная категория']);
    positionRows.forEach((r) => positions.addRow(r));
    positions.getColumn(1).numFmt = 'dd.mm.yyyy';
    positions.getColumn(1).alignment = { horizontal: 'left' };
    positions.getColumn(6).numFmt = '#,##0.###';
    positions.getColumn(8).numFmt = RUB;
    positions.getColumn(9).numFmt = '#,##0.00#### "₽"';
    styleHeader(positions);
    positions.autoFilter = { from: 'A1', to: `N${positionRows.length + 1}` };
    autoWidth(positions, [8, 9]);
    positions.getColumn(5).width = Math.min(positions.getColumn(5).width ?? 30, 50);
  }

  const effect = wb.addWorksheet('Влияние цен');
  effect.addRow([
    'Модель',
    'Исходная строка',
    'Поставщик',
    'Дата',
    'Документ',
    'Единица сравнения',
    'Базовое количество',
    'Цена',
    'Предыдущая строка',
    'Поставщик базы',
    'Дата базы',
    'Документ базы',
    'Цена базы',
    'Изменение, %',
    'Разница, ₽',
    'Единица в документе',
    'В пределах округления, ₽',
  ]);
  for (const impact of impacts) {
    const { product, current, previous, percent } = impact;
    effect.addRow([
      safeCellText(variantTitle(product.name,current.rawName)),
      safeCellText(current.rawName),
      safeCellText(current.vendor),
      current.date,
      safeCellText(current.documentNumber),
      safeCellText(product.unit),
      current.quantity,
      current.unitPrice,
      safeCellText(impact.baselineRows ? 'Средняя за день' : previous.rawName),
      safeCellText(impact.baselineRows ? [...new Set(impact.baselineRows.map(p=>p.vendor))].join(', ') : previous.vendor),
      previous.date,
      safeCellText(impact.baselineRows ? impact.baselineRows.map(p=>p.documentNumber || p.expenseId).join(', ') : previous.documentNumber),
      previous.unitPrice,
      percent,
      priceChangeAmount(impact),
      safeCellText(current.docUnit),
      impact.roundingOnly ? impact.amount : null,
    ]);
  }
  for (const c of [8,13]) effect.getColumn(c).numFmt = UNIT_PRICE;
  effect.getColumn(14).numFmt = '0.0####"%"';
  effect.getColumn(15).numFmt = RUB;
  effect.getColumn(17).numFmt = RUB;
  styleHeader(effect);
  autoWidth(effect, [15, 17]);
  const invoiceEffect = wb.addWorksheet('Оценка цен по накладным');
  invoiceEffect.addRow(['Товар', 'Поставщик', 'Дата', 'Счёт', 'Ед.', 'Количество', 'Сумма строки', 'Цена за ед.', 'Дата базы', 'Счета базы', 'Средняя цена базы', 'Изменение, %', 'Разница, ₽', 'В пределах округления, ₽']);
  for (const impact of invoicePrices.impacts) {
    const { product, current, previous, baselineRows, percent } = impact;
    invoiceEffect.addRow([
      safeCellText(current.rawName), safeCellText(current.vendor), current.date, safeCellText(current.documentNumber), safeCellText(product.unit),
      current.quantity, current.totalCents / 100, current.unitPrice, previous.date,
      safeCellText([...new Set(baselineRows.map((row) => row.documentNumber || row.expenseId))].join(', ')), previous.unitPrice, percent, priceChangeAmount(impact),
      impact.roundingOnly ? impact.amount : null,
    ]);
  }
  for (const c of [8,11]) invoiceEffect.getColumn(c).numFmt = UNIT_PRICE;
  invoiceEffect.getColumn(12).numFmt = '0.0####"%"';
  for (const c of [7, 13, 14]) invoiceEffect.getColumn(c).numFmt = RUB;
  styleHeader(invoiceEffect);
  autoWidth(invoiceEffect, [7, 13, 14]);
  const coverage = wb.addWorksheet('Охват сравнения');
  coverage.addRow([
    'Документ',
    'Исходная строка',
    'Поставщик',
    'Модель',
    'Статус',
    'Сумма',
    'Ед. поставщика',
    'Количество',
    'База НДС',
    'По поставщикам',
  ]);
  for (const { document: doc, line: l, product, confirmedIssue, estimateIssue, confirmedCompared, estimateCompared, confirmedTaxGap, estimateTaxGap } of covered) {
    coverage.addRow([
      safeCellText(doc.documentNumber),
      safeCellText(l.rawName),
      safeCellText(doc.vendor),
      safeCellText(product?.name),
      coverageStatus(confirmedIssue, confirmedCompared,confirmedTaxGap),
      l.lineTotal,
      safeCellText(l.docUnit),
      l.docQuantity,
      vatLabel(l.meta),
      coverageStatus(estimateIssue, estimateCompared,estimateTaxGap),
    ]);
  }
  styleHeader(coverage);
  autoWidth(coverage, [6]);
  const priceSummary = wb.addWorksheet('Итоги анализа цен');
  priceSummary.addRow(['Метод', 'Допущено строк', 'Сравнений', 'Без изменения', 'Подорожание', 'Удешевление', 'Итого', 'Всего строк', 'Сопоставлено строк']);
  for (const [label, rows, eligibleCount] of [
    ['У того же поставщика', invoicePrices.impacts, invoicePrices.currentEligibleCount],
    ['По товару у всех поставщиков', impacts, covered.filter((row) => !row.confirmedIssue).length],
  ] as const) {
    const { rise, fall, net, unchanged } = summarizePriceImpacts(rows);
    const comparedLines = rows.reduce((n, r) => n + (r.current.lineIds?.length ?? 1), 0);
    priceSummary.addRow([label, eligibleCount, rows.length, unchanged, rows.length ? rise : null, rows.length ? fall : null, rows.length ? net : null, covered.length, comparedLines]);
  }
  for (const column of [5, 6, 7]) priceSummary.getColumn(column).numFmt = RUB;
  styleHeader(priceSummary);
  autoWidth(priceSummary, [5, 6, 7]);
  const allocation = wb.addWorksheet('Распределение');
  allocation.addRow(['Документ', 'Направление бюджета', 'Строка', 'Товарная категория', 'Сумма']);
  const allocations = allocateDocuments(expenses, lines);
  for (const r of allocations)
    allocation.addRow([safeCellText(r.expense.documentNumber), safeCellText(categoryNames.get(r.expense.categoryId) ?? r.expense.categoryName), safeCellText(r.name), safeCellText(r.category), r.cents / 100]);
  allocation.getColumn(5).numFmt = RUB;
  styleHeader(allocation);
  autoWidth(allocation, [5]);
  const reconciliationSheet = wb.addWorksheet('Сверка документов');
  const gaps = vatGaps(lines, reconciliations);
  reconciliationSheet.addRow(['Дата', 'Документ', 'Поставщик', 'Сумма документа', 'Сумма строк', 'Разница', 'Статус', 'Сверить страницы с №', 'Возможный повтор, ₽','Уточнить НДС, строк',
    'НДС по счёту', 'Начислено с НДС', 'Сальдо на начало', 'Оплачено ранее']);
  for (const expense of sorted) {
    const result = reconciliations.get(expense.id)!;
    const overlap = warnings.get(expense.id)?.overlap;
    const part = result.settlement;
    reconciliationSheet.addRow([
      isoToUtcDate(expense.date), safeCellText(expense.documentNumber), safeCellText(expense.vendor),
      result.amountCents / 100, result.lineCents / 100, result.differenceCents / 100, warnings.get(expense.id)?.vat ? 'Сверить НДС' : reconciliationLabel[result.status],
      safeCellText(overlap?.other.documentNumber),overlap?.other.amount ?? null,gaps.get(expense.id)?.count ?? 0,
      ...(part ? [part.vatCents, part.chargedCents, part.openingCents, part.paidCents].map(cents => cents / 100) : []),
    ]);
  }
  reconciliationSheet.getColumn(1).numFmt = 'dd.mm.yyyy';
  for (const column of [4, 5, 6, 9, 11, 12, 13, 14]) reconciliationSheet.getColumn(column).numFmt = RUB;
  if (sorted.length) reconciliationSheet.autoFilter = {from:'A1',to:'N'+(sorted.length+1)};
  styleHeader(reconciliationSheet);
  autoWidth(reconciliationSheet, [4, 5, 6, 9, 11, 12, 13, 14]);
  const groups = wb.addWorksheet('Товарные категории');
  groups.addRow(['Категория', 'Строк', 'Документов', 'Сумма', 'Доля расходов']);
  for (const [name, group] of groupAllocations(allocations)) {
    groups.addRow([safeCellText(name), group.rows.length, new Set(group.rows.map(r => r.expense.id)).size,
      group.cents / 100, total ? group.cents / Math.round(total * 100) : null]);
  }
  const groupTotal = groups.addRow(['Итого', allocations.length, n, total, total ? 1 : null]);
  groups.getColumn(4).numFmt = RUB;
  groups.getColumn(5).numFmt = '0.0%';
  styleHeader(groups);
  groups.autoFilter = {from:'A1',to:'E' + (groupTotal.number - 1)};
  styleTotal(groups, groupTotal.number);
  autoWidth(groups, [4]);
  const { from, to } = periodRange(filter);
  const suffix = from || to ? `${from || 'начало'}_${to || 'сегодня'}` : 'все-время';
  await saveWorkbook(wb, `zakupki_${suffix}.xlsx`);
}

export async function downloadPriceHistory(series: PositionHistory[],sameSupplier=false) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Динамика цен');
  ws.addRow(['Позиция', 'Условия', 'Единица', 'Дата', 'Документ №', 'Поставщик', 'Цена, ₽/ед.', 'Изменение, ₽/ед.', 'Изменение, %',
    'Товарная категория', 'Количество', 'Сумма', 'В накладной', 'ИНН поставщика', 'Средняя за день, ₽/ед.', 'Изменение средней, %', 'Сравнение']);
  for (const s of series) {
    for (const day of [...s.history].reverse()) for (const p of day.purchases ?? [day]) {
      ws.addRow([safeCellText(s.name), safeCellText(s.terms), safeCellText(s.unit), isoToUtcDate(p.doc.date), safeCellText(p.doc.documentNumber), safeCellText(p.doc.vendor),
        p.price, p.delta, p.percent === null ? null : p.percent / 100,
        safeCellText(p.category), p.quantity, p.total, safeCellText(p.rawNames.join(' / ')), safeCellText(p.doc.vendorInn),
        day.price,day.percent === null ? null : day.percent / 100,sameSupplier ? 'Тот же поставщик' : 'Все поставщики']);
    }
  }
  ws.getColumn(4).numFmt = 'dd.mm.yyyy';
  for (const c of [7,8,15]) ws.getColumn(c).numFmt = UNIT_PRICE;
  ws.getColumn(9).numFmt = '0.0####%';
  ws.getColumn(12).numFmt = RUB;
  ws.getColumn(16).numFmt = '0.0####%';
  ws.autoFilter = { from: 'A1', to: 'Q' + ws.rowCount };
  styleHeader(ws);
  autoWidth(ws, [7, 8, 12]);
  await saveWorkbook(wb, 'zakupki_динамика_цен.xlsx');
}

async function saveWorkbook(wb: import('exceljs').Workbook, filename: string) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
