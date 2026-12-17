import type { BaseUnit } from '../types';
import type { PriceInsight, PricePoint } from '../lib/prices';
import { changeText, formatDate, unitRub } from '../lib/format';



function Point({ p, unit, onOpen }: { p: PricePoint; unit: BaseUnit; onOpen: (expenseId: string) => void }) {
  return (
    <>
      <span className="num">
        {unitRub(p.unitPrice)}/{unit}
      </span>{' '}
      · {p.vendor} · <span className="num">{formatDate(p.date)}</span>
      {p.documentNumber && (
        <>
          {' '}
          · счёт <span className="num">{p.documentNumber}</span>
        </>
      )}{' '}
      {p.sources ? <details className="mt-1">
        <summary className="cursor-pointer font-semibold">Средняя по документам · {p.sources.length}</summary>
        {p.sources.map(source=><div key={source.expenseId}><Point p={source} unit={unit} onOpen={onOpen}/></div>)}
      </details> : <button className="link !text-xs" onClick={() => onOpen(p.expenseId)}>Открыть</button>}
    </>
  );
}

/** «В прошлый раз дешевле» под строкой счёта на экране проверки. */
export function PriceHint({
  insight,
  unit,
  sameSupplier,
  otherSupplier,
  onOpen,
}: {
  insight: PriceInsight;
  unit: BaseUnit;
  sameSupplier?: boolean;
  otherSupplier?: boolean;
  preliminary?: boolean;
  onOpen: (expenseId: string) => void;
}) {
  const { last, best90, deltaPct } = insight;
  if (!last) return <span className="text-xs text-slate-500">{sameSupplier?'Нет прежней цены у этого поставщика':'Первая сопоставимая цена'}</span>;
  if (deltaPct === null) return <span>Предыдущая цена 0 ₽ · процент не определён</span>;
  const pct = deltaPct;
  const rose = pct > 0;
  const pctText = changeText(pct, false);
  return (
    <div className="mt-1.5 space-y-0.5 text-xs leading-5 text-slate-600" role="note">
      <div>
        <span className={rose ? 'font-semibold text-warn' : pct < 0 ? 'font-semibold text-ok' : 'font-semibold'}>
          {rose ? `дороже на ${pctText}` : pct < 0 ? `дешевле на ${pctText}` : 'цена как раньше'}
        </span>
        {' · '}{otherSupplier?'у других поставщиков':'в прошлый раз'} <Point p={last} unit={unit} onOpen={onOpen} />
      </div>
      {best90 && best90.expenseId !== last.expenseId && (
        <div>
          Минимум за 90 дней · <Point p={best90} unit={unit} onOpen={onOpen} />
        </div>
      )}
    </div>
  );
}
