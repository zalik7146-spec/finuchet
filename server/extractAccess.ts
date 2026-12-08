export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfter?: number,
  ) {
    super(message);
  }
}

interface AccessSettings {
  url?: string;
  key?: string;
  localOnly: boolean;
}

export async function recognitionMember(
  settings: AccessSettings,
  authorization: string | undefined,
  signal: AbortSignal,
  request = fetch,
): Promise<string> {
  const { url, key, localOnly } = settings;
  if (!url || !key) {
    if (localOnly && !url && !key) return 'local';
    throw new HttpError(503, 'cloud_required', 'Распознавание требует настроенного облака. Расход можно добавить вручную.');
  }
  if (!authorization || !/^Bearer [^\s]+$/.test(authorization)) {
    throw new HttpError(401, 'unauthorized', 'Войдите в аккаунт, чтобы распознавать документы.');
  }
  const headers = { apikey: key, Authorization: authorization };
  const authSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
  const origin = url.replace(/\/+$/, '');
  const get = async (target: string | URL) => {
    const response = await request(target, { headers, signal: authSignal });
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(401, 'unauthorized', 'Сессия истекла. Войдите заново.');
    }
    if (!response.ok) throw new HttpError(502, 'auth_unavailable', 'Не удалось проверить вход. Попробуйте ещё раз.');
    return response.json();
  };
  try {
    const user = await get(`${origin}/auth/v1/user`) as { id?: unknown; email?: unknown };
    if (typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email) {
      throw new HttpError(403, 'forbidden', 'У этого аккаунта нет доступа к реестру.');
    }
    const query = new URL(`${origin}/rest/v1/members`);
    query.searchParams.set('select', 'email');
    query.searchParams.set('email', `eq.${user.email.toLowerCase()}`);
    query.searchParams.set('limit', '1');
    const membership = await get(query);
    if (!Array.isArray(membership) || !membership.length) {
      throw new HttpError(403, 'forbidden', 'У этой почты нет доступа к реестру.');
    }
    return user.id;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'auth_unavailable', 'Не удалось проверить вход. Попробуйте ещё раз.');
  }
}

export function recognitionBudget({ perHour = 30, concurrent = 2, now = Date.now } = {}) {
  const buckets = new Map<string, { count: number; endsAt: number }>();
  const hour = 60 * 60_000;
  const maxActors = 1000;
  let running = 0;
  return {
    enter() {
      if (running >= concurrent) throw new HttpError(429, 'busy', 'Распознавание занято. Повторите через несколько секунд.', 5);
      running++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        running--;
      };
    },
    charge(actor: string) {
      const time = now();
      const current = buckets.get(actor);
      if (current && current.endsAt > time) {
        if (current.count >= perHour) {
          throw new HttpError(429, 'rate_limited', 'Лимит распознаваний исчерпан. Попробуйте позже или добавьте расход вручную.',
            Math.ceil((current.endsAt - time) / 1000));
        }
        current.count++;
        return;
      }
      if (buckets.size >= maxActors && !current) {
        for (const [id, bucket] of buckets) if (bucket.endsAt <= time) buckets.delete(id);
        if (buckets.size >= maxActors) throw new HttpError(429, 'busy', 'Сервис распознавания занят. Попробуйте позже.', 60);
      }
      buckets.set(actor, { count: 1, endsAt: time + hour });
    },
  };
}
