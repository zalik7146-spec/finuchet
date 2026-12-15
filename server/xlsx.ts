import ExcelJS from 'exceljs';
import { boundedWorkbook } from './workbookArchive';

const MAX_COLS = 100;
const pad = (n: number) => String(n).padStart(2, '0');
const formatDate = (d: Date) => `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;

/** Значение ячейки как текст: результат формулы, дата ДД.ММ.ГГГГ, текст из форматированных фрагментов. */
function cellText(cell: ExcelJS.Cell): string {
  const numberText = (n: number) => /%/.test((cell.numFmt ?? '').replace(/"[^"]*"|\\./g, ''))
    ? String(Number((n * 100).toFixed(8))) + '%' : String(n);
  const v = cell.value;
  if (typeof v === 'number') return numberText(v);
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return formatDate(v);
  if (typeof v === 'object') {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) {
      const r = v.result;
      if (r instanceof Date) return formatDate(r);
      if (r === undefined || r === null || typeof r === 'object') throw new Error('xlsx_formula');
      return typeof r === 'number' ? numberText(r) : String(r);
    }
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) throw new Error('xlsx_formula');
    return '';
  }
  return String(v).replace(/[\t\r\n]+/g, ' ');
}

/**
 * Excel-счёт → текст для модели: каждый лист с заголовком, строки через перевод строки, ячейки через табуляцию.
 * Gemini не принимает .xlsx напрямую, поэтому таблицу отдаём как текст.
 */
export async function xlsxToText(
  buf: Buffer,
  limits: { maxRows: number; maxChars: number; maxUnpackedBytes?: number } = { maxRows: 2000, maxChars: 200_000 },
): Promise<string> {
  // .xlsx — это zip-архив (PK..). Контейнер CFB — файл под паролем, с меткой конфиденциальности или старый .xls.
  if (buf.subarray(0, 4).toString('hex') === 'd0cf11e0') throw new Error('protected_or_xls');
  if (buf.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('not_xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await boundedWorkbook(buf, limits.maxUnpackedBytes)) as unknown as ArrayBuffer);
  const out: string[] = [];
  let rows = 0;
  let chars = 0;

  for (const ws of wb.worksheets) {
    const lines: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber > MAX_COLS) {
          if (cell.value != null && !cell.isMerged) throw new Error('xlsx_limit');
          return;
        }
        // У объединённых ячеек значение хранится только в главной — остальные пропускаем
        cells.push(cell.isMerged && cell.master !== cell ? '' : cellText(cell).replace(/[\t\r\n]+/g, ' ').trim());
      });
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (!cells.some(Boolean)) return;
      const line = cells.join('\t');
      lines.push(line);
      rows += 1;
      chars += line.length + 1;
      if (rows > limits.maxRows || chars > limits.maxChars) throw new Error('xlsx_limit');
    });
    if (lines.length) out.push(`# Лист: ${ws.name}`, ...lines);
  }

  if (!rows) throw new Error('empty');
  const text = out.join('\n');
  if (text.length > limits.maxChars) throw new Error('xlsx_limit');
  return text;
}
