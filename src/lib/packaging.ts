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
  коробов: 'кор',
  ящик: 'ящ',
  ящика: 'ящ',
  ящиков: 'ящ',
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
  .replace(/(розлив|разлив|фасовка|фас|объем|объём)\.(?=\d)/gu, '$1 ')
  .matchAll(/(?<![\d.,])(\d+(?:[,.]\d+)?)\s*(кг|гр\.?|г|мл|л|kg|g|ml|l)(?![\p{L}\d])/gu)].map(([, amount, token]) => {
    const unit = /^(мл|л|ml|l)$/u.test(token) ? 'л' : 'кг';
    const value = Number(amount.replace(',', '.')) / (/^(кг|kg|л|l)$/u.test(token) ? 1 : 1000);
    return { unit, value };
  });

/** Размер спецодежды или перчаток — часть товара, даже если справочник общий. */
export function apparelSize(raw: string) {
  const name = raw.normalize('NFKC').toLowerCase();
  if (!/(?:перчатк|варежк|рукавиц|халат|костюм|жилет|комбинезон|бахил|нарукавник|фартук|галош|ботинк|сапог|футболк|куртк)/u.test(name)) return '';
  const sizes = [...name.matchAll(/(?:^|[\s(,:/])((?:[2-9]|x{1,4})?x[sl]|[sml])(?=$|[\s),;/.])/gu)].map(m=>m[1].toUpperCase());
  const numeric = /(?:размер|р-р|разм)\.?\s*[:№]?\s*(\d{1,3}(?:[.,]\d)?(?:\s*[-–/]\s*\d{1,3})?)(?![\d\p{L}])/u.exec(name);
  if (numeric) sizes.push(numeric[1].replace(/\s+/gu,'').replace('–','-').replace(',','.'));
  return [...new Set(sizes)].join('/');
}

export function packageLabel(size: string) {
  return size.replace(/(?:^| )разм=([^ ]+)/gu,' размер $1').trim()
    .replace(/(?<![\d.])0\.00(\d)кг(?!\p{L})/gu,'$1 г')
    .replace(/(\d)(кг|л|шт|пар)/gu,'$1 $2').replace(/(\d)\.(\d)/gu,'$1,$2');
}

export function variantTitle(name:string,raw?:string) {
  const size = raw && apparelSize(raw);
  return size && apparelSize(name) !== size ? name+' · '+size : name;
}

