import type { ExpenseLine, SourceType } from '../types';
import { unitName } from './packaging';

// В УПД код ОКЕИ напечатан рядом с количеством. Совпадение возможно и у настоящей поставки.
const unitCodes = new Map([['кг',166], ['г',163], ['т',168], ['шт',796], ['л',112]]);

export function unitCodeWarning(quantity: number | null, unit: string) {
  const name = unitName(unit);
  if (!quantity || unitCodes.get(name) !== quantity) return;
  return 'Число ' + quantity + ' совпадает с кодом «' + name + '». Сверьте количество в графе 3';
}

type CheckedFields = Pick<ExpenseLine, 'docUnit' | 'docQuantity' | 'lineTotal'>;
export const quantitySignature = (line: CheckedFields) => JSON.stringify([unitName(line.docUnit), line.docQuantity, Math.round(line.lineTotal * 100)]);

export function legacyUnitWarning(line: CheckedFields & Pick<ExpenseLine, 'meta'>, source?: SourceType) {
  if (source !== 'image' && source !== 'pdf' && source !== 'excel') return;
  const message = unitCodeWarning(line.docQuantity, line.docUnit);
  if (!message || line.meta?.quantityCheck === quantitySignature(line)) return;
  const printed = line.meta?.recognized;
  if (printed?.unitPrice && printed.docQuantity === line.docQuantity && unitName(printed.docUnit) === unitName(line.docUnit) &&
      Math.round(printed.lineTotal * 100) === Math.round(line.lineTotal * 100) && !line.meta?.reviewPrice) return;
  return message;
}
