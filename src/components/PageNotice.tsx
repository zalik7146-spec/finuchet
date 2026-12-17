import type { PageOverlap } from '../lib/pageOverlap';
import { formatRub } from '../lib/format';

export function PageNotice({overlap,onView}:{overlap?:PageOverlap;onView?:(id:string)=>void}) {
  if (!overlap) return null;
  const {other,remainderCents} = overlap;
  return <div className="my-2 w-full rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 wrap-anywhere">
    <p className="font-semibold">Одну страницу могли учесть дважды</p>
    <p className="mt-1">Проверьте, входит ли сумма из № {other.documentNumber} в общий итог. Разница {formatRub(remainderCents/100)} совпадает с прошлой закупкой этого товара.</p>
    {onView && <button type="button" className="link mt-1 min-h-10 text-left" onClick={()=>onView(other.id)}>Открыть № {other.documentNumber} · {formatRub(other.amount)}</button>}
    {!onView && <p>Возможный повтор · {formatRub(other.amount)}</p>}
  </div>;
}
