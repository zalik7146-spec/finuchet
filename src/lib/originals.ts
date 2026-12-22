import { fileDigest, previewFile } from './fileContent';
export { fileDigest } from './fileContent';
import { originalBucket } from './supabase';

async function localFile(key: string, file?: File): Promise<Blob> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('finuchet-originals', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', file ? 'readwrite' : 'readonly');
    const store = tx.objectStore('files');
    const req = file ? store.put(file, key) : store.get(key);
    tx.oncomplete = () => {
      db.close();
      const result = file ?? req.result;
      if (result instanceof Blob) resolve(result);
      else reject(new Error('Оригинал отсутствует'));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}
export async function stageOriginal(key: string, file: File) {
  await localFile(key, file);
}

export async function syncOriginal(key: string, source?: Blob) {
  if (!originalBucket) return;
  const file = source ?? await localFile(key);
  const { error } = await originalBucket.upload(key, file, { upsert: false });
  if (error && String((error as { statusCode?: string }).statusCode) !== '409' && error.message !== 'The resource already exists') throw error;
}
async function getBlob(key: string, retrySync = false) {
  let blob: Blob;
  if (originalBucket) {
    const { error, data } = await originalBucket.download(key);
    if (error) {
      try {
        blob = await localFile(key);
      } catch {
        throw new Error('Оригинал недоступен. Если файл есть, прикрепите его заново.');
      }
      if (retrySync) await syncOriginal(key, blob).catch(() => undefined);
    } else blob = data!;
  } else blob = await localFile(key);
  return blob;
}

export async function readOriginal(key: string, name: string) {
  if (!/^[\da-f]{64}$/i.test(key)) throw new Error('Не удалось проверить ссылку на оригинал.');
  return previewFile(await getBlob(key), name, key);
}

export async function downloadPage(key: string, page: number) {
  const blob = await readOriginal(key, 'Страница ' + page);
  const ext = new Map([['image/jpeg','jpg'], ['image/png','png'], ['image/webp','webp'], ['application/pdf','pdf']]).get(blob.type);
  if (!ext) throw new Error('Формат страницы не поддерживается.');
  saveBlob(blob, blob.name + '.' + ext);
}

export async function downloadOriginal(key: string, name: string) {
  saveBlob(await getBlob(key, true), name);
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function reattachOriginal(key: string, file: File) {
  if (await fileDigest(file) !== key) throw new Error('Этот файл отличается от исходного документа.');
  await stageOriginal(key, file);
  await syncOriginal(key);
}
