import type { ComponentChildren } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { SidebarFoot, TopBarMenu, useRail } from './chrome';
import { useBrand } from './brand';
import { Offline, SignedOut } from './Status';
import { Icon, Logo, Wordmark } from './ui';
import type { AppData } from './useAppData';
import { LOCALE } from '../data/locale';

/**
 * The frame the app sits in: a sidebar from 768px (that
 * shrinks to icons), a top bar and tab bar on phones, the + button, toasts, the
 * demo-mode banner, and the splash, signed-out and offline screens before the data arrives.
 * The app gives its pages and renders the current one as children.
 */

export interface Page<Id extends string> {
  id: Id;
  label: string;
  icon: string;
  /** Also in the phone tab bar (at most five). */
  tab?: boolean;
  /** Page heading, when it isn't the label. */
  title?: string;
}

/** How long the launch splash shows, at least. */
const SPLASH_MIN_MS = 500;

export function AppShell<T, Id extends string>({
  app,
  pages,
  page,
  onPage,
  onAdd,
  addLabel = 'Add',
  actions,
  title,
  titleLead,
  dateNote,
  back,
  head,
  children,
}: {
  app: AppData<T>;
  pages: Page<Id>[];
  page: Id;
  onPage: (id: Id) => void;
  /** What the + button (and the N key) does on this page; none hides it. */
  onAdd?: () => void;
  addLabel?: string;
  /** Buttons for this page in the bar: the phone's top bar, and beside the heading on wider screens. */
  actions?: ComponentChildren;
  /** A page inside a page (one person): its own heading, and a way back. */
  title?: string;
  /** Something before the heading's words (Planda's notes page: its emoji). */
  titleLead?: ComponentChildren;
  /** A small note after the date line: "Edited 2 min ago". */
  dateNote?: string;
  back?: { label: string; onClick: () => void };
  /** The page's own heading (its h1 inside), in place of the date line, the way back and the title: Planda's pages, with their trail. */
  head?: ComponentChildren;
  children: ComponentChildren;
}) {
  const brand = useBrand();
  const [rail, toggleRail] = useRail();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // The splash stays up for at least half a second when an app opens: loading is quick
  // enough now that you'd never see it otherwise.
  const [held, setHeld] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setHeld(false), SPLASH_MIN_MS);
    return () => window.clearTimeout(t);
  }, []);

  // Keyboards: N adds whatever the + button adds on this page.
  useEffect(() => {
    if (app.phase !== 'ready' || !onAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'n' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]') || document.body.classList.contains('sheet-open')) return;
      e.preventDefault();
      onAdd();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [app.phase, onAdd]);

  if (app.phase === 'checking' || held) {
    return (
      <div class="splash">
        <div class="splash-brand">
          <img src={brand.mascot} alt="" class="splash-mascot" />
          <Wordmark />
        </div>
      </div>
    );
  }
  if (app.phase === 'signed-out') return <SignedOut onIn={app.retry} />;
  if (app.phase === 'offline') return <Offline problem={app.problem} onRetry={app.retry} />;
  if (!app.data) return <div class="splash" />;

  const current = pages.find((p) => p.id === page) ?? pages[0];
  const tabs = pages.filter((p) => p.tab);
  const firstExtra = pages.findIndex((p) => !p.tab);

  return (
    <>
      <div class={`frame${rail ? ' rail' : ''}`}>
        <aside class="sidenav">
          <div class="brand">
            <Logo size={30} />
            <Wordmark />
          </div>
          <nav>
            {pages.map((p, i) => (
              <Fragment key={p.id}>
                {i === firstExtra && i > 0 && <hr class="nav-sep" />}
                <button type="button" class={page === p.id ? 'on' : ''} title={p.label} onClick={() => onPage(p.id)}>
                  <Icon name={p.icon} size={22} fill={page === p.id} />
                  <span class="sidenav-label">{p.label}</span>
                </button>
              </Fragment>
            ))}
          </nav>
          <SidebarFoot rail={rail} onToggle={toggleRail} />
        </aside>
        <div class="shell">
          <div class={`top-bar${scrolled ? ' scrolled' : ''}`}>
            <span class="row-inline">
              <Logo size={28} />
              <Wordmark />
            </span>
            <span class="top-bar-end">
              {actions && <span class="bar-actions">{actions}</span>}
              <TopBarMenu />
            </span>
          </div>
          <header class={`top${head ? ' has-head' : ''}`}>
            {head ? (
              <div class="top-row">
                <div class="top-head">{head}</div>
                {actions && <span class="bar-actions top-actions">{actions}</span>}
              </div>
            ) : (
            <>
            {back ? (
              <button type="button" class="back-link" onClick={back.onClick}>
                <Icon name="chevron_left" size={22} />
                {back.label}
              </button>
            ) : (
              <div class="date-label">
                {new Date().toLocaleDateString(LOCALE, { weekday: 'long', month: 'short', day: 'numeric' })}
                {dateNote && <span class="date-note"> · {dateNote}</span>}
              </div>
            )}
            <div class="top-row">
              <h1>
                {titleLead}
                {title ?? current.title ?? current.label}
              </h1>
              {actions && <span class="bar-actions top-actions">{actions}</span>}
            </div>
            </>
            )}
          </header>

          {app.demo && (
            <div class="sample-note demo-banner" role="status">
              <Icon name="science" size={18} />
              <span>Demo mode: this is sample data, and nothing you change is saved.</span>
              <button type="button" class="link strong" onClick={() => app.setDemo(false)}>
                {app.firstVisit ? 'Start for real' : 'Leave demo'}
              </button>
            </div>
          )}

          <main class="content">{children}</main>
        </div>
      </div>

      {onAdd && (
        <button type="button" class="fab" aria-label={addLabel} title={`${addLabel} (N)`} onClick={onAdd}>
          <Icon name="add" size={30} />
        </button>
      )}

      {app.sync === 'error' && (
        <div class="sync-pill" role="status">
          Not saved — retrying…
        </div>
      )}

      {app.toast && (
        <div class="toast" key={app.toast.id} role="status">
          <span>{app.toast.message}</span>
          {app.toast.undo && (
            <button
              type="button"
              onClick={() => {
                app.toast?.undo?.();
                app.dismissToast();
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}

      <nav class="tabbar" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
        {tabs.map((t) => (
          <button key={t.id} type="button" class={page === t.id ? 'on' : ''} onClick={() => onPage(t.id)}>
            <Icon name={t.icon} size={26} fill={page === t.id} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}

/** Remembers the open page for this tab of the browser. */
export function usePage<Id extends string>(appId: string, fallback: Id, valid: Id[], initial?: Id | null): [Id, (id: Id) => void] {
  const key = `planda:page`;
  const [page, setPage] = useState<Id>(() => {
    // The address said where (/inbox, /p/<id>: route.ts).
    if (initial && valid.includes(initial)) return initial;
    try {
      const saved = sessionStorage.getItem(key) as Id | null;
      return saved && valid.includes(saved) ? saved : fallback;
    } catch {
      return fallback;
    }
  });
  return [
    page,
    (id) => {
      setPage(id);
      try {
        sessionStorage.setItem(key, id);
      } catch {
        // Not remembering the page is fine.
      }
      window.scrollTo({ top: 0 });
    },
  ];
}
