import { expect, test } from 'vitest';
import { fileDigest, previewFile } from './fileContent';
import { XLSX_MIME } from './extract';

test('просмотр проверяет содержимое и контрольную сумму исходного файла',async()=>{
  const original = new File(['%PDF-1.7\n'],'doc.bin',{type:'text/html'});
  const hash = await fileDigest(original);
  const pdf = await previewFile(original,'scan.jpg',hash);
  expect(pdf.type).toBe('application/pdf');
  expect(await fileDigest(pdf)).toBe(hash);
  await expect(previewFile(new Blob(['%PDF-1.4']),'file.pdf',hash)).rejects.toThrow(/Контрольная сумма/);
  await expect(previewFile(new Blob(['<html>']),'file.png')).rejects.toThrow(/Формат/);
  expect((await previewFile(new Blob(['PK\x03\x04']),'doc.xlsx')).type).toBe(XLSX_MIME);
  await expect(previewFile(new Blob(['PK\x03\x04']),'doc.txt')).rejects.toThrow(/Формат/);
});

test('при просмотре доступны только известные типы изображений',async()=>{
  for (const [type,prefix] of [['image/png',[137,80,78,71,13,10,26,10]],['image/jpeg',[255,216,255]],['image/webp',[82,73,70,70,1,0,0,0,87,69,66,80]]] as const) {
    const image = await previewFile(new Blob([new Uint8Array(prefix)]),'photo');
    expect(image.type).toBe(type);
  }
});
