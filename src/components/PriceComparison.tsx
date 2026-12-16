import type { PriceImpact } from '../lib/prices';
import type { InvoicePriceImpact } from '../lib/invoicePrices';
import { changeText, comparedPriceText, formatDate, formatRub, formatSignedRub } from '../lib/format';
import { priceBasisLabel } from '../lib/priceTerms';
import { Modal } from './ui';

export function PriceComparison({ change, onClose, onOpenDocument }: {
  change: PriceImpact | InvoicePriceImpact;
  onClose: () => void;
  onOpenDocument?: (id: string) => void;
}) {
  const { product, current, previous, amount, percent } = change;
  const baseline = change.baselineRows;
  return (
    <Modal title={product.name} subtitle="Сравнение строк документов" onClose={onClose}>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {[previous, current].map((p, i) => (
          <section className="min-w-0" key={p.expenseId}>
            <h3 className="font-bold">{i ? 'Текущая закупка' : 'База сравнения'}</h3>
            <p>
              {p.vendor} · {formatDate(p.date)}{(!baseline || i === 1) && p.documentNumber && ` · № ${p.documentNumber}`}
            </p>
            <p className="my-2">{p.rawName || product.name}</p>
            <p>
              {baseline && i === 0 ? `За день · ${p.quantity} ${product.unit}` : p.docQuantity && p.docUnit
                ? `В документе · ${p.docQuantity} ${p.docUnit}` : `Всего · ${p.quantity} ${product.unit}`} · {formatRub(p.totalCents / 100)}
            </p>
            <p>
              Цена · {comparedPriceText(p.unitPrice,i ? previous.unitPrice : current.unitPrice)} ₽/{product.unit}
            </p>
            <p>
              {priceBasisLabel(p.basis)}
            </p>
            {onOpenDocument && (baseline && i === 0 ? baseline : [p]).map((source) => (
              <button className="link block text-left text-sm" key={source.lineId ?? source.expenseId} onClick={() => onOpenDocument(source.expenseId)}>
                {source.documentNumber ? `Счёт № ${source.documentNumber}` : 'Открыть счёт'} · {source.quantity} {product.unit} · {formatRub(source.totalCents / 100)}
              </button>
            ))}
          </section>
        ))}
        <p className="font-semibold sm:col-span-2">
          {change.roundingOnly ? 'Цена не изменилась в пределах округления' : <>
            Разница из-за цены · {formatSignedRub(amount)} ·{' '}
            {percent === null ? 'процент не определён' : changeText(percent)}
          </>}
        </p>
      </div>
    </Modal>
  );
}
