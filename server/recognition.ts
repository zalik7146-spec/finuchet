type Failure = 'quota' | 'timeout' | 'credentials' | 'setup' | 'model' | 'request' | 'bad_response' | 'unavailable' | 'upstream';

const failureMessages: Record<Failure, { status: number; code: string; message: string }> = {
  quota: { status: 429, code: 'quota', message: 'Достигнут лимит запросов к ИИ. Попробуйте позже или добавьте расход вручную.' },
  timeout: { status: 504, code: 'timeout', message: 'ИИ не ответил вовремя. Попробуйте ещё раз или загрузите документ меньшего размера.' },
  credentials: { status: 503, code: 'ai_credentials', message: 'Провайдер ИИ отклонил доступ. Администратору нужно проверить ключ Gemini и права проекта.' },
  setup: { status: 503, code: 'ai_setup', message: 'Провайдер ИИ отклонил настройки проекта. Администратору нужно проверить доступность Gemini и биллинг.' },
  model: { status: 503, code: 'ai_model', message: 'Настроенные модели Gemini недоступны. Администратору нужно проверить список моделей.' },
  request: { status: 502, code: 'ai_request', message: 'Gemini отклонил формат запроса. Попробуйте текстовую заметку или заново сохраните и загрузите документ.' },
  bad_response: { status: 502, code: 'bad_json', message: 'ИИ вернул пустой или неполный ответ. Попробуйте другой скан или документ меньшего размера.' },
  unavailable: { status: 503, code: 'ai_unavailable', message: 'Gemini временно недоступен. Попробуйте через несколько минут или добавьте расход вручную.' },
  upstream: { status: 502, code: 'ai_error', message: 'Сервис распознавания вернул ошибку. Попробуйте ещё раз позже.' },
};

export class RecognitionError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

function classifyError(cause: unknown, timedOut: boolean): Failure {
  if (timedOut) return 'timeout';
  const { status, message } = (cause ?? {}) as { status?: number; message?: string };
  if ((status === 400 || status === 403) && /FAILED_PRECONDITION|billing|payment needed|outstanding balance/i.test(message ?? '')) return 'setup';
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key (?:not valid|was reported as leaked)/i.test(message ?? '')) return 'credentials';
  if (status === 404) return 'model';
  if (status === 429) return 'quota';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 400 || status === 413 || status === 415) return 'request';
  if (status === 503) return 'unavailable';
  return 'upstream';
}

function parseResponse(text?: string): { items: unknown[] } | undefined {
  if (!text?.trim()) return;
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data?.items)) return data;
  } catch {
    // Обрезанный или некорректный ответ можно повторить на запасной модели.
  }
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function recognizeWithFallback(
  models: string[],
  generate: (model: string, signal: AbortSignal) => Promise<{ text?: string }>,
  log: (model: string, result: Failure | 'ok', ms: number, providerStatus?: number) => void,
  caller?: AbortSignal,
  options?: { retryDelaysMs?: number[]; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> },
) {
  const deadline = Date.now() + 82_000;
  const failures = new Set<Failure>();
  const retryDelaysMs = options?.retryDelaysMs ?? [1800, 3500];
  const sleep = options?.sleep ?? defaultSleep;

  const tryAttempt = async (model: string, maxTimeoutMs: number): Promise<
    | { ok: true; data: { items: unknown[] } }
    | { ok: false; failure: Failure; providerStatus?: number; stopAll: boolean }
  > => {
    caller?.throwIfAborted();
    const remaining = deadline - Date.now();
    if (remaining < 8_000) return { ok: false, failure: 'timeout', stopAll: true };
    const abort = new AbortController();
    const started = Date.now();
    const timer = setTimeout(() => abort.abort(), Math.min(maxTimeoutMs, remaining));
    let failure: Failure;
    let providerStatus: number | undefined;
    try {
      const signal = caller ? AbortSignal.any([caller, abort.signal]) : abort.signal;
      const response = await generate(model, signal);
      const parsed = parseResponse(response.text);
      if (parsed) {
        log(model, 'ok', Date.now() - started);
        return { ok: true, data: parsed };
      }
      failure = 'bad_response';
    } catch (error) {
      caller?.throwIfAborted();
      failure = classifyError(error, abort.signal.aborted);
      const rawStatus = (error as { status?: unknown } | null)?.status;
      if (typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599) providerStatus = rawStatus;
    } finally {
      clearTimeout(timer);
    }
    log(model, failure, Date.now() - started, providerStatus);
    failures.add(failure);
    // A model-specific 403 can still be recovered by a backup model.
    const stopAll = failure === 'setup' || (failure === 'credentials' && providerStatus !== 403);
    return { ok: false, failure, providerStatus, stopAll };
  };

  let transientModels: string[] = [];
  let abortedEarly = false;

  for (const [index, model] of models.entries()) {
    const res = await tryAttempt(model, index === 0 ? 40_000 : 25_000);
    if (res.ok) return res.data;
    if (res.stopAll) {
      abortedEarly = true;
      break;
    }
    if (res.failure === 'unavailable' || res.failure === 'upstream') {
      transientModels.push(model);
    }
  }

  if (!abortedEarly && transientModels.length > 0) {
    for (const delay of retryDelaysMs) {
      caller?.throwIfAborted();
      const remaining = deadline - Date.now();
      if (remaining < delay + 10_000 || transientModels.length === 0) break;
      await sleep(delay, caller);
      const nextTransientModels: string[] = [];
      for (const model of transientModels.slice(0, 2)) {
        const res = await tryAttempt(model, 25_000);
        if (res.ok) return res.data;
        if (res.stopAll) {
          abortedEarly = true;
          break;
        }
        if (res.failure === 'unavailable' || res.failure === 'upstream') {
          nextTransientModels.push(model);
        }
      }
      if (abortedEarly) break;
      transientModels = nextTransientModels;
    }
  }

  const priority: Failure[] = ['setup', 'bad_response', 'timeout', 'quota', 'request', 'unavailable', 'credentials', 'upstream', 'model'];
  const result = failureMessages[priority.find((failure) => failures.has(failure)) ?? 'upstream'];
  throw new RecognitionError(result.status, result.code, result.message);
}
