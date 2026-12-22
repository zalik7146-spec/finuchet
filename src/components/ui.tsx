import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 'max-w-3xl',
  drawer,
  id,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  drawer?: 'left' | 'right';
  id?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const target = dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]');
    if (target) {
      target.focus();
      if (target.hasAttribute('data-highlighted')) target.scrollIntoView({ block: 'start', inline: 'nearest' });
    } else heading.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      id={id}
      className={`fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent open:flex backdrop:bg-slate-900/40 ${drawer === 'left' ? 'justify-start' : drawer === 'right' ? 'justify-end' : 'items-end justify-center sm:items-center sm:p-6'}`}
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={drawer ? (event) => {
        if (event.target === event.currentTarget) onClose();
      } : undefined}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab' || (event.target as HTMLElement).closest('dialog') !== event.currentTarget) return;
        const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]',
        )).filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
        const first = stops[0];
        const last = stops.at(-1);
        const active = document.activeElement;
        if (first && last && event.shiftKey && (active === first || active === heading.current)) {
          event.preventDefault();
          last.focus();
        } else if (first && !event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className={`flex w-full ${width} flex-col border border-line bg-white ${drawer ? 'h-dvh shadow-xl' : 'max-h-[96dvh] rounded-t-xl sm:max-h-[92dvh] sm:rounded-xl'} ${drawer === 'right' ? 'sm:rounded-l-xl' : ''}`}>
        <header className="flex items-center justify-between gap-3 border-b border-line px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 ref={heading} id={titleId} tabIndex={-1} className="break-words text-lg leading-tight font-bold">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
          </div>
          <button className="btn shrink-0" onClick={onClose}>
            Закрыть
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-3 py-2.5 sm:px-5">{footer}</footer>}
      </div>
    </dialog>
  );
}

export function Confirm({
  title,
  text,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  text: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width="max-w-md"
      footer={
        <>
          <button className="btn" onClick={onCancel} data-dialog-initial-focus>
            Отмена
          </button>
          <button className="btn btn-danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="px-5 py-4 text-sm text-slate-600">{text}</p>
    </Modal>
  );
}

export interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

export function Toasts({ items, onDismiss }: { items: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 z-50 flex max-h-[32dvh] w-[min(380px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 overflow-y-auto" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto card flex shrink-0 items-start gap-3 px-4 py-3 text-sm" role={t.kind === 'error' ? 'alert' : 'status'}>
          <span className={`font-bold ${t.kind === 'error' ? 'text-bad' : 'text-ok'}`}>{t.kind === 'error' ? 'Ошибка' : 'Готово'}</span>
          <span className="min-w-0 flex-1 break-words text-slate-700">{t.text}</span>
          <button className="link text-slate-400" onClick={() => onDismiss(t.id)} aria-label="Скрыть уведомление">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export function Label({ text, children, className = '' }: { text: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-slate-500">{text}</span>
      {children}
    </label>
  );
}
