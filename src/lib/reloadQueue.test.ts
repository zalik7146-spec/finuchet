import { expect, test, vi } from 'vitest';
import { reloadQueue } from './reloadQueue';

test('серия событий запускает одно чтение, изменения во время чтения добавляют один повтор', async () => {
  vi.useFakeTimers();
  try {
    let finish!: () => void;
    const load = vi.fn<(signal: AbortSignal) => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }))
      .mockResolvedValue(undefined);
    const queue = reloadQueue(load, 20);
    for (let event = 0; event < 20; event++) queue.schedule();
    await vi.advanceTimersByTimeAsync(20);
    expect(load).toHaveBeenCalledTimes(1);
    for (let event = 0; event < 20; event++) queue.schedule();
    finish();
    await vi.runAllTimersAsync();
    expect(load).toHaveBeenCalledTimes(2);
    queue.schedule();
    queue.cancel();
    await vi.runAllTimersAsync();
    expect(load).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
