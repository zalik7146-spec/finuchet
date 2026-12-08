import { useRef, useState, type DragEvent } from 'react';
import { validateFile } from '../lib/extract';

/** Добавление расхода: крупная зона для перетаскивания файла и рядом поле текстовой заметки. */
export function Capture({
  busy,
  onFile,
  onText,
  onManual,
  onInvalid,
}: {
  busy: boolean;
  onFile: (file: File) => void;
  onText: (text: string) => Promise<boolean>;
  onManual: () => void;
  onInvalid: (message: string) => void;
}) {
  const [over, setOver] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const take = (file: File | undefined) => {
    if (!file) return;
    const problem = validateFile(file);
    if (problem) onInvalid(problem);
    else onFile(file);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!busy) take(e.dataTransfer.files[0]);
  };

  const submitText = async () => {
    if (busy) return;
    const t = text.trim();
    if (!t) return onInvalid('Введите текст расхода.');
    if (await onText(t)) setText((value) => value.trim() === t ? '' : value);
  };

  return (
    <section
      className="card grid gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
      aria-label="Добавление расхода"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={onDrop}
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className={`flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed px-4 py-4 text-center transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
          over ? 'border-accent bg-blue-100' : 'border-blue-300 bg-blue-50/55 hover:border-accent hover:bg-blue-50'
        } ${busy ? 'cursor-wait opacity-60' : ''}`}
      >
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={over ? 'text-accent' : 'text-slate-400'} aria-hidden="true">
          <path d="M12 15V3M7 8l5-5 5 5" />
          <path d="M20 15v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4" />
        </svg>
        <span className="text-base font-bold text-ink">{over ? 'Отпустите, чтобы распознать' : 'Перетащите счёт или чек сюда'}</span>
        <span className="text-sm text-slate-600">
          или <span className="font-semibold text-accent">выберите файл</span> · PDF, JPG, PNG, WEBP, XLSX · до 15 МБ
        </span>
      </button>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept="application/pdf,image/jpeg,image/png,image/webp,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div className="flex flex-col gap-2">
        <label htmlFor="quick-text" className="text-sm font-semibold text-ink">
          Или опишите расход текстом
        </label>
        <textarea
          id="quick-text"
          className="field flex-1"
          rows={2}
          maxLength={20000}
          placeholder="Например, доставка 4 500 ₽ по накладной №128"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submitText();
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={submitText}>
            Распознать
          </button>
          <button className="btn ml-auto" disabled={busy} onClick={onManual}>
            Добавить вручную
          </button>
        </div>
        <p className="hidden text-xs text-slate-600 xl:block">Enter — распознать, Shift+Enter — новая строка</p>
      </div>
    </section>
  );
}
