import type { ExpenseLine } from '../types';
import { MAX_FILE_BYTES, validateFile } from './extract';
import { fileDigest, previewFile } from './fileContent';

export type InvoicePage = { file:File; turns:number };

export function pageSelection(files:File[]) {
  if (files.length > 10) return 'Выберите до 10 страниц одной накладной.';
  if (!files.length) return 'Выберите страницы документа.';
  for (const file of files) {
    const issue = validateFile(file);
    if (issue) return issue;
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') return 'Вместе можно загрузить только фото одной накладной в JPG или PNG. PDF и Excel добавляйте по одному.';
  }
  if (files.reduce((n,f)=>n+f.size,0) > MAX_FILE_BYTES) return 'Все страницы вместе должны занимать до 15 МБ.';
}

const tooLarge = 'Эти страницы слишком большие. Сохраните накладную как PDF до 15 МБ.';

function pngPixels(bytes:Uint8Array) {
  if (bytes.length < 33) throw new Error('Файл PNG повреждён.');
  const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const width = v.getUint32(16);
  const height = v.getUint32(20);
  if (!width || !height || width > 14000 || height > 14000 || width * height > 12_000_000) throw new Error(tooLarge);
  for (let at=8; at+12<=bytes.length; at+=12+v.getUint32(at)) {
    if (v.getUint32(at+4) === 0x6163544c) throw new Error('Вместо анимации загрузите фото страницы.');
    if (at+12+v.getUint32(at) > bytes.length) throw new Error('Файл PNG повреждён.');
  }
  return width * height;
}

/** Изображения остаются в исходном разрешении. Без временных меток, чтобы повтор дал тот же хеш. */
export async function joinInvoicePages(pages: InvoicePage[]):Promise<File> {
  const error = pageSelection(pages.map(p=>p.file));
  if (error) throw new Error(error);
  if (pages.length === 1 && pages[0].turns === 0) return pages[0].file;
  const { PDFDocument, degrees } = await import('pdf-lib');
  const document = await PDFDocument.create({ updateMetadata:false });
  const hashes = new Map<string,number>();
  let pixels = 0;
  for (const [i,{file,turns}] of pages.entries()) {
    const checked = await previewFile(file,file.name);
    if (checked.type !== file.type) throw new Error('Формат страницы '+(i+1)+' не совпадает с типом файла.');
    const hash = await fileDigest(checked);
    if (hashes.has(hash)) throw new Error('Страницы '+hashes.get(hash)+' и '+(i+1)+' совпадают. Уберите повтор.');
    hashes.set(hash,i+1);
    const bytes = new Uint8Array(await checked.arrayBuffer());
    if (checked.type === 'image/png') {
      pixels += pngPixels(bytes);
      if (pixels > 24_000_000) throw new Error(tooLarge);
    }
    const picture = await (checked.type === 'image/jpeg' ? document.embedJpg(bytes) : document.embedPng(bytes))
      .catch(()=>{ throw new Error('Не удалось прочитать страницу '+(i+1)+'. Загрузите другое фото.'); });
    if (!picture.width || !picture.height || picture.width * picture.height > 60_000_000) throw new Error(tooLarge);
    const size = picture.scale(842 / Math.max(picture.width,picture.height));
    const page = document.addPage([size.width,size.height]);
    page.drawImage(picture,size);
    page.setRotation(degrees((turns%4)*90));
  }
  const pdf = await document.save({useObjectStreams:false});
  if (pdf.length > MAX_FILE_BYTES) throw new Error(tooLarge);
  const name = (pages[0].file.name.replace(/\.[^.]+$/,'').slice(0,130) || 'Документ')+' - '+pages.length+' стр.pdf';
  return new File([new Uint8Array(pdf)],name,{type:'application/pdf'});
}

/** Ссылки на части объединённой накладной. Страница 2 должна быть оригиналом текущей записи. */
export function firstPageHash(key: string | undefined, lines: Pick<ExpenseLine, 'meta'>[]) {
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) return;
  const first = new Set<string>();
  let primary = false;
  for (const {meta} of lines) {
    const page = meta?.sourcePage;
    if (!page || typeof page.hash !== 'string' || !/^[a-f0-9]{64}$/i.test(page.hash)) return;
    if (page.index === 1 && page.hash !== key) first.add(page.hash);
    else if (page.index === 2 && page.hash === key) primary = true;
    else return;
  }
  if (primary && first.size === 1) return [...first][0];
}
