import { parseAmount } from '../src/lib/format';
import { validAmount } from '../src/lib/money';
import { validVatRate } from '../src/lib/priceTerms';
import { addedFooterRate, printedFooterRate, footerMatches } from './vatEvidence';

type Field = Record<string,unknown>;
const clean = (s:string) => s.normalize('NFKC').toLowerCase().replace(/ё/gu,'е').replace(/[ ]+/gu,' ').trim();
const key = (s:string) => ' '+clean(s).replace(/[^\p{L}\d]+/gu,' ').trim()+' ';
const money = (s:string) => parseAmount(s.trim().replace(/(?:руб(?:лей|ля)?\.?|р\.|₽)\.?$/u,'').trim());
const number = String.raw`(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d{1,2})?`;
const footer = new RegExp('^(.{1,100}?)\\s*[:|=\\t—–-]?\\s+('+number+')(?:\\s*(?:руб(?:лей|ля)?\\.?|р\\.|₽))?\\.?$','u');
const totalLabel = /^(?:итого|всего|итого по счету|всего по счету)?(?: к оплате| с ндс)?$|^к оплате$/u;
const marks = /(?:^|[^\p{L}\d])(?:налоговая ставка|ставка ндс|ндс(?: по ставке)?)\s*[:=]?\s*\(?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%(?!\s*(?:[/+]|и )\s*\d)/gu;
const exempt = /(?:^|[^\p{L}])(?:без ндс|не облагается ндс|ндс не облагается|без налога \(ндс\))(?![\p{L}])/u;
const rate = (s:string) => {
  const n = Number(s.replace(',','.'));
  return validVatRate(n) ? n : undefined;
};

function readSummary(text:string, amount:number, rows:Field[]) {
  let total:number|undefined, label:string|undefined, tax:number|undefined, printed:number|undefined;
  let subtotal:number|undefined, subtotalTitle='';
  for (const part of text.split(/\n|;/u)) {
    const match = footer.exec(part.trim());
    if (!match) continue;
    const title = match[1].trim().replace(/[:|=.-]$/u,'').trim();
    const value = money(match[2]);
    if (title && (totalLabel.test(title) || title==='итого без ндс')) {
      if (total !== undefined && total !== value) {
        if (subtotal!==undefined || !label || !/^(?:итого|итого без ндс|всего)$/u.test(subtotalTitle) ||
            !/^(?:(?:всего|итого) )?к оплате$/u.test(title) || value<=total) return;
        subtotal=total;
      }
      subtotalTitle=title;
      total = value;
    } else if (title === 'всего ндс') {
      if (printed !== undefined) return;
      printed = value;
    } else if (printedFooterRate(title) !== undefined) {
      if (label || total === undefined) return;
      label = title;
      tax = value;
    } else if (/ндс/u.test(title) && total !== undefined) return;
  }
  if (!label || total !== amount || (printed !== undefined && tax !== printed)) return;
  const r = printedFooterRate(label);
  if (r === undefined || [...text.matchAll(marks)].some(m=>rate(m[1])!==r) ||
      exempt.test(text.replace(/(?:цена|сумма|стоимость|итого) без ндс/gu,''))) return;
  const facts={vatSummaryLabel:label,vatSummaryAmount:tax,vatSummarySingle:true,vatTotal:printed,vatSubtotal:subtotal};
  if (subtotal!==undefined) {
    if (/(?:цена|сумма|стоимость) с ндс|скидка|доплата/u.test(text)) return;
    const draft=rows.map(l=>({...l,vatMark:undefined}));
    return addedFooterRate(facts,amount,draft,draft.map(()=>({})))===r ? facts : undefined;
  }
  return footerMatches(rows,amount,r,tax) ? facts : undefined;
}

// Текстовая заметка содержит исходные символы. Для одиночной строки проверяем,
// что совпали и название, и сумма, а процент подписан как ставка, а не скидка.
function readLine(source:string, row:Field, header?:string[]) {
  const cells=source.split(/[|\t]/u).map(cell=>cell.trim());
  const table=header && cells.length===header.length && cells.length>1;
  const cellsWithAmount = table ? cells.map((v,i)=>({v,i})).filter(({i})=>/^(?:сумма|стоимость|итого)(?: (?:с ндс|без ндс|с налогом))?$/u.test(header[i])) : [];
  const values=table ? cellsWithAmount.map(c=>c.v) :
    [...source.matchAll(new RegExp('(?:^|[^\\p{L}])(?:сумма|итого|стоимость)(?: (?:с ндс|без ндс|с налогом))?\\s*[:=]?\\s*('+number+')(?![\\d%]|[.,]\\d)','gu'))].map(m=>m[1]);
  const totals=values.filter(v=>money(v)===row.lineTotal);
  if (totals.length !== 1) return;
  const tag=table ? header[cellsWithAmount.find(c=>c.v===totals[0])!.i] : source;
  const gross=/(?:сумма|итого|стоимость) с (?:ндс|налогом)/u.test(tag);
  const net=/(?:сумма|итого|стоимость) без ндс/u.test(tag);
  const vatBasis=gross!==net?(gross?'gross':'net'):undefined;
  let explicit:string|undefined;
  if (table) {
    const columns=header.flatMap((col,i)=>/^(?:ставка ндс|налоговая ставка|ндс)(?:,? ?%| \(%\))?$/u.test(col)?[i]:[]);
    if (columns.length===1) {
      const i=columns[0];
      const m=/^(\d{1,3}(?:[.,]\d{1,2})?)\s*(%)?$/u.exec(cells[i]);
      if (m && (m[2] || header[i]!=='ндс' && !/^0[.,]/.test(m[1]))) explicit=m[1];
    }
  }
  const inline=[...source.matchAll(marks)].map(m=>m[1]);
  const rates = new Set([...inline,...(explicit?[explicit]:[])].map(rate));
  const noTax = !net && exempt.test(source.replace(/(?:цена|сумма|стоимость) без ндс/gu,''));
  if (rates.size>1 || rates.has(undefined) || (noTax && rates.size) || /%\s*(?:[/+]|и )\s*\d/u.test(source)) return {};
  if (noTax) return gross ? {} : {vatBasis:'none',vatMark:'без НДС'};
  const r = [...rates][0];
  return {vatBasis,vatMark:r===undefined?undefined:r+'%'};
}

export function reconcileTextVat(parsed:unknown, original:string) {
  const items = (parsed as {items?:unknown[]})?.items;
  if (!Array.isArray(items) || items.length!==1 || !items[0] || original.length>20000) return;
  const doc=items[0] as Field;
  if (typeof doc.amount!=='number' || !validAmount(doc.amount,1) || !Array.isArray(doc.lines) || !doc.lines.length || doc.lines.length>200) return;
  const rows = doc.lines as Field[];
  if (rows.some(r=>!r || typeof r.rawName!=='string' || !r.rawName.trim() || r.rawName.length>300 ||
      typeof r.lineTotal!=='number' || !validAmount(r.lineTotal))) return;
  const text=clean(original.replace(/\r\n?/gu,'\n'));
  const summary = readSummary(text,doc.amount,rows);
  const pieces=text.split(/\n|;|(?<=%\.) +|(?:^|\s)(?=\d{1,3}[.)]\s)/gu).map(s=>s.trim()).filter(Boolean);
  const heads=pieces.filter(s=>/(?:товар|наименование).*[|\t].*сумма/u.test(s));
  const header=heads.length===1 ? heads[0].split(/[|\t]/u).map(s=>s.trim()) : undefined;
  const names=rows.map(r=>key(String(r.rawName)));
  const fragments=pieces.map(s=>({s,k:key(s)}));
  const lines=rows.map((row,index)=>{
    const name=names[index];
    const hits=name.length>=5?fragments.filter(p=>p.k.includes(name)):[];
    let fragment=hits.length===1 && names.filter(n=>hits[0].k.includes(n)).length===1 ? hits[0].s : undefined;
    // В свободной заметке модель может расширить «Доставка» до «Доставка заказа».
    if (!hits.length && name.length>=8) {
      const stem = name.trim().split(' ')[0];
      const possible = stem.length>=5 && names.filter(n=>n.startsWith(' '+stem+' ')).length===1
        ? fragments.filter(p=>p.k.includes(' '+stem+' ') && p.k.includes(' '+row.lineTotal+' ')) : [];
      if (possible.length===1 && !names.some(n=>possible[0].k.includes(n))) fragment=possible[0].s;
    }
    const evidence = fragment && readLine(fragment,row,header);
    // Неподписанный процент, в том числе скидку, не переносим в поле НДС.
    const result:Field={...row};
    if (evidence) {
      result.vatMark=evidence.vatMark;
      result.vatBasis=evidence.vatBasis;
    } else if (!summary) {
      const local=fragment ?? (rows.length===1?text:'');
      const mark = String(row.vatMark??'').trim();
      const supported = [...local.matchAll(marks)].some(m=>rate(m[1])===Number(mark.replace('%','').trim().replace(',','.')));
      if (!mark || (!supported && !(exempt.test(local) && exempt.test(clean(mark))))) result.vatMark=undefined;
      if (!result.vatMark && result.vatBasis==='none') result.vatBasis=undefined;
    }
    return result;
  });
  return {items:[{...doc,vatSummarySingle:false,vatSubtotal:undefined,...summary,lines}]};
}
