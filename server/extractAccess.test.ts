import { expect, test, vi } from 'vitest';
import { authFailureGuard, recognitionBudget, recognitionMember } from './extractAccess';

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

test('защита от перебора токенов блокирует IP после серии неудачных попыток и сбрасывается при успехе', () => {
  let time = 0;
  const guard = authFailureGuard({ maxFailures: 2, windowMs: 60_000, now: () => time });
  guard.check('1.2.3.4');
  guard.recordFailure('1.2.3.4');
  guard.check('1.2.3.4');
  guard.recordFailure('1.2.3.4');
  expect(() => guard.check('1.2.3.4')).toThrow('Слишком много неудачных попыток');
  guard.check('5.6.7.8');
  time += 60_000;
  guard.check('1.2.3.4');
  guard.recordFailure('1.2.3.4');
  guard.reset('1.2.3.4');
  guard.recordFailure('1.2.3.4');
  guard.check('1.2.3.4');
});
