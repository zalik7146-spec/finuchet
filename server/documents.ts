import { finalConfidence, type Confidence } from './confidence';
import { documentReconciliation } from '../src/lib/reconciliation';
import { linesMismatch, type SanitizedLine, numericField, reconcileVatLines, sanitizeLines } from './lines';
import { documentDay, isValidIsoDate } from '../src/lib/format';
import { toCents, validAmount } from '../src/lib/money';
import { shortenVendor } from './vendor';
import { HttpError } from './extractAccess';

function utilitySettlement(fields: Record<string, unknown>, lines: SanitizedLine[], amount: number) {
  const block = fields.utilitySettlement;
  if (!block || typeof block !== 'object' || lines.length !== 1) return;
  const line = lines[0];
  if (!line.notGoods || line.reviewPrice || line.priceTerms?.vat !== 'net') return;
  const values = block as Record<string, unknown>;
  if (typeof values.opening !== 'number' || numericField(Math.abs(values.opening), 2, true) === null) return;
  const paid = numericField(values.paid, 2, true);
  const vat = numericField(values.vat, 2, true);
  const charged = numericField(values.charged, 2);
  const payable = numericField(values.payable, 2);
  if (paid === null || vat === null || charged === null || payable === null) return;
  if (fields.vatTotal != null && fields.vatTotal !== vat) return;
  const settlement = {
    openingCents: toCents(values.opening), paidCents: toCents(paid),
    vatCents: toCents(vat), chargedCents: toCents(charged), payableCents: toCents(payable),
  };
  return documentReconciliation(amount, [line.lineTotal], [{
    rawName: line.rawName, docUnit: line.docUnit, notGoods: true, meta: { ...line.priceTerms, settlement },
  }]).settlement;
}

export function sanitizeItems(raw: unknown, categories: Array<{id: string; name: string}>, productIds: Set<string>, textNote = false, singleImage = false, bundle?:number) {
  const ids = new Set(categories.map((c) => c.id));
  const fallback = categories.find((c) => c.name === 'Прочее')?.id ?? '';
  const items = Array.isArray((raw as { items?: unknown })?.items) ? (raw as { items: unknown[] }).items : [];
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  if (items.length > 50) throw new HttpError(422, 'document_limit', 'Больше 50 документов. Разделите файл на несколько частей.');
  if (bundle && items.length > 1) throw new HttpError(422,'mixed_documents','На фото разные документы. Загрузите каждую накладную отдельно.');
  return items
    .map((it) => {
      const o = (it ?? {}) as Record<string, unknown>;
      const pageCount = numericField(o.pageCount,0);
      const visible = numericField(o.visiblePages,0);
      if (!textNote && (o.pages === 'partial' || (typeof o.firstPosition === 'number' && o.firstPosition > 1 && (o.pages !== 'complete' || !!bundle)) ||
          (bundle && ((pageCount && pageCount !== bundle) || (visible && visible !== bundle))) ||
          (pageCount && ((singleImage && pageCount > 1) || (visible && visible !== pageCount) ||
            (pageCount > 1 && !visible && o.pages !== 'complete'))))) {
        throw new HttpError(422, 'partial_document', 'Видна только часть документа. Загрузите все страницы одной накладной вместе. Итог последней страницы может включать другие строки.');
      }
      if (o.currency && o.currency !== 'RUB') throw new HttpError(422, 'currency', 'В документе другая валюта. Укажите рублёвую сумму вручную.');
      const amount = numericField(o.amount, 2);
      if (amount === null || !validAmount(amount, 1)) throw new HttpError(422, 'amount', 'Проверьте итог к оплате. Нужна положительная сумма в рублях с точностью до копейки.');
      const date = str(o.date, 50);
      const dateValid = isValidIsoDate(date);
      const rawVendor = str(o.vendor, 120);
      const vendor = /^(?:ип\s+)?багирян\s+(?:вадим\s+сократович|григорий\s+александрович)$/iu.test(rawVendor.replace(/\s+/g, ' '))
        ? ''
        : rawVendor;
      const vendorInn = (vendor ? str(o.vendorInn, 32) : '').replace(/\s+/gu, '');
      const raw = str(o.confidence, 10);
      const modelConfidence: Confidence = raw === 'high' || raw === 'medium' ? raw : 'low';
      if (!Array.isArray(o.lines)) throw new HttpError(422, 'missing_lines', 'Не удалось прочитать список позиций. Загрузите документ ещё раз.');
      if (!textNote && typeof o.positionCount === 'number' && o.positionCount > 0 && o.positionCount !== o.lines.length) {
        throw new HttpError(422, 'missing_positions', 'Количество позиций не совпало с указанным в документе. Проверьте, все ли страницы загружены.');
      }
      if (o.lines.length > 200) throw new HttpError(422, 'line_limit', 'В одном документе больше 200 позиций. Для сверки нужен полный список строк.');
      const source = sanitizeLines(o.lines, productIds, {fields:o,amount});
      if (source.length !== o.lines.length) throw new HttpError(422, 'incomplete_lines', 'В документе есть нечитаемые строки или отрицательные суммы. Проверьте исходный файл. Часть строк сохранить нельзя.');
      const settlement = textNote ? undefined : utilitySettlement(o, source, amount);
      const lines = settlement ? [{ ...source[0], settlement }] : reconcileVatLines(source, amount);
      const number = str(o.documentNumber, 60);
      const codeAsNumber = number && lines.some(l => l.sku?.toLowerCase() === number.toLowerCase());
      const hasCategory = ids.has(str(o.categoryId, 80));
      return {
        lines,
        vendor: shortenVendor(vendor),
        ...(/^(?:\d{10}|\d{12})$/.test(vendorInn) && { vendorInn }),
        date: dateValid ? date : textNote ? documentDay() : '',
        amount,
        description: str(o.description, 500),
        documentNumber: codeAsNumber ? '' : number,
        categoryId: hasCategory ? str(o.categoryId, 80) : fallback,
        confidence: finalConfidence(modelConfidence, {
          vendorEmpty: !vendor,
          dateDefaulted: !dateValid,
          linesMismatch: !settlement && linesMismatch(lines, amount),
          invalidCategory: !hasCategory,
          unverifiedLines: !!codeAsNumber || !lines.length || lines.some(l => l.reviewPrice || (!l.notGoods && (!l.docQuantity || !l.docUnit))),
          unclearTax: !settlement && lines.some(l => l.priceTerms?.vat !== 'none' && (l.priceTerms?.vatRate === undefined || !l.priceTerms.vat)),
          unclearNewProduct: lines.some((l) => !l.notGoods && !l.productId && (!l.suggestedUnit || l.baseQuantity === null)),
        }),
      };
    });
}
