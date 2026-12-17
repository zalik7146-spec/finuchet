import { baseUnitForDocument, metricConversionQuantity, unitName } from '../src/lib/packaging';
import { toCents, validAmount } from '../src/lib/money';
import { numericField } from './lines';
import { HttpError } from './extractAccess';
import { addedFooterRate, printedFooterRate, footerMatches } from './vatEvidence';

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const caption = (s: string) => plain(s).replace(/(?:[, ]+(?:руб(?:лей)?\.?|₽|руб\. коп\.))?[:.]?$/u,'').trim();
const columns = {
  name:/^(?:наименование(?: (?:товара|товаров|товара \(работ, услуг\)|товаров \(работ, услуг\)|продукции|номенклатуры))?|название товара|товар(?: \(услуга\))?|товары \(работы, услуги\)|номенклатура|товары \(работы, услуги\), имущественные права)$/,
  qty:/^(?:количество(?: \(объем\))?|кол[- ]?во)$/,
  unit:/^(?:ед(?:\.? изм(?:ерения)?)?|единица(?: измерения)?|условное обозначение \(национальное\))$/,
  total:/^(?:(?:сумма|стоимость|всего|итого|стоимость товаров \(работ, услуг\)) (?:с (?:ндс|налогом)|включая ндс)|сумма к оплате|к оплате)$/,
  amount:/^сумма$/,
  price:/^цена(?: за (?:единицу|ед))?(?: (?:с|без) ндс)?$/,
  rate:/^(?:(?:ставка ндс|ндс ставка|налоговая ставка|ставка налога)(?:,?\s*%| \(%\))?|ндс(?:,?\s*%| \(%\)))$/,
  tax:/^ндс$/,
  vatMoney:/^(?:сумма ндс|сумма налога|сумма налога, предъявляемая покупателю)$/,
  netMoney:/^(?:сумма|стоимость|стоимость товаров \(работ, услуг\)) без (?:налога|ндс)$/,
  sku:/^(?:артикул|код товара|артикул поставщика)$/,
  pos:/^(?:(?:№|no?)(?: п\/п)?|номер позиции)$/,
} as const;
type Col = keyof typeof columns;
type Field = Record<string, unknown>;
const keys = Object.keys(columns) as Col[];

function heading(row: string[]) {
  const indexes: Partial<Record<Col,number>> = {};
  for (const [i, s] of row.entries()) {
    const field = keys.find(k=>columns[k].test(caption(s)));
    if (!field) continue;
    if (indexes[field] !== undefined) return;
    indexes[field] = i;
  }
  // В УПД «Код» рядом с единицей часто означает ОКЕИ. Принимаем его как
  // артикул только в шаблоне счёта 1С, перед названием товара.
  const code = row.findIndex(s=>caption(s)==='код');
  if (indexes.sku === undefined && code >= 0 && indexes.name !== undefined && code < indexes.name &&
      caption(row[indexes.name])==='товар (услуга)' && indexes.total === undefined &&
      row.filter(s=>caption(s)==='код').length===1) indexes.sku=code;
  if (indexes.total === undefined) indexes.total = indexes.amount ?? indexes.netMoney;
  if (['name','qty','unit','total'].every(k=>indexes[k as Col] !== undefined)) return indexes;
}

function numberCell(raw: string, digits: number, zero=false) {
  const s = plain(raw).replace(/ *(?:руб\.?|₽)$/u,'');
  if (!/^(?:\d+|\d{1,3}(?: \d{3})+)(?:[,.]\d+)?$/u.test(s)) return null;
  return numericField(Number(s.replace(/ /g,'').replace(',','.')), digits, zero);
}

const totalLabel = /^(?:итого|всего|всего к оплате|итого к оплате|к оплате|итого с ндс|всего с ндс)$/;
const noTax = /^(?:без ндс|без налога \(ндс\)|(?:ндс )?не облагается(?: ндс)?|не подлежит обложению ндс)\.?$/;

