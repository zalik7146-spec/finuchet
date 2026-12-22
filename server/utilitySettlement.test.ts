import { expect, test, vi } from 'vitest';
import { sanitizeItems } from './documents';
import { extractExpenses } from '../src/lib/extract';
import { draftLinesToInput } from '../src/lib/draftLines';
import { documentReconciliation } from '../src/lib/reconciliation';

const utilitySettlement = { opening: -5.05, paid: 75.05, charged: 120, vat: 20, payable: 39.9 };
const row = { rawName: 'Электроэнергия', docQuantity: 10, docUnit: 'кВт·ч', lineTotal: 100, notGoods: true, vatBasis: 'net' };
const bill = { vendor: 'Энергия', date: '2026-03-01', confidence: 'high', categoryId: 'services',
  currency: 'RUB', amount: 39.9, lines: [row], utilitySettlement };
const parse = (patch: Record<string,unknown> = {}, text = false) => sanitizeItems(
  {items: [{ ...bill, ...patch }]}, [{ id: 'services', name: 'Коммунальные услуги' }], new Set<string>(), text,
)[0];

test('напечатанный блок расчёта проходит от сервера в черновик и сохраняется без выдуманной ставки', async () => {
  const item = parse();
  expect(item.lines[0]).toMatchObject({ lineTotal: 100, settlement: { openingCents: -505, vatCents: 2000, paidCents: 7505, payableCents: 3990 } });
  expect(item.lines[0].priceTerms?.vatRate).toBeUndefined();
  expect(item.confidence).toBe('high');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [item] })));
  try {
    const [draft] = await extractExpenses({file:new File(['test'], 'utility.pdf', { type:'application/pdf' })}, [], []);
    expect(draft.isPurchase).toBe(false);
    expect(documentReconciliation(bill.amount, [100], draft.lines).status).toBe('settlement');
    const [saved] = draftLinesToInput(draft.lines, new Map());
    expect(saved.meta?.settlement).toEqual(item.lines[0].settlement);
    expect(saved.meta?.service).toBe(true);
    expect(saved.lineTotal).toBe(100);
    expect(documentReconciliation(bill.amount, [100], [saved]).status).toBe('settlement');
  } finally { vi.unstubAllGlobals(); }
});

test('пропуск, противоречие и посторонняя строка не дают закрыть сверку', () => {
  for (const extra of [
    { paid: undefined }, { opening: null }, { paid: '' }, { vat: '20' }, { charged: 120.001 },
    { payable: 39.91 }, { vat: 19.99 }, { paid: -75.05 }, { opening: 5.05 },
  ]) expect(parse({utilitySettlement: { ...utilitySettlement, ...extra }}).lines[0].settlement).toBeUndefined();
  for (const patch of [
    { lines: [{...row, notGoods: false}] }, { lines: [{...row, vatBasis: 'gross'}] },
    { lines: [{...row, rawName: 'Услуга по доставке', docUnit: 'шт'}] },
    { lines: [{...row, vatMark:'10%'}] }, { lines: [row, row] }, { vatTotal: 19.99 },
    { amount: 20 }, { utilitySettlement: undefined },
  ]) expect(parse(patch).lines[0].settlement).toBeUndefined();
  expect(parse({}, true).lines[0].settlement).toBeUndefined();
  expect(parse({lines:[{...row,vatMark:'20%'}]}).lines[0].settlement).toBeDefined();
});
