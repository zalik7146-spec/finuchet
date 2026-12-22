import { formatRub } from '../lib/format';
import { reconciliationLabel, type documentReconciliation } from '../lib/reconciliation';

export function DocumentReconciliation({
  result,
}: {
  result: ReturnType<typeof documentReconciliation>;
}) {
  const part = result.settlement;
  if (part) return (
    <details className="my-2 rounded-lg border border-line px-3 py-2 text-sm tabular-nums">
      <summary className="cursor-pointer font-semibold">К оплате {formatRub(part.payableCents / 100)}
        {' '}<span className="ml-2 font-normal text-accent">Как посчитано</span>
      </summary>
      <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
        <dt>Начислено без НДС</dt><dd className="text-right">{formatRub(result.lineCents / 100)}</dd>
        <dt>НДС</dt><dd className="text-right">{formatRub(part.vatCents / 100)}</dd>
        <dt className="font-semibold">Начислено с НДС</dt><dd className="text-right font-semibold">{formatRub(part.chargedCents / 100)}</dd>
        <dt>{part.openingCents < 0 ? 'Переплата на начало' : 'Долг на начало'}</dt>
        <dd className="text-right">{part.openingCents > 0 ? '+' : ''}{formatRub(part.openingCents / 100)}</dd>
        <dt>Уже оплачено</dt><dd className="text-right">{formatRub(-part.paidCents / 100 || 0)}</dd>
        <dt className="border-t border-line pt-1 font-semibold">Осталось к оплате</dt>
        <dd className="border-t border-line pt-1 text-right font-semibold">{formatRub(part.payableCents / 100)}</dd>
      </dl>
    </details>
  );
  const mismatch = result.status === 'short' || result.status === 'over';
  const difference = result.differenceCents / 100;
  const signed = difference > 0 ? '+' + formatRub(difference) : formatRub(difference);
  return (
    <div className="my-2 rounded-md border border-line px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={mismatch ? 'font-semibold text-warn' : 'font-semibold'}>{reconciliationLabel[result.status]}</p>
        {result.status === 'exact' && <span className="font-semibold tabular-nums">{formatRub(result.amountCents / 100)}</span>}
      </div>
      {result.status !== 'exact' && <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
        <span>Документ {formatRub(result.amountCents / 100)}</span>
        <span>Строки {formatRub(result.lineCents / 100)}</span>
        <span className="font-semibold">Разница {signed}</span>
      </p>}
      {mismatch && <p className="text-xs text-slate-600">Сумма остаётся в реестре. Для сравнения цен по строкам суммы должны сходиться.</p>}
    </div>
  );
}
