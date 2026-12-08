/** Объединяет серию событий в одну загрузку и не запускает параллельные чтения. */
export function reloadQueue(load: (signal: AbortSignal) => Promise<void>, delay = 200) {
  let running: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let requested = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const reload = () => {
    clearTimer();
    requested = true;
    return running ??= Promise.resolve().then(async () => {
      while (requested) {
        requested = false;
        controller = new AbortController();
        await load(controller.signal);
      }
    }).finally(() => {
      controller = null;
      running = null;
      if (requested) return reload();
    });
  };
  return {
    reload,
    schedule() {
      if (running) requested = true;
      else if (timer === null) timer = setTimeout(() => { void reload(); }, delay);
    },
    cancel() {
      clearTimer();
      requested = false;
      controller?.abort();
    },
  };
}
