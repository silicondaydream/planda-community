import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ComponentChildren, HTMLAttributes, InputHTMLAttributes, LooseAnchorHTMLAttributes, LooseInputHTMLAttributes, LooseSelectHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'preact';

/*
 * Pass-through props: Preact 11's element types check roles against ARIA in HTML per
 * element and input type. The kit takes the "loose" shape (any attribute the element
 * has) and hands it on as is; the caller's own JSX is what gets checked.
 */
const asAnchor = (p: object) => p as AnchorHTMLAttributes<HTMLAnchorElement>;
const asInput = (p: object) => p as InputHTMLAttributes<HTMLInputElement>;
const asSelect = (p: object) => p as SelectHTMLAttributes<HTMLSelectElement>;
import { Icon } from './ui';

/**
 * The component kit: shadcn/ui's anatomy, variants and states in Planda's look
 * (our fonts, the app's palette from tokens.css and its theme.css, rounder corners,
 * soft shadows with a hairline, gradients). Styles are kit.css; every class is `ui-…`.
 * The reference page is /settings/components (admins).
 *
 * Use these for new work instead of a one-off class. The iOS-style grouped rows
 * (Group / Row / *Field in ui.tsx) stay for settings-like forms, and Sheet stays a
 * bottom sheet on phones: they're part of the look.
 */

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/* ---------- Button ---------- */

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

type ButtonOwn = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** An icon before the words (or the only thing, with size icon: give it a `label`). */
  icon?: string;
  /** An icon after the words ("arrow_forward"). */
  iconEnd?: string;
  /** For icon-only buttons: what it does, for screen readers. */
  label?: string;
  /** Busy: disabled, with a spinner in place of the icon. */
  loading?: boolean;
  class?: string;
  children?: ComponentChildren;
};

/** Classes for something that should look like a Button (a link, a label). */
export const buttonClass = (variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string) => cx('ui-btn', variant, size !== 'md' && size, extra);

function ButtonInner({ icon, iconEnd, loading, size, children }: Pick<ButtonOwn, 'icon' | 'iconEnd' | 'loading' | 'size' | 'children'>) {
  const s = size === 'sm' || size === 'icon-sm' ? 16 : size === 'lg' ? 20 : 18;
  return (
    <>
      {loading ? <span class="ui-spin" aria-hidden="true" /> : icon && <Icon name={icon} size={s} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={s} />}
    </>
  );
}

/** A button: primary (one per view), secondary, outline, ghost, destructive or link; sm, md, lg or icon. */
export function Button({ variant, size, icon, iconEnd, label, loading, class: extra, children, type = 'button', disabled, ...rest }: ButtonOwn & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'icon' | 'size' | 'label' | 'loading' | 'class'>) {
  return (
    <button type={type} class={buttonClass(variant, size, extra)} disabled={disabled || loading} aria-busy={loading || undefined} aria-label={label} {...rest}>
      <ButtonInner icon={icon} iconEnd={iconEnd} loading={loading} size={size}>
        {children}
      </ButtonInner>
    </button>
  );
}

/** A link that looks like a Button. */
export function ButtonLink({ variant, size, icon, iconEnd, label, class: extra, children, ...rest }: Omit<ButtonOwn, 'loading'> & Omit<LooseAnchorHTMLAttributes<HTMLAnchorElement>, 'icon' | 'size' | 'label' | 'class'>) {
  return (
    <a class={buttonClass(variant, size, extra)} aria-label={label} {...asAnchor(rest)}>
      <ButtonInner icon={icon} iconEnd={iconEnd} size={size}>
        {children}
      </ButtonInner>
    </a>
  );
}