// В типовом счёте из 1С «Сумма» не указывает базу налога. Считаем её итоговой
// только при совпадении сумм строк, промежуточного итога и строки «К оплате».
const payableLabel = /^(?:всего к оплате|итого к оплате|к оплате)$/;
const inclusiveTax = /^(?:в том числе|в т\.? ?ч\.?|включая)\s+ндс$/;

// Только однозначная одиночная таблица с собственной итоговой суммой. Любая
// неоднозначность структуры оставляет обычную проверку распознанного документа.
export function readInvoiceTable(text: string) {
  const grid = text.split('\n').map(row=>row.split('\t').map(s=>s.trim())).filter(r=>r.some(Boolean));
  if (grid.filter(row=>row[0].startsWith('# Лист:')).length !== 1) return;
  const headers = grid.map((row,i)=>({i,idx:heading(row)})).filter(h=>h.idx);
  if (headers.length !== 1) return;
  const {i,idx} = headers[0];
  const read = (row:string[],k:Col) => row[idx?.[k] ?? -1] ?? '';
  const netColumn = idx?.netMoney !== undefined && idx.total === idx.netMoney;
  const plainAmount = netColumn || (idx?.amount !== undefined && idx.total === idx.amount);
  const priceLabel = caption(read(grid[i],'price'));
  const unitPriceBasis = priceLabel.endsWith('без ндс') ? 'net' : priceLabel.endsWith('с ндс') ? 'gross' : undefined;
  const lines: Field[] = [];
  let total: number | undefined;
  let payable = false;
  let footer: { mark:string; tax:number; label:string } | undefined;
  let subtotalLabel='', beforeTax:number|undefined;
  let cents = 0;
  for (const row of grid.slice(i+1)) {
    const amount = numberCell(read(row,'total'),2,true);
    const name = read(row,'name');
    const qty = read(row,'qty');
    const docUnit = read(row,'unit');
    const position = read(row,'pos');
    const first = caption(row.find(Boolean) ?? '');
    if ((totalLabel.test(first) || first==='итого без ндс') && !docUnit) {
      if (!amount || !lines.length || !validAmount(amount,1)) return;
      if (total !== undefined) {
        if (payable || !payableLabel.test(first)) return;
        if (amount !== total) {
          const rate = plainAmount && unitPriceBasis!=='gross' && footer &&
            /^(?:итого|итого без ндс|всего)$/.test(subtotalLabel) && idx?.rate===undefined && idx?.tax===undefined &&
            addedFooterRate({vatSubtotal:total,vatSummaryLabel:footer.label,vatSummaryAmount:footer.tax,vatSummarySingle:true},
              amount,lines,lines.map(()=>({})));
          if (!rate) throw new HttpError(422,'excel_payable','Итог таблицы и сумма к оплате в Excel расходятся. Сверьте НДС, доставку и скидки.');
          beforeTax=total;
          for (const line of lines) {
            line.vatBasis='net';
            line.unitPriceBasis='net';
            line.vatMark=rate+'%';
          }
        }
      }
      payable = payableLabel.test(first);
      subtotalLabel=first;
      total = amount;
      continue;
    }
    if (total !== undefined) {
      const rate = printedFooterRate(first);
      const taxLine = inclusiveTax.test(first) || rate !== undefined;
      const exempt = noTax.test(first);
      if (first === 'всего ндс' && footer && amount !== null && amount === footer.tax) continue;
      if (taxLine || exempt) {
        if (footer || (exempt ? amount !== null && amount !== 0 : amount === null || amount > total)) return;
        footer = {mark:exempt ? 'Без НДС' : rate !== undefined ? rate+'%' : '',tax:amount ?? 0,label:first};
        continue;
      }
      if (/^(?:руководитель|главный бухгалтер|бухгалтер|директор|индивидуальный предприниматель|ответственный|отпустил)(?: |$)/u.test(first)
          && row.every(cell=>!/[\d]/u.test(cell))) continue;
      if (amount !== null || qty || docUnit || /^\d+[.)]?$/.test(position) || row.some(cell=>/^\d+[.,]?\d*$/.test(cell))) return;
      continue;
    }
    const docQuantity = numberCell(qty,3);
    const sku = read(row,'sku');
    if (!name || name.length > 300 || !docQuantity || !docUnit || docUnit.length > 20 || sku.length > 80 ||
        amount === null || !validAmount(amount) || lines.length >= 200 ||
        (position && !new RegExp('^0*'+(lines.length+1)+'[.)]?$').test(position))) return;
    const rate = read(row,'rate');
    const tax = read(row,'tax');
    // В колонке «НДС» нередко стоит сумма налога в рублях. Без знака процента
    // принимаем число только из явно подписанной колонки ставки.
    const mark = idx?.rate !== undefined ? rate : /%$/.test(tax) || noTax.test(plain(tax)) ? tax : '';
    const vatMark = /^[0-9]+(?:[.,]\d+)?$/.test(mark) && Number(mark.replace(',','.')) > 0 && Number(mark.replace(',','.')) < 1 ? '' : mark;
    const vatBasis = noTax.test(plain(vatMark)) ? 'none' : 'gross';
    const netAmount = numberCell(read(row,'netMoney'),2,true);
    const vatAmount = numberCell(read(row,'vatMoney'),2,true);
    const unitPrice = numberCell(read(row,'price'),8);
    const suggestedUnit = baseUnitForDocument(docUnit);
    const baseQuantity = !suggestedUnit ? null : suggestedUnit === unitName(docUnit)
      ? docQuantity : metricConversionQuantity(docQuantity,docUnit,suggestedUnit)?.quantity ?? null;
    lines.push({ rawName:name, sku, docQuantity, docUnit, lineTotal:amount, unitPrice, unitPriceBasis,
      vatMark, vatBasis, netAmount, vatAmount, baseQuantity, suggestedUnit, suggestedName:name.length <= 120 ? name : '' });
    cents += toCents(amount);
  }
  if (!total || subtotalLabel==='итого без ндс') return;
  if (beforeTax!==undefined) return {lines,total};
  if (netColumn) return;
  if (plainAmount && (!payable || !footer)) return;
  if (toCents(total) !== cents) throw new HttpError(422, 'excel_total', 'В Excel суммы позиций с НДС не сходятся с итогом. Проверьте строки, скидки и итог к оплате.');
  if (footer?.mark && idx?.rate === undefined && idx?.tax === undefined) {
    const exempt = noTax.test(plain(footer.mark));
    const rate = exempt ? 0 : Number(footer.mark.replace('%','').replace(',','.'));
    // Используем только напечатанный процент, проверенный по итогам. Не делим сумму налога на сумму счёта.
    if (footerMatches(lines,total,rate,footer.tax)) {
      for (const line of lines) {
        line.vatMark = footer.mark;
        line.vatBasis = exempt ? 'none' : 'gross';
      }
    }
  }
  return {lines,total};
}

export function reconcileExcel(parsed:unknown, text:string) {
  const items = (parsed as {items?:unknown[]})?.items;
  if (!Array.isArray(items) || items.length !== 1 || !items[0]) return;
  const item = items[0] as Field;
  if (item.currency !== 'RUB' || item.pages === 'partial') return;
  const table = readInvoiceTable(text);
  if (!table) return;
  if (table.total !== item.amount) {
    throw new HttpError(422,'excel_amount','Распознанная сумма отличается от итога таблицы Excel. Сверьте сумму к оплате в исходном файле.');
  }
  const model = Array.isArray(item.lines) ? item.lines as Field[] : [];
  const lines = table.lines.map(l=>{
    const candidates = model.filter(o=>typeof o?.rawName === 'string' && plain(o.rawName) === plain(String(l.rawName)) &&
      (!l.sku || !o.sku || l.sku === o.sku) && o.lineTotal === l.lineTotal);
    const hint = candidates.length === 1 ? candidates[0] : undefined;
    return { ...l, productId:hint?.productId, notGoods:hint?.notGoods === true };
  });
  // Поля из ответа модели не должны подменять подвал проверенной таблицы.
  return { items:[{...item, lines, vatSummarySingle:false, vatSubtotal:undefined}] };
}
