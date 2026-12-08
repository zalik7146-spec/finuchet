import { useEffect, useState } from 'react';
import type { DataStore, PlannedPurchase } from '../types';
import { describeError } from '../lib/supabase';
import { BuyList } from './BuyList';

export interface PlannerActions {
  run: (action: () => Promise<void>, okText?: string) => Promise<boolean>;
}

export function Planner({ store, run }: PlannerActions & { store: DataStore }) {
  const [purchases, setPurchases] = useState<PlannedPurchase[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const onError = (error: unknown) => {
      const code = (error as { code?: string } | null)?.code;
      setError(code === 'PGRST205' || code === '42P01'
        ? 'Для планирования нужно применить миграцию Supabase из README.'
        : describeError(error));
    };
    return store.subscribePlannedPurchases((items) => {
      setPurchases(items);
      setError('');
    }, onError);
  }, [store, attempt]);

  return (
    <section className="w-full max-w-4xl space-y-4" aria-label="План покупок">
      {error && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-sm text-bad" role="alert">{error}</p>
          <button className="btn" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>Повторить</button>
        </div>
      )}
      {purchases === null && !error && <div className="skeleton h-24" role="status" aria-label="Загрузка списка" />}
      {purchases && <BuyList items={purchases} store={store} run={run} />}
    </section>
  );
}
