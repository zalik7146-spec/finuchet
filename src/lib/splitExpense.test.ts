import { expect, test } from 'vitest';
import { emptyDraft, emptyLine } from './extract';
import { splitExpense } from './splitExpense';

const makeDraft = (amount = '230,01') => ({
  ...emptyDraft('main'),
  key: 'draft',
  importKey: 'file-0',
  amount,
  isPurchase: true,
  lines: [
    { ...emptyLine(), key: 'rice', rawName: 'Рис', lineTotal: '200,00' },
    { ...emptyLine(), key: 'salt', rawName: 'Соль', lineTotal: '30,01' },
  ],
});

test('распределение переносит выбранную строку и сохраняет итог до копейки', () => {
  const draft = makeDraft();
  const plan = { categoryId: 'other', lineKeys: ['salt'] };
  const parts = splitExpense(draft, plan);
  expect(parts?.map((part) => [part.amount, part.categoryId, part.importKey, part.lines.map((line) => line.rawName)])).toEqual([
    ['200,00', 'main', 'file-0', ['Рис']],
    ['30,01', 'other', 'file-0-line-split', ['Соль']],
  ]);
  expect(draft.amount).toBe('230,01');
  expect(draft.lines).toHaveLength(2);
  expect(splitExpense(draft, plan)?.[1].importKey).toBe(parts?.[1].importKey);
});

test('распределение требует сверенной суммы и положительного итога обеих частей', () => {
  expect(splitExpense(makeDraft('231'), { categoryId: 'other', lineKeys: ['salt'] })).toBeNull();
  expect(splitExpense(makeDraft(), { categoryId: 'other', lineKeys: [] })).toBeNull();
  expect(splitExpense(makeDraft(), { categoryId: 'other', lineKeys: ['rice', 'salt'] })).toBeNull();
  expect(splitExpense(makeDraft(), { categoryId: 'main', lineKeys: ['salt'] })).toBeNull();
});
