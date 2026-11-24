import type { PriceImpact } from '../lib/prices';
import type { InvoicePriceImpact } from '../lib/invoicePrices';
import { formatDate, formatRub } from '../lib/format';
import { Modal } from './ui';

export function PriceComparison({ change, onClose, onOpenDocument }: {
  change: PriceImpact | InvoicePriceImpact;
  onClose: () => void;
  onOpenDocument?: (id: string) => void;
}) {
  const { product, current, previous, amount, percent } = change;
  const baseline = 'baselineRows' in change ? change.baselineRows : null;
  return (
    <Modal title={product.name} subtitle="Сравнение строк документов" top onClose={onClose}>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {[previous, current].map((p, i) => (
          <section className="min-w-0" key={p.expenseId}>
            <h3 className="font-bold">{i ? 'Текущая закупка' : 'База сравнения'}</h3>
            <p>
              {p.vendor} · {formatDate(p.date)}{(!baseline || i === 1) && p.documentNumber && ` · № ${p.documentNumber}`}
            </p>
            <p className="my-2">{p.rawName}</p>
            <p>
              {baseline && i === 0 ? `За день · ${p.quantity} ${product.unit}` : `В документе · ${p.docQuantity} ${p.docUnit}`} · {formatRub(p.totalCents / 100)}
            </p>
            <p>
              {baseline ? 'Цена' : 'Цена в базовой единице'} · {p.unitPrice.toLocaleString('ru-RU', { maximumFractionDigits: 6 })} ₽/{product.unit}
            </p>
            <p>
              {p.basis?.startsWith('gross/') ? 'С НДС' : p.basis?.startsWith('net/') ? 'Без НДС' : 'НДС не указан'} ·{' '}
              {p.basis?.endsWith('/included') ? 'доставка включена' : p.basis?.endsWith('/excluded') ? 'доставка отдельно' : 'доставка не указана'}
              {!baseline && ' · после скидок'}
            </p>
            {onOpenDocument && (baseline && i === 0 ? baseline : [p]).map((source) => (
              <button className="link block text-left text-sm" key={source.lineId ?? source.expenseId} onClick={() => onOpenDocument(source.expenseId)}>
                {source.documentNumber ? `Счёт № ${source.documentNumber}` : 'Открыть счёт'} · {source.quantity} {product.unit} · {formatRub(source.totalCents / 100)}
              </button>
            ))}
          </section>
        ))}
        <p className="font-semibold sm:col-span-2">
          {baseline ? 'Оценка влияния цены' : 'Изменение затрат'} · {formatRub(amount)} ·{' '}
          {percent === null ? 'процент не определён' : percent.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%'}
        </p>
      </div>
    </Modal>
  );
}
