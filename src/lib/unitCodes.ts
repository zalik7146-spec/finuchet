import type { ExpenseLine, PriceTerms, SourceType } from '../types';
import { unitName } from './packaging';
import { toCents } from './money';
import { validVatRate, vatCents } from './priceTerms';

// В УПД код ОКЕИ напечатан рядом с количеством. Совпадение возможно и у настоящей поставки.
const unitCodes = new Map([['кг',166], ['г',163], ['т',168], ['шт',796], ['л',112]]);

export function unitCodeWarning(quantity: number | null, unit: string) {
  const name = unitName(unit);
  if (!quantity || unitCodes.get(name) !== quantity) return;
  return 'Число ' + quantity + ' совпадает с кодом «' + name + '». Сверьте количество в графе 3';
}

type CheckedFields = Pick<ExpenseLine, 'docUnit' | 'docQuantity' | 'lineTotal'>;
export const quantitySignature = (line: CheckedFields) => JSON.stringify([unitName(line.docUnit), line.docQuantity, Math.round(line.lineTotal * 100)]);

/** Не приравниваем цену до налога к сумме с налогом. Допускаем округление цены до копейки. */
export function printedPriceCheck(qty: number, price: number, total: number, terms?: PriceTerms, basis?: 'net' | 'gross') {
  const net = basis === 'net' && terms?.vat === 'gross';
  const gross = basis === 'gross' && terms?.vat === 'net';
  const rate = terms?.vatRate;
  const missingRate = (net || gross) && !validVatRate(rate);
  const tax = validVatRate(rate) ? 1 + rate / 100 : 1;
  const factor = net ? tax : gross ? 1 / tax : 1;
  const amount = qty * price * factor;
  const gap = Math.abs(toCents(amount) - toCents(total));
  const tolerance = Math.max(1, Math.ceil(qty * 0.5 * factor));
  const matches = qty > 0 && price > 0 && total > 0 && Number.isSafeInteger(toCents(amount)) &&
    !missingRate && gap <= tolerance && (gap <= 1 || gap <= toCents(total) * 0.01);
  return { matches, ratio:amount / total };
}

export function corroboratedQuantity(line: CheckedFields & Pick<ExpenseLine, 'meta'>) {
  if (line.meta?.quantityCheck === quantitySignature(line)) return true;
  const printed = line.meta?.recognized;
  if (printed?.unitPrice && printed.docQuantity && printed.docQuantity === line.docQuantity &&
      unitName(printed.docUnit) === unitName(line.docUnit) && !line.meta?.reviewPrice &&
      (printedPriceCheck(printed.docQuantity, printed.unitPrice, printed.lineTotal, printed.priceTerms, printed.unitPriceBasis).matches ||
        // Старые УПД сохраняли ставку и обе цены без пометки о базе цены за единицу.
        (!printed.unitPriceBasis && printed.priceTerms?.vat === 'gross' && validVatRate(printed.priceTerms.vatRate) &&
          printedPriceCheck(printed.docQuantity,printed.unitPrice,printed.lineTotal,printed.priceTerms,'net').matches))) {
    if (toCents(printed.lineTotal) === toCents(line.lineTotal)) return true;
    // При загрузке суммы без налога могли быть точно приведены к итогу с НДС.
    const rate = printed.priceTerms?.vatRate;
    if (printed.priceTerms?.vat === 'net' && line.meta?.vat === 'gross' &&
        validVatRate(rate) && rate === line.meta.vatRate &&
        toCents(printed.lineTotal) + vatCents(toCents(printed.lineTotal),rate) === toCents(line.lineTotal)) return true;
  }
  return false;
}

export function legacyUnitWarning(line: CheckedFields & Pick<ExpenseLine, 'meta'>, source?: SourceType) {
  if (source !== 'image' && source !== 'pdf' && source !== 'excel') return;
  const message = unitCodeWarning(line.docQuantity, line.docUnit);
  if (message && !corroboratedQuantity(line)) return message;
}
