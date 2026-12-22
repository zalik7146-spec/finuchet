import type { ReactElement, SVGProps } from 'react';
import { IconChevronDown, IconLogout } from './icons';

export interface MenuEntry {
  label: string;
  href: string;
  active: boolean;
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
  const renderEntry = ({ label, href, active, Icon }: MenuEntry) => (
    <a key={label} href={href} className="site-nav-item" aria-current={active ? 'page' : undefined}
      title={compact ? label : undefined}
      onClick={event => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        onSelect(href);
      }}>
      <Icon width={19} height={19} />
      <span className="site-nav-label">{label}</span>
    </a>
  );

  return (
    <div className="site-menu" data-compact={compact || undefined}>
      {!mobile && (
        <div className="site-menu-brand">
          <button type="button" className="site-menu-toggle" onClick={onToggle}
            aria-label={compact ? 'Развернуть боковое меню' : 'Свернуть боковое меню'}
            title={compact ? 'Развернуть меню' : 'Свернуть меню'}
            aria-expanded={!compact} aria-controls="desktop-navigation">
            <IconChevronDown className={compact ? '-rotate-90' : 'rotate-90'} width={20} height={20} />
          </button>
          <span className="site-nav-label">Закупки</span>
        </div>
      )}
      <nav className="site-navigation" id={mobile ? undefined : 'desktop-navigation'} aria-label="Разделы">
        <div className="site-nav-group">{primary.map(renderEntry)}</div>
        {secondary.length > 0 && <div className="site-nav-group">{secondary.map(renderEntry)}</div>}
      </nav>
      <div className="site-menu-account">
        <span className="site-nav-label" title={account}>
          <span className="block truncate text-[13px] font-semibold">{account}</span>
          {!onSignOut && <span className="block truncate text-xs text-slate-600">Данные в этом браузере</span>}
        </span>
        {onSignOut && <button type="button" className="site-sign-out" aria-label="Выйти" title="Выйти" onClick={onSignOut}>
          {compact ? <IconLogout /> : 'Выйти'}
        </button>}
      </div>
    </div>
  );
}
