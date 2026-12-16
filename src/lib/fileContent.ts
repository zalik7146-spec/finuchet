import { MAX_FILE_BYTES, XLSX_MIME } from './extract';

export async function fileDigest(file: File) {
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Не открываем в новом окне файл с типом из произвольного имени или из метаданных хранилища.
export async function previewFile(blob: Blob, name: string, hash?: string) {
  if (!blob.size || blob.size > MAX_FILE_BYTES) throw new Error('Проверьте размер файла. Для просмотра нужен оригинал до 15 МБ.');
  const header = String.fromCharCode(...new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  const type = header.startsWith('%PDF-') ? 'application/pdf'
    : header.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : header.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : header.startsWith('RIFF') && header.slice(8) === 'WEBP' ? 'image/webp'
    : header.startsWith('PK\x03\x04') && (/\.xlsx$/i.test(name) || blob.type === XLSX_MIME) ? XLSX_MIME
    : '';
  if (!type) throw new Error('Формат файла не поддерживает просмотр. Скачайте оригинал из карточки документа.');
  const file = new File([blob], name || 'Документ', {type});
  if (hash && await fileDigest(file) !== hash.toLowerCase()) {
    throw new Error('Контрольная сумма файла отличается от исходной. Сверьте оригинал.');
  }
  return file;
}
