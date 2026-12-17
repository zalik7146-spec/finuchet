import type { DocumentPrice } from '../lib/positionHistory';
import { supplierChange } from '../lib/positionHistory';

export interface SupplierScope {
  same: boolean;
  choose: (same: boolean) => void;
}

export function SupplierSwitch({scope}:{scope:SupplierScope}) {
  return <div className="section-switch supplier-switch" role="group" aria-label="Сравнение цен по поставщикам">
    <button type="button" className="section-option" aria-pressed={scope.same} onClick={()=>scope.choose(true)}>Тот же поставщик</button>
    <button type="button" className="section-option" aria-pressed={!scope.same} onClick={()=>scope.choose(false)}>Все поставщики</button>
  </div>;
}

export function SupplierNotice({point,previous,unit}:{point:DocumentPrice;previous?:DocumentPrice;unit:string}) {
  const message=supplierChange(point,previous);
  if (!message || !previous) return null;
  return <span className="mt-1 block text-sm font-semibold text-slate-700">
    {message}{previous.quantity!==point.quantity &&
      <span className="font-normal tabular-nums"> · {previous.quantity.toLocaleString('ru-RU')} → {point.quantity.toLocaleString('ru-RU')} {unit}</span>}
  </span>;
}