/** A two-state button (a filter, a choice that stays on): pressed or not. */
export function Toggle({ pressed, onChange, icon, size = 'sm', class: extra, children }: { pressed: boolean; onChange: (on: boolean) => void; icon?: string; size?: 'sm' | 'md'; class?: string; children: ComponentChildren }) {
  return (
    <button type="button" class={cx('ui-toggle', size, pressed && 'on', extra)} aria-pressed={pressed} onClick={() => onChange(!pressed)}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

/* ---------- Badge ---------- */

export type BadgeVariant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive';

/** A small label: a status, a count, a tag. Not a button. */
export function Badge({ variant = 'default', icon, class: extra, children }: { variant?: BadgeVariant; icon?: string; class?: string; children: ComponentChildren }) {
  return (
    <span class={cx('ui-badge', variant !== 'default' && variant, extra)}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

/* ---------- Card ---------- */

type Box = { class?: string; children?: ComponentChildren };

/** A card: CardHeader (CardTitle, CardDescription, CardAction), CardContent, CardFooter. */
export const Card = ({ class: extra, children, ...rest }: Box & Omit<HTMLAttributes<HTMLElement>, 'class'>) => (
  <section class={cx('ui-card', extra)} {...rest}>
    {children}
  </section>
);
export const CardHeader = ({ class: extra, children }: Box) => <div class={cx('ui-card-header', extra)}>{children}</div>;
export const CardTitle = ({ class: extra, children, as: Tag = 'h3' }: Box & { as?: 'h2' | 'h3' | 'h4' | 'div' }) => <Tag class={cx('ui-card-title', extra)}>{children}</Tag>;
export const CardDescription = ({ class: extra, children }: Box) => <p class={cx('ui-card-desc', extra)}>{children}</p>;
/** Something at the header's corner: a badge, a menu, a small button. */
export const CardAction = ({ class: extra, children }: Box) => <div class={cx('ui-card-action', extra)}>{children}</div>;
export const CardContent = ({ class: extra, children }: Box) => <div class={cx('ui-card-content', extra)}>{children}</div>;
export const CardFooter = ({ class: extra, children }: Box) => <div class={cx('ui-card-footer', extra)}>{children}</div>;

/* ---------- fields: stacked (in cards and dialogs) ---------- */

/** A labeled field, stacked: label, the control (children), help or an error. */
export function Field({ label, help, error, children, class: extra }: { label: string; help?: ComponentChildren; error?: string; children: ComponentChildren; class?: string }) {
  return (
    <label class={cx('ui-field', error && 'invalid', extra)}>
      <span class="ui-label">{label}</span>
      {children}
      {error ? <span class="ui-help error">{error}</span> : help && <span class="ui-help">{help}</span>}
    </label>
  );
}

export const Input = ({ class: extra, ...rest }: Omit<LooseInputHTMLAttributes<HTMLInputElement>, 'class'> & { class?: string }) => <input class={cx('ui-input', extra)} {...asInput(rest)} />;
export const Textarea = ({ class: extra, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'class'> & { class?: string }) => <textarea class={cx('ui-input ui-textarea', extra)} {...rest} />;

/** A native select, styled, with a chevron. */
export function Select<T extends string>({ value, options, onChange, class: extra, ...rest }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; class?: string } & Omit<LooseSelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'class'>) {
  return (
    <span class={cx('ui-select', extra)}>
      <select class="ui-input" value={value} onChange={(e) => onChange(e.currentTarget.value as T)} {...asSelect(rest)}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="expand_more" size={18} />
    </span>
  );
}

/** A checkbox: square, or round (a to-do, a task). */
export function Checkbox({ checked, onChange, label, round, class: extra }: { checked: boolean; onChange: (on: boolean) => void; label: string; round?: boolean; class?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} class={cx('ui-check', round && 'round', checked && 'on', extra)} onClick={() => onChange(!checked)}>
      {checked && <Icon name="check" size={round ? 15 : 14} />}
    </button>
  );
}

/* ---------- list items ---------- */

/** Rows in a rounded list. */
export const List = ({ class: extra, children, label }: Box & { label?: string }) => (
  <div class={cx('ui-list', extra)} role="list" aria-label={label}>
    {children}
  </div>
);

/** One row: media (an icon tile, a check), title and description, and what's at the end. */
export function Item({ media, title, description, end, onClick, class: extra }: { media?: ComponentChildren; title: ComponentChildren; description?: ComponentChildren; end?: ComponentChildren; onClick?: () => void; class?: string }) {
  const body = (
    <>
      <span class="ui-item-content">
        <span class="ui-item-title">{title}</span>
        {description && <span class="ui-item-desc">{description}</span>}
      </span>
    </>
  );
  return (
    <div class={cx('ui-item', extra)} role="listitem">
      {media}
      {onClick ? (
        <button type="button" class="ui-item-main" onClick={onClick}>
          {body}
        </button>
      ) : (
        <span class="ui-item-main">{body}</span>
      )}
      {end && <span class="ui-item-end">{end}</span>}
    </div>
  );
}

/** A colored square with an icon, for a row or a card. */
export const IconTile = ({ icon, color, size = 34 }: { icon: string; color?: string; size?: number }) => (
  <span class="ui-tile" style={{ width: `${size}px`, height: `${size}px`, ...(color ? { background: color } : {}) }} aria-hidden="true">
    <Icon name={icon} size={Math.round(size * 0.53)} />
  </span>
);

/* ---------- feedback ---------- */

export type AlertVariant = 'info' | 'success' | 'warning' | 'destructive';
const ALERT_ICON: Record<AlertVariant, string> = { info: 'info', success: 'check_circle', warning: 'warning', destructive: 'error' };

/** A note in the page: a heads-up, a success, a problem. */
export function Alert({ variant = 'info', title, icon, children, class: extra }: { variant?: AlertVariant; title?: ComponentChildren; icon?: string; children?: ComponentChildren; class?: string }) {
  return (
    <div class={cx('ui-alert', variant, extra)} role={variant === 'destructive' ? 'alert' : 'status'}>
      <Icon name={icon ?? ALERT_ICON[variant]} size={18} />
      <span class="ui-alert-body">
        {title && <strong class="ui-alert-title">{title}</strong>}
        {children && <span class="ui-alert-text">{children}</span>}
      </span>
    </div>
  );
}

const AVATAR_COLORS = ['var(--c-orange), var(--c-red)', 'var(--c-teal), var(--c-blue)', 'var(--c-violet), var(--c-magenta)', 'var(--c-amber), var(--c-orange)', 'var(--c-cyan), var(--c-violet)'];
const hue = (name: string) => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_COLORS.length;
const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

/** Someone's initials on their color (the same color for a name every time). */
export const Avatar = ({ name, size = 32 }: { name: string; size?: number }) => (
  <span class="ui-avatar" title={name} style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.4)}px`, background: `linear-gradient(135deg, ${AVATAR_COLORS[hue(name)]})` }} aria-hidden="true">
    {initialsOf(name)}
  </span>
);

/** Several people, overlapping; a +n after `max`. */
export function Avatars({ names, max = 4, size = 30 }: { names: string[]; max?: number; size?: number }) {
  return (
    <span class="ui-avatars" role="img" aria-label={names.join(', ')}>
      {names.slice(0, max).map((n, i) => (
        <Avatar key={i} name={n} size={size} />
      ))}
      {names.length > max && (
        <span class="ui-avatar more" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true">
          +{names.length - max}
        </span>
      )}
    </span>
  );
}

/** A hint on hover or keyboard focus, above what it wraps. The words are also its accessible description. */
export function Tooltip({ text, children }: { text: string; children: ComponentChildren }) {
  return (
    <span class="ui-tip">
      {children}
      <span class="ui-tip-text" role="tooltip">
        {text}
      </span>
    </span>
  );
}

/** A placeholder while something loads. */
export const Skeleton = ({ width, height = 12, round, class: extra }: { width?: string; height?: number; round?: boolean; class?: string }) => (
  <span class={cx('ui-skeleton', round && 'round', extra)} style={{ width: width ?? (round ? `${height}px` : '100%'), height: `${height}px` }} aria-hidden="true" />
);

/** How far along, 0–1. */
export const Progress = ({ value, label, class: extra }: { value: number; label: string; class?: string }) => (
  <div class={cx('ui-progress', extra)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.max(0, Math.min(1, value)) * 100)}>
    <span style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
  </div>
);

/** A keyboard key: ⌘K. */
export const Kbd = ({ children }: { children: ComponentChildren }) => <kbd class="ui-kbd">{children}</kbd>;
