import { useRef, useState, type DragEvent } from 'react';
import { validateFile } from '../lib/extract';
import { pageSelection } from '../lib/invoicePages';
import { InvoicePages } from './InvoicePages';

/** Добавление расхода из файла, текста или вручную. */
export function Capture({
  busy,
  onFile,
  onText,
  onManual,
  onInvalid,
}: {
  busy: boolean;
  onFile: (file: File, pageCount?:number) => void;
  onText: (text: string) => Promise<boolean>;
  onManual: () => void;
  onInvalid: (message: string) => void;
}) {
  const [over, setOver] = useState(false);
  const [fileMessage, setFileMessage] = useState('');
  const [pages,setPages] = useState<File[]>();
  const [text, setText] = useState('');
  const [textOpen, setTextOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const take = (files: FileList | null) => {
    if (busy || pages || !files?.length) return;
    if (files.length > 1) {
      const selection = Array.from(files);
      const issue = pageSelection(selection);
      setFileMessage(issue ?? '');
      if (!issue) setPages(selection);
      return;
    }
    setFileMessage('');
    const file = files[0];
    const problem = validateFile(file);
    if (problem) onInvalid(problem);
    else onFile(file);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };

  const submitText = async () => {
    if (busy) return;
    const t = text.trim();
    if (!t) return onInvalid('Введите текст расхода.');
    if (await onText(t)) setText((value) => value.trim() === t ? '' : value);
  };

  return (
    <section
      className="card intake"
      aria-label="Добавление расхода"
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy && !pages) setOver(true);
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
        className="intake-target" data-drag={over || undefined}
      >
        <span className="intake-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4M7 9l5-5 5 5" />
            <path d="M5 16v4h14v-4" />
          </svg>
        </span>
        <span className="intake-title">{over ? 'Отпустите, чтобы распознать' : 'Перетащите счёт или чек сюда'}</span>
        <span className="intake-help">
          <span className="font-semibold text-accent">Выбрать файл</span> · PDF, фото, Excel · до 15 МБ
        </span>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        accept="application/pdf,image/jpeg,image/png,image/webp,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = '';
        }}
      />
      {fileMessage && <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-warn">{fileMessage}</p>}

      <div className="intake-links">
        <button className="link" aria-label="Добавить вручную" disabled={busy} onClick={onManual}>
          <span className="intake-brief">Вручную</span><span className="intake-full">Добавить вручную</span>
        </button>
        <button className="link" aria-label="Несколько фото" disabled={busy} onClick={()=>{setFileMessage('');setPages([]);}}>
          <span className="intake-brief">Фото страниц</span><span className="intake-full">Несколько фото</span>
        </button>
        <button className="link" aria-label="Расход текстом" aria-expanded={textOpen} aria-controls="expense-note" onClick={() => setTextOpen(!textOpen)}>
          <span className="intake-brief">Текстом</span><span className="intake-full">Расход текстом</span>
        </button>
      </div>
      <div id="expense-note" hidden={!textOpen}>
        <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void submitText(); }}>
          <label htmlFor="quick-text" className="text-sm font-semibold">Опишите расход текстом</label>
          <textarea
            id="quick-text"
            className="field"
            rows={2}
            maxLength={20000}
            placeholder="Например, доставка 4 500 ₽ по накладной №128"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submitText();
              }
            }}
          />
          <button className="btn btn-primary self-start" disabled={busy || !text.trim()}>Распознать</button>
        </form>
      </div>
      {pages && <InvoicePages files={pages} onClose={()=>setPages(undefined)}
        onReady={(file,n)=>{setPages(undefined);onFile(file,n);}} />}
    </section>
  );
}
