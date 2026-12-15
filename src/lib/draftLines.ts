import type { BaseUnit, DraftLine, ExpenseLine, ExpenseLineInput, Product } from '../types';
import { packingFactor } from './packaging';
import { validVatRate } from './priceTerms';
import { decimalInput, parseAmount } from './format';

const key = (s: string) => s.trim().toLowerCase();

/** «500», «1 000,5» → число; пусто или не число → null. */
export function parseQuantity(s: string): number | null {
  const cleaned = decimalInput(s);
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n > 0 && n < 100_000_000_000 && Number.isSafeInteger(Math.round(n * 1000)) ? n : null;
}

export const quantityToInput = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));

/** «0,5», «1 000.25» → положительное число до 6 знаков после запятой; пусто или не число → null. */
export function parseFactor(s: string): number | null {
  const cleaned = decimalInput(s);
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(Math.round(n * 1_000_000)) && n > 0 ? n : null;
}

/** «10», «20,5», «0» → ставка НДС 0..100%; пусто или не число → null. */
export function parseVatRate(s: string): number | null {
  const cleaned = decimalInput(s.trim().replace(/%$/u, ''));
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return validVatRate(n) ? n : null;
}

/** Цена за единицу по сумме строки; null, если количество не задано. */
export function lineUnitPrice(l: DraftLine): number | null {
  const qty = parseQuantity(l.baseQuantity);
  const total = parseAmount(l.lineTotal);
  if (qty === null || !(total >= 0)) return null;
  return Math.round(total * 100) * 10 / Math.round(qty * 1000);
}

/** Ошибки, без исправления которых позицию не сохранить. Нерешённая привязка к товару сюда не входит — см. lineWarning. */
export function validateLine(l: DraftLine): string | null {
  if (l.vatRateInput !== undefined) {
    if (l.meta?.vat !== 'none' && l.vatRateInput.trim() !== '' && parseVatRate(l.vatRateInput) === null) {
      return 'Введите ставку НДС от 0 до 100%';
    }
  } else if (l.meta?.vatRate !== undefined && !validVatRate(l.meta.vatRate)) {
    return 'Введите ставку НДС от 0 до 100%';
  }
  if (l.factorInput !== undefined && l.factorInput.trim() !== '' && parseFactor(l.factorInput) === null) {
    return 'Введите положительный коэффициент пересчёта';
  }
  if (!l.rawName.trim()) return 'Укажите название позиции';
  if (l.rawName.trim().length > 300) return 'Название позиции длиннее 300 символов';
  if (l.newProduct && l.newProduct.name.trim().length > 120) return 'Название товара длиннее 120 символов';
  if (l.docUnit.trim().length > 20) return 'Единица документа длиннее 20 символов';
  if (!l.notGoods && l.docQuantity.trim() && parseQuantity(l.docQuantity) === null) return 'Количество в документе должно быть положительным, до трёх знаков после запятой';
  if (!l.notGoods && l.baseQuantity.trim() && parseQuantity(l.baseQuantity) === null) return 'Количество для сравнения должно быть положительным, до трёх знаков после запятой';
  if (!(parseAmount(l.lineTotal) >= 0)) return 'Укажите сумму позиции';
  return null;
}

/** Предупреждение о данных для подтверждённого сравнения. */
export function lineWarning(l: DraftLine): string | null {
  if (l.notGoods) return null;
  if (l.catalogIssue) return l.catalogIssue;
  if (l.meta?.reviewPrice) return l.meta.reviewPrice;
  if (!l.productId && !l.newProduct?.name.trim()) return 'Для подтверждённого сравнения укажите товар';
  if (!l.productId && !l.newProduct?.unit) return 'Укажите единицу нового товара';
  if (parseQuantity(l.baseQuantity) === null) return 'Нет количества — цена за единицу не посчитается';
  return null;
}

/**
 * Позиции для сохранения черновика. У уже сохранённого расхода, позиции которого не трогали, — undefined:
 * хранилище тогда не перезаписывает позиции (иначе правка даты могла бы стереть их).
 */
export function linesForSave(
  d: { id?: string; linesDirty?: boolean; lines: DraftLine[] },
  idByName: Map<string, string>,
): ExpenseLineInput[] | undefined {
  if (d.id && !d.linesDirty) return undefined;
  return draftLinesToInput(d.lines, idByName);
}

