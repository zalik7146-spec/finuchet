import { expect, test } from 'vitest';
import { firstPageHash } from './invoicePages';

const page = (index: number, hash: string) => ({meta: {sourcePage: {index, hash}}});

test('объединённый счёт показывает оба оригинала только при согласованных ссылках', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  const items = [page(2, b), page(1, a), page(1, a)];
  expect(firstPageHash(b, items)).toBe(a);
  expect(firstPageHash(a, items)).toBeUndefined();
  expect(firstPageHash(b, [page(1, a)])).toBeUndefined();
  expect(firstPageHash(b, [page(1, b), page(2, b)])).toBeUndefined();
  expect(firstPageHash(b, [page(1, '../other'), page(2, b)])).toBeUndefined();
  expect(firstPageHash(b, [...items, page(1, 'f'.repeat(64))])).toBeUndefined();
});
