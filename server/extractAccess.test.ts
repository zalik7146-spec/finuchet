import { expect, test, vi } from 'vitest';
import { recognitionBudget, recognitionMember } from './extractAccess';

const signal = new AbortController().signal;
const cloud = { url: 'https://test.example', key: 'public-key', localOnly: false };

test('распознавание закрыто в production без конфигурации и открывается только в явном локальном режиме', async () => {
  const request = vi.fn();
  await expect(recognitionMember({ localOnly: false }, undefined, signal, request)).rejects.toMatchObject({ status: 503, code: 'cloud_required' });
  await expect(recognitionMember({ url: cloud.url, localOnly: true }, undefined, signal, request)).rejects.toMatchObject({ status: 503 });
  await expect(recognitionMember({ localOnly: true }, undefined, signal, request)).resolves.toBe('local');
  expect(request).not.toHaveBeenCalled();
});

test('членство проверяется снова после изменения доступа к реестру', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'one', email: 'member@example.test' }))
    .mockResolvedValueOnce(Response.json([{ email: 'member@example.test' }]))
    .mockResolvedValueOnce(Response.json({ id: 'one', email: 'member@example.test' }))
    .mockResolvedValueOnce(Response.json([]));
  await expect(recognitionMember(cloud, 'Bearer test', signal, request)).resolves.toBe('one');
  await expect(recognitionMember(cloud, 'Bearer test', signal, request)).rejects.toMatchObject({ status: 403 });
});

test('квота измеряется по аккаунту, операции освобождают место, окно завершается', () => {
  let time = 0;
  const limits = recognitionBudget({ perHour: 1, concurrent: 1, now: () => time });
  const release = limits.enter();
  expect(() => limits.enter()).toThrow('Распознавание занято');
  release();
  release();
  const next = limits.enter();
  next();
  limits.charge('first');
  expect(() => limits.charge('first')).toThrow('Лимит распознаваний');
  limits.charge('second');
  time += 60 * 60_000;
  limits.charge('first');
});
