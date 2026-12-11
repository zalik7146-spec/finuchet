import { formatRub } from '../lib/format';
import { reconciliationLabel, type documentReconciliation } from '../lib/reconciliation';

export function DocumentReconciliation({
  result,
  onDistribute,
}: {
  result: ReturnType<typeof documentReconciliation>;
  onDistribute?: () => void;
}) {
  const mismatch = result.status === 'short' || result.status === 'over';
  const difference = result.differenceCents / 100;
  const signed = difference > 0 ? '+' + formatRub(difference) : formatRub(difference);
  return (
    <div className="my-2 rounded-md border border-line px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={mismatch ? 'font-semibold text-warn' : 'font-semibold'}>{reconciliationLabel[result.status]}</p>
        {result.status === 'short' && result.lineCents > 0 && onDistribute && (
          <button type="button" className="link !text-xs" onClick={onDistribute}>
            Распределить разницу по строкам
          </button>
        )}
      </div>
      <p className="num">
        Документ {formatRub(result.amountCents / 100)} · строки {formatRub(result.lineCents / 100)} · разница {signed}
      </p>
      {mismatch && <p className="text-xs text-slate-600">Сумма остаётся в реестре. Для сравнения цен по строкам суммы должны сходиться.</p>}
    </div>
  );
}