/** Отпечаток фасовки для цены за штуку. 0,25 кг и 250 г эквивалентны. */
export function packageIdentity(raw: string, unit: string) {
  if (!['шт', 'уп', 'пар'].includes(unitName(unit))) return '';
  const name = raw.toLowerCase().replace(/ё/gu, 'е');
  if (/этикетк|^\s*\d+\s*[хx×*]\s*\d+\s*мм/u.test(name)) {
    // Разные макеты одного формата не образуют пару цен.
    return name.replace(/[\s«»"“”]/gu, '').replace(/(\d)[хx*](?=\d)/gu, '$1×');
  }
  const sizes = metricSizes(name).map(s => s.value + s.unit);
  const garment = apparelSize(raw);
  const pairs = name.match(/(\d+)\s*пар(?:ы|а)?(?![\p{L}])/u)?.[1];
  const count = name.match(/(\d+)\s*шт(?:ук)?(?![\p{L}])/u)?.[1];
  const multi = name.match(/(\d+)\s*[хx×*]\s*\d+(?:[.,]\d+)?\s*(?:кг|г|гр|л|мл)(?![\p{L}])/u)?.[1];
  const model = name.match(/(?:^|[\s,(])(?:модел[ьи]|арт(?:икул)?)\.?\s*[:№]?\s*([\p{L}\d][\p{L}\d./-]*)/u)?.[1];
  return [garment && 'разм='+garment, pairs && pairs+'пар', ...sizes, count && count + 'шт', multi && multi + '×', model].filter(Boolean).join(' ');
}

/** Число штук в конкретной таре. Не используем «1х6» или число в скобках как доказательство. */
function unitsInPack(name: string) {
  const counts: { unit: string; count: number }[] = [];
  for (const match of name.matchAll(/(?<![\d.,])1\s*(кор(?:об(?:ка)?)?|уп(?:ак(?:овка)?)?|ящ(?:ик)?|рул(?:он)?)\.?\s*[/=]\s*(\d+)\s*шт(?!\p{L})/gu)) {
    counts.push({ unit:unitName(match[1]), count:Number(match[2]) });
  }
  for (const match of name.matchAll(/(?<![\d.,])(\d+)\s*шт\.?\s*\/\s*(кор(?:об(?:ка)?)?|уп(?:ак(?:овка)?)?|ящ(?:ик)?|рул(?:он)?)(?!\p{L})/gu)) {
    counts.push({ unit:unitName(match[2]), count:Number(match[1]) });
  }
  return counts;
}

/** У весового товара масса головки, круга или куска в названии может быть номинальной. */
export function variableWeight(rawName: string, docUnit: string, target?: BaseUnit | '') {
  if (target !== 'кг' || !['шт','уп','кор','ящ','пак','пач'].includes(unitName(docUnit))) return false;
  const name = rawName.normalize('NFKC').toLowerCase().replace(/ё/gu,'е');
  return /(?:^|[ ,(])(?:весов(?:ой|ая|ые|ое)|на вес|переменн\p{L}* вес)(?=$|[\s,.)])/u.test(name)
    || /(?:около|примерно|~|≈)\s*\d+(?:[.,]\d+)?\s*(?:кг|г|гр|kg|g)(?!\p{L})|(?:кг|гр?)\s*(?:±|\+\/-)/u.test(name)
    || /(?:^|[ ,(])сыр(?:$|[\s,."«)])/u.test(name) && /(?:^|[ ,(])(?:круг|головк[аи]|головок)(?=$|[\s,.)])/u.test(name);
}

export const weightSignature = (rawName: string, unit: string, qty: number | null, base: number | null) =>
  JSON.stringify([rawName.trim(),unitName(unit),qty,base]);

export function packingFactor(rawName: string, docUnit: string, target: BaseUnit): number | undefined {
  if (target !== 'кг' && target !== 'л' && target !== 'шт') return;
  if (variableWeight(rawName,docUnit,target)) return;
  const unit = unitName(docUnit.trim().split(/[\s(]/u)[0]);
  if (!['меш','уп','кор','бут','шт','бан','пак','пач','вед','ящ','рул'].includes(unit) || unit === target) return;
  // Не склеиваем артикул в конце названия с отдельной колонкой «шт».
  // Номер ГОСТа не означает диапазон массы. Составную единицу оставляем для проверки.
  const title = rawName.toLowerCase().normalize('NFKC')
    .replace(/(?:^|\s)[а-яa-z]{1,6}-\d{2,6}-\d{1,4}(?![лгgl])[а-яa-z](?=$|[\s,)])/gu, ' ')
    .replace(/(?:^|\s)гост\s+(?:р\s+)?\d{3,6}(?:[.-]\d{1,5})*[-–]\d{2,4}(?=$|[\s,)])/gu, ' ');
  const name = /\d/u.test(docUnit) ? title + ' ' + docUnit.toLowerCase().normalize('NFKC') : title;
  if (/этикетк|\d\s*(?:[×xх*–—/-]\s*\d|\s\d{3}(?!\d))/u.test(name)) return;
  if (/(?:кг|гр?|м?л|kg|g|ml|l)\.?\s*(?:[×xх*+]\s*\d|\s\d{1,3}\s*$)/u.test(name)) return;
  const packs = unitsInPack(name);
  if (packs.length > 1 || (packs.length && (!Number.isSafeInteger(packs[0].count) || packs[0].count < 1))) return;
  // Несколько количеств, бонусы и вложенная тара не доказывают число штук на единицу.
  const counts = name.match(/\d+\s*шт(?:ук[аи]?)?(?!\p{L})/gu) ?? [];
  if (counts.length > packs.length || /(?:\d+\s*(?:короб(?:ка)?|уп(?:ак(?:овка)?)?|ящ(?:ик)?)\.?\s*[/=]\s*\d+\s*(?:уп|пач|пак)|\d+\s*(?:уп|пач|пак)(?:ак)?\.?\s*\/\s*(?:кор|ящ))/u.test(name)) return;
  const pack = packs[0];
  if (target === 'шт') return pack?.unit === unit ? pack.count : undefined;
  // Вместимость пустой тары не является массой или объёмом приобретённого продукта.
  if (/^(?:бутылк[аи]|ведр[оа]|мешки|мешок|канистра|контейнер|банка|пакеты?|бак|ёмкость|емкость|тара|лоток|форма|крышка|тележка[ ‐‑–-]чан)(?:\s|$)/u.test(name.trim()) || unit === 'рул') return;
  const sizes = metricSizes(name);
  if (sizes.length !== 1 || sizes[0].unit !== target || !Number.isFinite(sizes[0].value) || sizes[0].value <= 0) return;
  if (/(?:брутто|(?:кг|м?л|г)\s*\/\s*(?:мин|час|сек|м[²2³3]?)(?!\p{L}))/u.test(name)) return;
  if (pack) {
    if (unit === pack.unit) {
      if (/(?:(?:нетто|вес|масса|объем|объём) (?:короб|ящик|упаков)|(?:кг|м?л|г)\s*\/\s*(?:кор|ящ|уп))/u.test(name)) return;
      // Приводим к точности поля коэффициента без хвоста 0.1 × 3 → 0.30000000000000004.
      const factor = sizes[0].value * pack.count;
      const scaled = Math.round(factor * 1_000_000);
      return Number.isSafeInteger(scaled) && scaled > 0 && Math.abs(scaled / 1_000_000 - factor) < 1e-10
        ? scaled / 1_000_000 : undefined;
    }
    if (!['шт','бут','бан'].includes(unit)) return;
  }
  return sizes[0].value;
}

export const sameQuantity = (a: number, b: number) =>
  Number.isSafeInteger(Math.round(a * 1000)) && Math.round(a * 1000) === Math.round(b * 1000);

export function quantityIssue(
  row: {docUnit: string; docQuantity: number | null; baseQuantity: number | null; rawName: string; meta?: {factor?: number; confirmed?: boolean; weightCheck?:string}},
  target: BaseUnit,
): string | null {
  const u = unitName(row.docUnit);
  const qty = row.docQuantity;
  const base = row.baseQuantity;
  const byWeight = variableWeight(row.rawName,u,target);
  if (byWeight && (!base || row.meta?.weightCheck !== weightSignature(row.rawName,u,qty,base))) {
    return 'Сверьте фактический вес в накладной. Вес из названия может быть примерным';
  }
  if (!base || base <= 0 || !Number.isSafeInteger(Math.round(base * 1000))) return 'Уточнить количество';
  if (!u || !qty || qty <= 0 || !Number.isSafeInteger(Math.round(qty * 1000))) return 'Уточните количество и единицу в накладной';
  if (u === target && !sameQuantity(qty, base)) return 'Расходится количество в одной единице измерения';
  const factor = row.meta?.factor;
  if (factor !== undefined && (!Number.isFinite(factor) || factor <= 0 || !sameQuantity(qty * factor, base))) {
    return 'Коэффициент не совпадает с количеством';
  }
  if (u === target || byWeight) return null;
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
