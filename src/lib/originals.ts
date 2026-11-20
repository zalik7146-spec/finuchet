import { originalBucket } from './supabase';

export async function fileDigest(file: File) {
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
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
export async function saveOriginal(key: string, file: File) {
  if (!originalBucket) {
    await localFile(key, file);
    return;
  }
  const { error } = await originalBucket.upload(key, file, { upsert: false });
  if (error && String((error as { statusCode?: string }).statusCode) !== '409' && error.message !== 'The resource already exists') throw error;
}
export async function downloadOriginal(key: string, name: string) {
  let blob: Blob;
  if (originalBucket) {
    const { error, data } = await originalBucket.download(key);
    if (error) throw error;
    blob = data!;
  } else blob = await localFile(key);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
