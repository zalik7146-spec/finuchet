import { expect, test } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { joinInvoicePages, pageSelection } from './invoicePages';
import { fileDigest } from './fileContent';

const photo = (fileName:string,png:string)=>new File([Uint8Array.from(atob(png),s=>s.charCodeAt(0))],fileName,{type:'image/png'});
const a = photo('a.png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRkEAAAAASUVORK5CYII=');
const b = photo('b.png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');

test('одни и те же фотографии сохраняют порядок, повороты и идентификатор для проверки дублей',async()=>{
  const pages = [{file:a,turns:1},{file:b,turns:0}];
  const pdf = await joinInvoicePages(pages);
  expect(pdf.type).toBe('application/pdf');
  const saved = await PDFDocument.load(await pdf.arrayBuffer());
  expect(saved.getPages().map(p=>p.getRotation().angle)).toEqual([90,0]);
  expect(await fileDigest(await joinInvoicePages(pages))).toBe(await fileDigest(pdf));
  expect(await fileDigest(await joinInvoicePages(pages.slice().reverse()))).not.toBe(await fileDigest(pdf));
});

test('двойная фотография, повреждённый файл, пустой список и смешанные файлы отклоняются',async()=>{
  await expect(joinInvoicePages([{file:a,turns:0},{file:a,turns:1}])).rejects.toThrow(/совпадают/);
  await expect(joinInvoicePages([{file:a,turns:0},{file:new File(['invalid'],'file.png',{type:'image/png'}),turns:0}])).rejects.toThrow();
  expect(pageSelection([a,new File(['%PDF-1.7'],'b.pdf',{type:'application/pdf'})])).toMatch(/одному/);
  expect(pageSelection([])).toMatch(/Выберите/);
  expect(pageSelection(new Array(11).fill(a))).toMatch(/10/);
  expect(pageSelection([a,new File([new Uint8Array(15*1024*1024)],'big.png',{type:'image/png'})])).toMatch(/15/);
});
