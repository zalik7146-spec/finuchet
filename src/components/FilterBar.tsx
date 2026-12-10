import { useEffect, useId, useRef, useState } from 'react';
import type { Category, Filter, PeriodPreset } from '../types';
import { PRESET_LABEL, periodLabel } from '../lib/filters';
import { IconCalendar, IconChevronDown } from './icons';

const PRESETS: PeriodPreset[] = ['thisMonth', 'lastMonth', 'quarter', 'year', 'all', 'custom'];

export function FilterBar({
  filter,
  categories,
  onChange,
  overview = false,
}: {
  filter: Filter;
  categories: Category[];
  onChange: (f: Filter) => void;
  overview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodMenu = useRef<HTMLDivElement>(null);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const fieldId = useId();

  useEffect(() => {
    if (!periodOpen) return;
    const close = (e: MouseEvent) => {
      if (!periodMenu.current?.contains(e.target as Node)) setPeriodOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPeriodOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [periodOpen]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const toggleCat = (id: string) =>
    onChange({
      ...filter,
      categoryIds: filter.categoryIds.includes(id) ? filter.categoryIds.filter((x) => x !== id) : [...filter.categoryIds, id],
    });

  const selected = filter.categoryIds.length;
  const active = selected > 0 || filter.search.trim() !== '';

  const fields = (
    <div id={fieldId} data-expanded={mobileExpanded}
      className={`report-filter-fields ${overview ? 'overview-filters' : 'flex flex-wrap items-center gap-2 p-2.5'}`} role="group" aria-label="Фильтры отчёта">
      <div className="relative min-w-0" ref={periodMenu}>
        {overview && <span className="overview-filter-label">Период</span>}
        <button className={overview ? 'btn w-full justify-between px-2.5' : 'btn gap-2'} aria-expanded={periodOpen} aria-haspopup="true"
          title={overview ? periodLabel(filter) : undefined} onClick={() => setPeriodOpen((o) => !o)}>
          {!overview && <IconCalendar className="filter-calendar text-slate-500" />}
          <span className="truncate">
            {overview && filter.preset === 'custom' && (filter.from || filter.to) ? periodLabel(filter) : PRESET_LABEL[filter.preset]}
          </span>
          {!overview && <span className="filter-period-detail num hidden text-xs font-normal text-slate-500 sm:inline">{periodLabel(filter)}</span>}
          <IconChevronDown className="shrink-0 text-slate-500" />
        </button>
        {periodOpen && (
          <div className="card absolute top-full left-0 z-25 mt-1 w-64 max-w-[calc(100vw-3rem)] p-1.5 shadow-sm" role="menu" aria-label="Период">
            {PRESETS.map((p) => (
              <button
                key={p}
                role="menuitemradio"
                aria-checked={filter.preset === p}
                onClick={() => {
                  onChange({ ...filter, preset: p });
                  if (p !== 'custom') setPeriodOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-sm hover:bg-slate-50 ${filter.preset === p ? 'font-semibold text-ink' : 'text-slate-600'}`}
              >
                {PRESET_LABEL[p]}
                {filter.preset === p && <span className="text-accent">✓</span>}
              </button>
            ))}
            {filter.preset === 'custom' && (
              <div className="mt-1 grid grid-cols-2 gap-1.5 border-t border-line px-1 pt-2 pb-1">
                <input type="date" aria-label="Дата от" className="field num !h-8 !px-1.5 text-xs" value={filter.from} max={filter.to || undefined} onChange={(e) => onChange({ ...filter, from: e.target.value })} />
                <input type="date" aria-label="Дата до" className="field num !h-8 !px-1.5 text-xs" value={filter.to} min={filter.from || undefined} onChange={(e) => onChange({ ...filter, to: e.target.value })} />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="relative min-w-0" ref={menu}>
        {overview && <span className="overview-filter-label">Направление</span>}
        <button className={overview ? 'btn w-full justify-between px-2.5' : 'btn'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="truncate">{selected ? `Выбрано: ${selected}` : 'Все направления'}</span>
          {overview && <IconChevronDown className="shrink-0 text-slate-500" />}
        </button>
        {open && (
          <div className={`filter-category-options card absolute top-full z-25 mt-1 max-h-72 w-64 max-w-[calc(100vw-3rem)] overflow-y-auto p-1.5 shadow-sm ${overview ? 'right-0' : 'left-0'}`}>
            {categories.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
                <input type="checkbox" className="accent-[#2563EB]" checked={filter.categoryIds.includes(c.id)} onChange={() => toggleCat(c.id)} />
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: c.color }} />
                <span className="truncate">{c.name}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      <label className={overview ? 'min-w-0' : 'min-w-0 flex-[1_1_13rem]'}>
        {overview && <span className="overview-filter-label">Поставщик</span>}
        <input
          type="search"
          className="field"
          placeholder={overview ? 'Все поставщики' : 'Поиск по контрагенту'}
          aria-label="Поиск по контрагенту"
          value={filter.search}
          onChange={(e) => onChange({ ...filter, search: e.target.value })}
        />
      </label>

      {(active || overview) && (
        <button className={overview ? 'btn justify-self-end border-transparent bg-transparent' : 'btn'} disabled={!active}
          onClick={() => onChange({ ...filter, categoryIds: [], search: '' })}>
          Сбросить
        </button>
      )}
    </div>
  );
  return (
    <div className="card report-filter-panel">
      <button type="button" className="report-filter-toggle" aria-expanded={mobileExpanded} aria-controls={fieldId}
        onClick={() => setMobileExpanded(!mobileExpanded)}>
        <strong>Фильтры</strong>
        <span className="ml-auto min-w-0 truncate text-sm text-slate-600">{PRESET_LABEL[filter.preset]}{active && ' · есть отбор'}</span>
        <IconChevronDown className={mobileExpanded ? 'shrink-0 rotate-180' : 'shrink-0'} />
      </button>
      {fields}
    </div>
  );
}
