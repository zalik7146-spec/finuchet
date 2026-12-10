import { useState, type ReactElement, type SVGProps } from 'react';
import { IconChevronDown, IconLogout, IconMore, IconMenu, Logo } from './icons';

export interface MenuEntry {
  label: string;
  href: string;
  active: boolean;
  count?: number;
  countTitle?: string;
  Icon: (props: SVGProps<SVGSVGElement>) => ReactElement;
}

export function SideMenu({ primary, secondary, onSelect, account, onSignOut, compact = false, onToggle, mobile = false }: {
  primary: MenuEntry[];
  secondary: MenuEntry[];
  onSelect: (href: string) => void;
  account: string;
  onSignOut?: () => void;
  compact?: boolean;
  onToggle?: () => void;
  mobile?: boolean;
}) {
  const [disclosure, setDisclosure] = useState<boolean>();
  const expanded = disclosure ?? secondary.some((entry) => entry.active);
  const moreId = mobile ? 'mobile-more-sections' : 'desktop-more-sections';
  const renderEntry = ({ label, href, active, Icon, count, countTitle }: MenuEntry) => (
    <a key={label} href={href} className="site-nav-item" aria-current={active ? 'page' : undefined}
      title={compact ? (count && countTitle ? `${label} (${countTitle})` : label) : undefined}
      onClick={(event) => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        setDisclosure(undefined);
        onSelect(href);
      }}>
      <Icon className="shrink-0" />
      <span className="site-nav-label">{label}</span>
      {!!count && (
        <span className="site-nav-count" title={countTitle ?? `Ожидают внимания: ${count}`}>
          <span className="sr-only">{countTitle ?? 'Ожидают внимания:'}</span> {count}
        </span>
      )}
    </a>
  );

  return (
    <div className="site-menu" data-compact={compact || undefined}>
      {!mobile && (
        <div className="site-menu-brand">
          <span className="site-logo"><Logo /></span>
          <span className="site-nav-label text-lg font-bold tracking-tight">Закупки</span>
          {onToggle && <button type="button" className="site-menu-icon site-menu-toggle"
            aria-label={compact ? 'Развернуть боковое меню' : 'Свернуть боковое меню'}
            title={compact ? 'Развернуть меню' : 'Свернуть меню'}
            aria-expanded={!compact} aria-controls="desktop-navigation" onClick={onToggle}>
            <IconMenu />
          </button>}
        </div>
      )}
      <nav className="site-navigation" id={mobile ? undefined : 'desktop-navigation'} aria-label="Разделы">
        <div className="grid gap-1">{primary.map(renderEntry)}</div>
        <div className="mt-4 border-t border-line pt-3">
          <button type="button" className="site-nav-item" aria-expanded={expanded} aria-controls={moreId}
            title={compact ? 'Управление' : undefined} onClick={() => setDisclosure(!expanded)}>
            <IconMore className="shrink-0" />
            <span className="site-nav-label">Управление</span>
            <IconChevronDown className={`site-nav-chevron shrink-0 ${expanded ? 'rotate-180' : ''}`} />
          </button>
          <div className="site-submenu" id={moreId} hidden={!expanded}>
            {secondary.map(renderEntry)}
          </div>
        </div>
      </nav>
      <div className="site-menu-account">
        <span className="site-avatar" aria-hidden="true">{account.slice(0, 1)}</span>
        <span className="site-nav-label" title={account}>
          <span className="block truncate text-[13px] font-semibold">{account}</span>
          {!onSignOut && <span className="block truncate text-xs text-slate-600">Данные в этом браузере</span>}
        </span>
        {onSignOut && <button type="button" className="site-menu-icon" aria-label="Выйти" title="Выйти" onClick={onSignOut}>
          <IconLogout />
        </button>}
      </div>
    </div>
  );
}
