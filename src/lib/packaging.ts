import type { BaseUnit } from '../types';

const unitAliases: Record<string, string> = {
  kg: 'кг', g: 'г', ml: 'мл', l: 'л', pcs: 'шт', 'т. шт': 'т.шт', 'тыс шт': 'т.шт',
  килограмм: 'кг',
  килограмма: 'кг',
  килограммы: 'кг',
  килограммов: 'кг',
  грамм: 'г',
  грамма: 'г',
  граммов: 'г',
  гр: 'г',
  тонна: 'т',
  тонны: 'т',
  тонн: 'т',
  тн: 'т',
  штука: 'шт',
  штуки: 'шт',
  штук: 'шт',
  литр: 'л',
  литра: 'л',
  литров: 'л',
  миллилитр: 'мл',
  коробка: 'кор',
  коробки: 'кор',
  короб: 'кор',
  упак: 'уп',
  упаковка: 'уп',
  упаковки: 'уп',
  упаковок: 'уп',
  рулон: 'рул',
  рулона: 'рул',
  пара: 'пар',
  пары: 'пар',
  бутылка: 'бут',
  бутылки: 'бут',
  ведро: 'вед',
  ведра: 'вед',
  мешок: 'меш',
  мешка: 'меш', мешки: 'меш', мешков: 'меш',
  банка: 'бан', банки: 'бан', пачка: 'пач', пакеты: 'пак', пакет: 'пак',
  метр: 'м', метры: 'м', метров: 'м',
  'тыс.шт': 'т.шт',
  'тыс. шт': 'т.шт',
};

export function unitName(name: string) {
  const u = name.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ').replace(/\.$/, '');
  return Object.hasOwn(unitAliases,u) ? unitAliases[u] : u;
}

/** Прямой метрический пересчёт единиц без догадок (тонны → кг, г → кг, мл → л, тыс. шт → шт). */
export function metricConversionQuantity(
  docQty: number | null,
  docUnit: string,
  targetUnit: BaseUnit,
): { quantity: number; factor: number } | null {
  if (docQty === null || !Number.isFinite(docQty) || docQty <= 0) return null;
  const u = unitName(docUnit);
  let factor: number | null = null;
  if (targetUnit === 'кг' && u === 'т') factor = 1000;
  else if (targetUnit === 'кг' && u === 'г') factor = 0.001;
  else if (targetUnit === 'л' && u === 'мл') factor = 0.001;
  else if (targetUnit === 'шт' && u === 'т.шт') factor = 1000;
  if (factor === null) return null;
  const quantity = Math.round(docQty * factor * 1000) / 1000;
  return Number.isSafeInteger(Math.round(docQty * factor * 1000)) && quantity > 0 && Math.abs(quantity - docQty * factor) < 1e-8 ? { quantity, factor } : null;
}

export function baseUnitForDocument(docUnit: string): BaseUnit | '' {
  const unit = unitName(docUnit);
  if (unit === 'т' || unit === 'г') return 'кг';
  if (unit === 'мл') return 'л';
  if (unit === 'т.шт') return 'шт';
  return unit === 'кг' || unit === 'л' || unit === 'м' || unit === 'шт' || unit === 'уп' ? unit : '';
}

const metricSizes = (raw: string) => [...raw.toLowerCase().normalize('NFKC')
  .matchAll(/(?<![\d.,])(\d+(?:[,.]\d+)?)\s*(кг|гр\.?|г|мл|л|kg|g|ml|l)(?![\p{L}\d])/gu)].map(([, amount, token]) => {
    const unit = /^(мл|л|ml|l)$/u.test(token) ? 'л' : 'кг';
    const value = Number(amount.replace(',', '.')) / (/^(кг|kg|л|l)$/u.test(token) ? 1 : 1000);
    return { unit, value };
  });

