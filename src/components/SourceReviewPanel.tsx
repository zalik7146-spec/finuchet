import { useEffect, useRef, useState } from 'react';
import type { Category, Draft, DraftLine, Product } from '../types';
import { compareSource, type SourceReview } from '../lib/sourceReview';
import { getAccessToken } from '../lib/supabase';
import { extractExpenses } from '../lib/extract';

export function SourceReviewPanel({ file, draft, initial, categories, products, saving, onApply }: {
  file: File;
  draft: Draft;
  initial: Draft;
  categories: Category[];
  products: Product[];
  saving: boolean;
  onApply: (lines: DraftLine[]) => void;
}) {
  const [result,setResult] = useState<SourceReview>();
  const [selected,setSelected] = useState<Set<number>>(new Set());
  const [applied,setApplied] = useState(false);
  const [pending,setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const edited = initial.lines !== draft.lines || initial.vendor !== draft.vendor || initial.vendorInn !== draft.vendorInn ||
    initial.amount !== draft.amount || initial.documentNumber !== draft.documentNumber || initial.date !== draft.date;

  useEffect(() => () => { request.current?.abort(); }, [edited]);
  useEffect(() => {
    if (edited) { setPending(false); setResult(undefined); }
  },[edited]);

  const check = async () => {
    if (saving || edited || pending) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setResult(undefined);
    try {
      // Повторная отправка только по кнопке. Справочник и история для сверки не нужны.
      const docs = await extractExpenses({file},categories,[],await getAccessToken(),controller.signal);
      if (controller.signal.aborted) return;
      const review = compareSource(draft,docs,products);
      setResult(review);
      // Для правки количества всегда нужно отдельное подтверждение строки.
      setSelected(new Set(review.entries.filter(row => row.proposed && row.proposed.docQuantity === draft.lines[row.index].docQuantity)
        .map(row => row.index)));
    } catch (error) {
      if (!controller.signal.aborted) setResult({problem:error instanceof Error ? error.message : 'Не удалось прочитать файл.',entries:[],matched:0});
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  };

  const apply = () => {
    if (!result || saving || edited || !selected.size || result.problem) return;
    const lines = draft.lines.slice();
    for (const {index,proposed} of result.entries) if (proposed && selected.has(index)) lines[index] = proposed;
    onApply(lines);
    setApplied(true);
  };
  if (applied) return <p role="status" className="mb-3 rounded-lg bg-blue-50 p-3 text-sm">Изменения в черновике · {selected.size}. Проверьте строки и сохраните документ.</p>;
  if (edited) return <p className="mb-3 text-sm text-slate-600">После правок сверяйте строки с оригиналом вручную.</p>;

  return <section aria-label="Сверка с оригиналом" className="mb-3 rounded-lg border border-line p-3 text-sm">
    {pending ? <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status">Сверяем НДС и количество…</span>
      <button type="button" className="link" onClick={() => { request.current?.abort(); setPending(false); }}>Остановить</button>
    </div> : !result || result.problem ? <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" disabled={saving} onClick={check}>Сверить НДС и количество</button>
        <span className="text-slate-600">Кнопка отправит оригинал на повторное распознавание.</span>
      </div>
      {result?.problem && <p role="alert" className="mt-2 text-warn">{result.problem} Данные не менялись.</p>}
    </> : <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p role="status" className="font-semibold">{result.entries.length
          ? 'Проверить · ' + result.entries.length + ' из ' + draft.lines.length
          : 'НДС и количество совпадают во всех строках'}</p>
        <button type="button" className="link" onClick={()=>setResult(undefined)}>Закрыть сверку</button>
      </div>
      {result.entries.length > 0 && <ul className="mt-2 max-h-[34dvh] divide-y divide-line overflow-auto">
        {result.entries.map(row => {
          const description = <span className="min-w-0 wrap-anywhere">
            <span className="block font-medium">{row.index+1}. {row.name}</span>
            <span className={row.proposed ? 'text-accent' : 'text-warn'}>{row.details.join(' · ')}</span>
          </span>;
          return <li key={row.index} className="py-2">{row.proposed
            ? <label className="flex min-h-10 cursor-pointer items-center gap-3">
              <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={selected.has(row.index)}
                onChange={event => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(row.index); else next.delete(row.index);
                  setSelected(next);
                }} />
              {description}
            </label> : description}</li>;
        })}
      </ul>}
      {result.entries.some(row=>row.proposed) && <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={apply} disabled={saving || !selected.size}>Внести в черновик · {selected.size}</button>
        <span className="text-slate-600">Итог документа останется прежним.</span>
      </div>}
    </>}
  </section>;
}
