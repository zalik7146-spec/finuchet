import { inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import JSZip from 'jszip';

const inflate = promisify(inflateRaw);
const MAX_ENTRIES = 512;
const MAX_UNPACKED = 32 * 1024 * 1024;
const MAX_PART = 12 * 1024 * 1024;
const drawingPart = /^xl\/(drawings\/(_rels\/)?[^/]+\.xml(\.rels)?|media\/.+)$/i;
const worksheetPart = /^xl\/worksheets\/[^/]+\.xml$/i;

function directoryEnd(input: Buffer) {
  for (let offset = input.length - 22; offset >= Math.max(0, input.length - 22 - 65535); offset--) {
    if (input.readUInt32LE(offset) === 0x06054b50 && offset + 22 + input.readUInt16LE(offset + 20) === input.length) return offset;
  }
  throw new Error('not_xlsx');
}

/** После чтения каталога распаковывает только нужные части в пределах общего бюджета. */
export async function boundedWorkbook(input: Buffer, maxBytes = MAX_UNPACKED): Promise<Buffer> {
  const end = directoryEnd(input);
  const count = input.readUInt16LE(end + 10);
  const start = input.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) throw new Error('xlsx_limit');
  if (input.readUInt32LE(end + 4) || input.readUInt16LE(end + 8) !== count || start + input.readUInt32LE(end + 12) !== end) {
    throw new Error('not_xlsx');
  }
  const output = new JSZip();
  const names = new Set<string>();
  let total = 0;
  let next = start;
  for (let i = 0; i < count; i++) {
    const offset = next;
    if (offset + 46 > end || input.readUInt32LE(offset) !== 0x02014b50) throw new Error('not_xlsx');
    const mode = input.readUInt16LE(offset + 10);
    const compressed = input.readUInt32LE(offset + 20);
    const declared = input.readUInt32LE(offset + 24);
    const nameLength = input.readUInt16LE(offset + 28);
    const local = input.readUInt32LE(offset + 42);
    next = offset + 46 + nameLength + input.readUInt16LE(offset + 30) + input.readUInt16LE(offset + 32);
    if (next > end || local + 30 > start || input.readUInt32LE(local) !== 0x04034b50) throw new Error('not_xlsx');
    const name = input.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (!name || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..') || names.has(name)) throw new Error('not_xlsx');
    names.add(name);
    if (drawingPart.test(name) || name.endsWith('/')) continue;
    if (input.readUInt16LE(offset + 8) & 1 || (mode !== 0 && mode !== 8)) throw new Error('not_xlsx');
    if (declared > MAX_PART || total + declared > maxBytes) throw new Error('xlsx_limit');
    const dataStart = local + 30 + input.readUInt16LE(local + 26) + input.readUInt16LE(local + 28);
    if (dataStart + compressed > start || (mode === 0 && compressed !== declared)) throw new Error('not_xlsx');
    let data: Buffer;
    try {
      const source = input.subarray(dataStart, dataStart + compressed);
      data = mode === 0 ? source : await inflate(source, { maxOutputLength: Math.max(1, declared) });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new Error('xlsx_limit');
      throw new Error('not_xlsx');
    }
    if (data.length !== declared) throw new Error('not_xlsx');
    total += data.length;
    if (worksheetPart.test(name)) {
      const xml = data.toString('utf8');
      output.file(name, xml.replace(/<(?:[\w.-]+:)?drawing\b[^>]*(?:\/>|>[\s\S]*?<\/(?:[\w.-]+:)?drawing\s*>)/g, ''));
    } else output.file(name, data);
  }
  if (next !== end || !names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) throw new Error('not_xlsx');
  return output.generateAsync({ type: 'nodebuffer' });
}
