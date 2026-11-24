import { expect, test, vi } from 'vitest';
import { recognizeWithFallback } from './recognition';

const models = ['primary', 'backup'];
const payload = { items: [{ amount: 125 }] };

test.each([undefined, '', '{"items":[', '{"items":null}'])('использует запасную модель после неполного ответа %s', async (text) => {
  const generate = vi.fn()
    .mockResolvedValueOnce({ text })
    .mockResolvedValueOnce({ text: JSON.stringify(payload) });
  const log = vi.fn();

  await expect(recognizeWithFallback(models, generate, log)).resolves.toEqual(payload);
  expect(generate.mock.calls.map(([model]) => model)).toEqual(models);
  expect(log.mock.calls.map(([, result]) => result)).toEqual(['bad_response', 'ok']);
});

test('отличает отсутствие расходов от некорректного ответа', async () => {
  const generate = vi.fn().mockResolvedValue({ text: '{"items":[]}' });
  await expect(recognizeWithFallback(models, generate, vi.fn())).resolves.toEqual({ items: [] });
  expect(generate).toHaveBeenCalledTimes(1);
});

test('квота основной модели не маскируется недоступностью запасной', async () => {
  const generate = vi.fn()
    .mockRejectedValueOnce({ status: 429 })
    .mockRejectedValueOnce({ status: 404 });
  await expect(recognizeWithFallback(models, generate, vi.fn())).rejects.toMatchObject({ status: 429, code: 'quota' });
});

test('проверяет запасную модель при отказе в доступе к основной и записывает только статус', async () => {
  const generate = vi.fn()
    .mockRejectedValueOnce({ status: 403, message: 'Model not enabled for the project' })
    .mockResolvedValueOnce({ text: JSON.stringify(payload) });
  const log = vi.fn();
  await expect(recognizeWithFallback(models, generate, log)).resolves.toEqual(payload);
  expect(log).toHaveBeenNthCalledWith(1, 'primary', 'credentials', expect.any(Number), 403);
});

test.each([
  [400, 'API_KEY_INVALID', 'ai_credentials'],
  [403, 'Payment needed', 'ai_setup'],
])('ошибка доступа %s %s останавливает повтор с тем же проектом', async (status, message, code) => {
  const generate = vi.fn().mockRejectedValue({ status, message });
  await expect(recognizeWithFallback(models, generate, vi.fn())).rejects.toMatchObject({ status: 503, code });
  expect(generate).toHaveBeenCalledTimes(1);
});