/** Отпечаток фасовки для цены за штуку. 0,25 кг и 250 г эквивалентны. */
export function packageIdentity(raw: string, unit: string) {
  if (!['шт', 'уп', 'пар'].includes(unitName(unit))) return '';
  const name = raw.toLowerCase().replace(/ё/gu, 'е');
  if (/этикетк|^\s*\d+\s*[хx×*]\s*\d+\s*мм/u.test(name)) {
    // Разные макеты одного формата не образуют пару цен.
    return name.replace(/[\s«»"“”]/gu, '').replace(/(\d)[хx*](?=\d)/gu, '$1×');
  }
  const sizes = metricSizes(name).map(s => s.value + s.unit);
  const count = name.match(/(\d+)\s*шт(?:ук)?(?![\p{L}])/u)?.[1];
  const multi = name.match(/(\d+)\s*[хx×*]\s*\d+(?:[.,]\d+)?\s*(?:кг|г|гр|л|мл)(?![\p{L}])/u)?.[1];
  const model = name.match(/(?:^|[\s,(])(?:модел[ьи]|арт(?:икул)?)\.?\s*[:№]?\s*([\p{L}\d][\p{L}\d./-]*)/u)?.[1];
  return [...sizes, count && count + 'шт', multi && multi + '×', model].filter(Boolean).join(' ');
}

export function packingFactor(rawName: string, docUnit: string, target: BaseUnit): number | undefined {
  if (target !== 'кг' && target !== 'л') return;
  const unit = unitName(docUnit.split(/[\s(]/u)[0]);
  if (!['меш','уп','кор','бут','шт','бан','пак','пач','вед','ящ','ящик'].includes(unit)) return;
  const name = rawName + ' ' + docUnit;
  if (/этикетк|\d\s*(?:[×xх*–—/-]\s*\d|\s\d{3}(?!\d))|\d+\s*шт\.?\s*\/\s*(?:уп|кор)/iu.test(name)) return;
  const sizes = metricSizes(name);
  if (sizes.length !== 1 || sizes[0].unit !== target || sizes[0].value <= 0) return;
  return sizes[0].value;
}

export const sameQuantity = (a: number, b: number) =>
  Number.isSafeInteger(Math.round(a * 1000)) && Math.round(a * 1000) === Math.round(b * 1000);

export function quantityIssue(
  row: {docUnit: string; docQuantity: number | null; baseQuantity: number | null; rawName: string; meta?: {factor?: number; confirmed?: boolean}},
  target: BaseUnit,
): string | null {
  const u = unitName(row.docUnit);
  const qty = row.docQuantity;
  const base = row.baseQuantity;
  if (!base || base <= 0 || !Number.isSafeInteger(Math.round(base * 1000))) return 'Уточнить количество';
  if (!u || !qty || qty <= 0 || !Number.isSafeInteger(Math.round(qty * 1000))) return 'Уточните количество и единицу в накладной';
  if (u === target && !sameQuantity(qty, base)) return 'Расходится количество в одной единице измерения';
  const factor = row.meta?.factor;
  if (factor !== undefined && (!Number.isFinite(factor) || factor <= 0 || !sameQuantity(qty * factor, base))) {
    return 'Коэффициент не совпадает с количеством';
  }
  if (u === target) return null;
  const direct = baseUnitForDocument(u);
  if (direct && direct !== target && !['шт', 'уп'].includes(direct)) return 'Уточнить пересчёт фасовки';
  const expected = metricConversionQuantity(qty, u, target)?.quantity;
  if (expected !== undefined) return sameQuantity(expected, base) ? null : 'Проверьте пересчёт единиц';
  if (direct === target) return 'Уточнить точность количества';
  const size = packingFactor(row.rawName, row.docUnit, target);
  if (size !== undefined) return sameQuantity(qty * size, base) ? null : 'Количество не совпадает с фасовкой';
  if (factor !== undefined) return null;
  // Само по себе различие чисел не доказывает пересчёт из упаковок.
  return 'Уточнить пересчёт фасовки';
}
