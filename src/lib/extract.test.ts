import { expect, test, vi } from 'vitest';
import { draftLinesToInput } from './draftLines';
import { extractExpenses, serializeProductsForExtract, validateFile } from './extract';

test('черновик заполняет НДС построчно, сохраняет исправление и исходный результат', async () => {
  const conditions = [{ vat: 'gross', vatRate: 10 }, { vatRate: 0 }, { vat: 'none' }, {}];
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [{
    date: '2026-12-09', amount: 40, lines: conditions.map(priceTerms => ({
      rawName: 'Позиция', docQuantity: 1, docUnit: 'шт', baseQuantity: 1, lineTotal: 10, priceTerms,
    })),
  }] })));
  try {
    const [draft] = await extractExpenses({ file: new File(['scan'], 'invoice.png', { type: 'image/png' }) }, [], []);
    expect(draft.lines.map(l => [l.meta?.vat, l.meta?.vatRate])).toEqual([
      ['gross', 10], [undefined, 0], ['none', undefined], [undefined, undefined],
    ]);
    draft.lines[0].meta!.vatRate = 5;
    const saved = draftLinesToInput(draft.lines, new Map());
    expect(saved[0].meta).toMatchObject({ vatRate: 5, recognized: { priceTerms: { vatRate: 10 } } });
  } finally {
    vi.unstubAllGlobals();
  }
});

const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('отмена прекращает запрос, в том числе при ожидании тела ответа', async () => {
  const aborted = new AbortController();
  aborted.abort();
  const request = vi.fn((_url, args) => Promise.resolve({ok:true, json: () => new Promise<never>((_,reject) =>
    args.signal.addEventListener('abort',() => reject(new Error('aborted')), {once:true}))}));
  vi.stubGlobal('fetch',request);
  try {
    await expect(extractExpenses({text:'чек'},[],[],null,aborted.signal)).rejects.toThrow('отменено');
    expect(request).not.toHaveBeenCalled();
    const active = new AbortController();
    const pending = extractExpenses({text:'чек'},[],[],null,active.signal);
    await Promise.resolve();
    active.abort();
    await expect(pending).rejects.toThrow('отменено');
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

test('пустой или нечитаемый ответ не создаёт пустую форму под видом успешного распознавания', async () => {
  try {
    for (const body of ['<html>loading</html>', 'null', '{"items":[]}', '{}']) {
      vi.stubGlobal('fetch',async () => new Response(body));
      await expect(extractExpenses({text:'чек'},[],[])).rejects.toThrow('Повторите распознавание');
    }
  } finally { vi.unstubAllGlobals(); }
});

test('временный файл Excel «~$…» отклоняется с подсказкой', () => {
  expect(validateFile(new File(['x'], '~$расчет тары.xlsx', { type: xlsx }))).toBe(
    'Это временный файл, который Excel создаёт, пока документ открыт. Выберите сам документ — без «~$» в начале имени.',
  );
});

test('обычный .xlsx проходит', () => {
  expect(validateFile(new File(['x'], 'расчет тары.xlsx', { type: xlsx }))).toBeNull();
});

test('справочник товаров при распознавании ограничивается по количеству и объёму JSON', () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({
    id: `id-${i}`,
    name: `Товар номер ${i} с длинным названием для проверки ограничения`,
    unit: 'кг' as const,
    aliases: ['Алиас 1', 'Алиас 2', 'Алиас 3', 'Алиас 4', 'Алиас 5', 'Алиас 6', 'Алиас 7', 'Алиас 8', 'Алиас 9', 'Алиас 10'],
    createdAt: 0,
  }));
  const serialized = serializeProductsForExtract(many);
  const parsed = JSON.parse(serialized) as Array<{ aliases: string[] }>;
  expect(parsed.length).toBeLessThanOrEqual(1500);
  expect(parsed[0].aliases).toHaveLength(8);
  expect(new TextEncoder().encode(serialized).length).toBeLessThanOrEqual(512 * 1024);
});
