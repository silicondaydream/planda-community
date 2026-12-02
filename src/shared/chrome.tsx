import { useEffect, useState } from 'preact/hooks';
import { api } from './api';
import { signOut } from './Status';
import { applyTheme, readTheme, type Theme } from './theme';
import { Group, Icon, SectionHead, Seg, Sheet } from './ui';

/**
 * The bits around the app: light/dark, the sidebar's collapse, sign out (when a password
 * is set), and links to the project.
 */

export const REPO = 'https://github.com/silicondaydream/planda-community';

const THEMES: { id: Theme; label: string; icon: string }[] = [
  { id: 'system', label: 'System', icon: 'contrast' },
  { id: 'light', label: 'Light', icon: 'light_mode' },
  { id: 'dark', label: 'Dark', icon: 'dark_mode' },
];

const LINKS = [
  { label: 'Help and source', icon: 'help', href: REPO },
  { label: 'Report an issue', icon: 'bug_report', href: `${REPO}/issues` },
];

/** Every page that used to be behind a feature flag is just on here. */
export const useFlag = (_id: string): boolean => true;

function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(readTheme);
  return [
    theme,
    (t) => {
      applyTheme(t);
      setTheme(t);
    },
  ];
}

/** Is there a password (so Sign out means something)? Asked once a page. */
let session: Promise<boolean> | null = null;
function usePassword(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    (session ??= api<{ password?: boolean }>('/api/session').then((r) => Boolean(r.data.password))).then((v) => alive && setOn(v));
    return () => {
      alive = false;
    };
  }, []);
  return on;
}

/** System / Light / Dark as a segmented control. */
export function ThemeSeg() {
  const [theme, setTheme] = useTheme();
  return <Seg value={theme} onChange={setTheme} options={THEMES.map((t) => ({ id: t.id, label: t.label }))} />;
}

/** Phones: a button in the top bar for appearance and the rest. */
export function TopBarMenu() {
  const [open, setOpen] = useState(false);
  const password = usePassword();
  return (
    <>
      <button type="button" class="suite-top" aria-label="Appearance and help" onClick={() => setOpen(true)}>
        <Icon name="palette" size={24} />
      </button>
      {open && (
        <Sheet title="Planda" onClose={() => setOpen(false)}>
          <div class="group-wrap">
            <div class="group-label">Appearance</div>
            <ThemeSeg />
          </div>
          <Group>
            {LINKS.map((f) => (
              <a key={f.href} class="frow link-row" href={f.href} target="_blank" rel="noopener">
                <span>{f.label}</span>
                <Icon name={f.icon} size={20} />
              </a>
            ))}
            {password && (
              <button type="button" class="frow link-row" onClick={signOut}>
                <span>Sign out</span>
                <Icon name="lock" size={20} />
              </button>
            )}
          </Group>
        </Sheet>
      )}
    </>
  );
}

/** The sidebar shrunk to icons, remembered on this device. */
export function useRail(): [boolean, () => void] {
  const [rail, setRail] = useState(() => {
    try {
      return localStorage.getItem('planda:sidebar') === 'icons';
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setRail((on) => {
      try {
        localStorage.setItem('planda:sidebar', on ? 'full' : 'icons');
      } catch {
        // Private mode: the choice just isn't remembered.
      }
      return !on;
    });
  return [rail, toggle];
}

/** Bottom of the sidebar: appearance, help, sign out and the collapse toggle. */
export function SidebarFoot({ rail, onToggle }: { rail: boolean; onToggle: () => void }) {
  const [theme, setTheme] = useTheme();
  const password = usePassword();
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0];
  const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  return (
    <div class="side-foot">
      <button type="button" class="side-link" title={`Appearance: ${current.label} (switch to ${next.label})`} onClick={() => setTheme(next.id)}>
        <Icon name={current.icon} size={20} />
        <span class="sidenav-label">Appearance: {current.label}</span>
      </button>
      {LINKS.map((f) => (
        <a key={f.href} class="side-link" href={f.href} title={f.label} target="_blank" rel="noopener">
          <Icon name={f.icon} size={20} />
          <span class="sidenav-label">{f.label}</span>
        </a>
      ))}
      {password && (
        <button type="button" class="side-link" title="Sign out" onClick={signOut}>
          <Icon name="lock" size={20} />
          <span class="sidenav-label">Sign out</span>
        </button>
      )}
      <button type="button" class="side-link side-collapse" aria-pressed={rail} title={rail ? 'Show the full sidebar' : 'Shrink the sidebar to icons'} onClick={onToggle}>
        <Icon name={rail ? 'left_panel_open' : 'left_panel_close'} size={20} />
        <span class="sidenav-label">Collapse</span>
      </button>
    </div>
  );
}

/** In Settings: appearance, sign out, links, and the version. */
export function AppSettingsLinks() {
  const password = usePassword();
  return (
    <div class="stack-sm">
      <SectionHead title="Appearance" tip="Light or dark, on this device. System follows your device." />
      <ThemeSeg />
      <SectionHead title="Planda" tip="Planda is open source. Help, the code and the issue tracker are on GitHub." />
      <Group>
        {LINKS.map((f) => (
          <a key={f.href} class="frow link-row" href={f.href} target="_blank" rel="noopener">
            <span>{f.label}</span>
            <Icon name={f.icon} size={20} />
          </a>
        ))}
        {password && (
          <button type="button" class="frow link-row" onClick={signOut}>
            <span>Sign out</span>
            <Icon name="lock" size={20} />
          </button>
        )}
      </Group>
      <p class="group-note app-version">Planda {__PLANDA_VERSION__}</p>
    </div>
  );
}
