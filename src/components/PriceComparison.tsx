import type { PriceImpact } from '../lib/prices';
import { formatDate, formatRub } from '../lib/format';
import { Modal } from './ui';

export function PriceComparison({ change, onClose }: { change: PriceImpact; onClose: () => void }) {
  const { product, current, previous, amount, percent } = change;
  return (
    <Modal title={product.name} subtitle="Сравнение строк документов" top onClose={onClose}>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {[previous, current].map((p, i) => (
          <section className="min-w-0" key={p.expenseId}>
            <h3 className="font-bold">{i ? 'Текущая закупка' : 'База сравнения'}</h3>
            <p>
              {p.vendor} · № {p.documentNumber} · {formatDate(p.date)}
            </p>
            <p className="my-2">{p.rawName}</p>
            <p>
              В документе · {p.docQuantity} {p.docUnit} · {formatRub(p.totalCents / 100)}
            </p>
            <p>
              В базовой единице · {p.quantity} {product.unit} · {p.unitPrice.toLocaleString('ru-RU', { maximumFractionDigits: 6 })} ₽/{product.unit}
            </p>
            <p>
              {p.basis?.startsWith('gross/') ? 'С НДС' : 'Без НДС'} · {p.basis?.endsWith('/included') ? 'доставка включена' : 'доставка отдельно'} ·
              после скидок
            </p>
          </section>
        ))}
        <p className="font-semibold sm:col-span-2">
          Изменение затрат · {formatRub(amount)} ·{' '}
          {percent === null ? 'процент не определён' : percent.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%'}
        </p>
      </div>
    </Modal>
  );
}