/** Новые товары из всех черновиков пакета: без повторов (без учёта регистра) и без тех, что уже есть в справочнике. */
export function newProductsToCreate(lineGroups: DraftLine[][], products: Product[]): Array<{ name: string; unit: BaseUnit }> {
  const known = new Map(products.map((p) => [key(p.name), p.unit]));
  const out = new Map<string, { name: string; unit: BaseUnit }>();
  for (const l of lineGroups.flat()) {
    if (l.notGoods || l.productId || !l.newProduct?.unit) continue;
    const name = l.newProduct.name.trim();
    if (!name) continue;
    const id = key(name);
    const unit = known.get(id) ?? out.get(id)?.unit;
    if (unit && unit !== l.newProduct.unit) throw new Error(`У товара «${name}» указаны разные единицы. Проверьте позицию.`);
    if (!unit) out.set(id, { name, unit: l.newProduct.unit });
  }
  return [...out.values()];
}

/** Строки черновика → позиции для сохранения. idByName — id товаров по названию в нижнем регистре. */
export function draftLinesToInput(lines: DraftLine[], idByName: Map<string, string>): ExpenseLineInput[] {
  return lines.map((l, position) => {
    const productId = l.notGoods ? null : (l.productId ?? (l.newProduct?.unit ? (idByName.get(key(l.newProduct.name)) ?? null) : null));
    const vatRate =
      l.meta?.vat === 'none'
        ? undefined
        : l.vatRateInput !== undefined
          ? (parseVatRate(l.vatRateInput) ?? undefined)
          : l.meta?.vatRate;
    const factor = l.factorInput !== undefined ? (parseFactor(l.factorInput) ?? undefined) : l.meta?.factor;
    return {
      id: l.savedId,
      position,
      meta: {
        ...l.meta,
        vatRate,
        factor,
        service: l.notGoods,
        reviewProduct: l.notGoods ? undefined : l.catalogIssue,
        confirmed: !!productId && (l.meta?.confirmed === true || !!l.newProduct?.name.trim()),
      },
      rawName: l.rawName.trim(),
      productId,
      docQuantity: parseQuantity(l.docQuantity),
      docUnit: l.docUnit.trim(),
      baseQuantity: parseQuantity(l.baseQuantity),
      lineTotal: parseAmount(l.lineTotal),
    };
  });
}

/** Названия из документов, которых ещё нет среди алиасов товара: так ИИ быстрее узнаёт товар в следующий раз. */
export function aliasUpdates(inputs: ExpenseLineInput[][], products: Product[]): Map<string, string[]> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const out = new Map<string, string[]>();
  for (const l of inputs.flat()) {
    const p = l.productId ? byId.get(l.productId) : undefined;
    if (!p) continue;
    const current = out.get(p.id) ?? [];
    const taken = new Set([key(p.name), ...p.aliases.map(key), ...current.map(key)]);
    if (taken.has(key(l.rawName)) || p.aliases.length + current.length >= 50) continue;
    out.set(p.id, [...current, l.rawName.trim()]);
  }
  return out;
}

/** Объединяет существующие и новые алиасы без регистрозависимых дублей и в пределах лимита БД. */
export function mergeAliasList(productName: string, existing: string[], incoming: string[], maxCount = 500): string[] | null {
  const taken = new Set([key(productName), ...existing.map(key)]);
  const added: string[] = [];
  for (const raw of incoming) {
    const cleaned = raw.trim();
    const k = key(cleaned);
    if (!k || taken.has(k) || existing.length + added.length >= maxCount) continue;
    taken.add(k);
    added.push(cleaned);
  }
  return added.length ? [...existing, ...added] : null;
}

/** Сохранённая позиция → строка черновика (при открытии расхода на редактирование). */
export function lineToDraft(l: ExpenseLine): DraftLine {
  return {
    key: crypto.randomUUID(),
    savedId: l.id,
    catalogIssue: l.meta?.reviewProduct,
    rawName: l.rawName,
    productId: l.productId,
    meta: l.meta,
    notGoods: l.meta?.service === true,
    docQuantity: quantityToInput(l.docQuantity),
    docUnit: l.docUnit,
    baseQuantity: quantityToInput(l.baseQuantity),
    lineTotal: l.lineTotal.toFixed(2).replace('.', ','),
  };
}

/** Подсказка для явной фасовки вроде «мешок 50 кг». Составные размеры требуют ручной сверки. */
export function packingWarning(line: DraftLine, unit?: BaseUnit): string | null {
  if (line.notGoods || (unit !== 'кг' && unit !== 'л')) return null;
  const count = parseQuantity(line.docQuantity);
  const quantity = parseQuantity(line.baseQuantity);
  const factor = packingFactor(line.rawName, line.docUnit, unit);
  if (!count || !quantity || !factor) return null;
  const expected = count * factor;
  if (!factor || Math.abs(expected - quantity) < 0.00051) return null;
  return `По фасовке ожидается ${expected.toLocaleString('ru-RU')} ${unit} (${count} × ${factor.toLocaleString('ru-RU')} ${unit}), указано ${line.baseQuantity} ${unit}`;
}
