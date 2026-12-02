import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { useBrand } from "./brand";
import { trapFocus } from "../scripts/focus";

/* ---------- icons: Material Symbols Rounded ---------- */

export function Icon({ name, size = 22, fill = false, class: cls = "" }: { name: string; size?: number; fill?: boolean; class?: string }) {
  return (
    // The glyph comes from CSS (`data-icon`), not text: screen readers, copy and search
    // never pick up icon names ("check", "today") as words.
    <span
      class={`ms ${cls}`}
      aria-hidden="true"
      data-icon={name}
      style={{ fontSize: `${size}px`, fontVariationSettings: `'FILL' ${fill ? 1 : 0}` }}
    />
  );
}

/** The app's small logo (its icon). */
export function Logo({ size = 26 }: { size?: number }) {
  const brand = useBrand();
  return <img src={brand.logo} alt="" width={size} height={size} class="logo" style={{ borderRadius: `${Math.round(size * 0.24)}px` }} />;
}

/** "Gift" + a gradient "Gopher", from the app's brand. */
export function Wordmark() {
  const [first, second] = useBrand().wordmark;
  return (
    <span class="wordmark">
      {first}
      <span class="brand-word">{second}</span>
    </span>
  );
}

/* ---------- small pieces ---------- */

export function Seg<T extends string>({
  value,
  options,
  onChange,
  small,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
  small?: boolean;
}) {
  return (
    <div class={`seg${small ? " small" : ""}`} role="tablist">
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={o.id === value} class={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Pills<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div class="pills">
      {options.map((o) => (
        <button key={o.id} type="button" class={`pill${o.id === value ? " on" : ""}`} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * How settings explain themselves, in every app (and like My account): 'tip' puts each
 * section's explanation behind an (i) after its title; 'text' shows it under the title.
 * Change it here and every app follows.
 */
export const EXPLAINERS: 'tip' | 'text' = 'tip';

/** An (i) that shows `text` on hover, focus or tap. */
export function InfoTip({ text, label = 'More about this' }: { text: string; label?: string }) {
  return (
    <button type="button" class="info-tip" aria-label={`${label}: ${text}`} data-tip={text}>
      i
    </button>
  );
}

export function SectionHead({
  title,
  aside,
  action,
  tip,
}: {
  title: string;
  aside?: ComponentChildren;
  action?: { label: string; onClick: () => void };
  /** What this section is for: an (i) after the title, or a line under it (EXPLAINERS). */
  tip?: string;
}) {
  return (
    <div class={`section-head${tip && EXPLAINERS === 'text' ? ' has-note' : ''}`}>
      <h2>
        {title}
        {tip && EXPLAINERS === 'tip' && <InfoTip text={tip} label={title} />}
      </h2>
      {tip && EXPLAINERS === 'text' && <p class="group-note section-note">{tip}</p>}
      {action ? (
        <button type="button" class="link" onClick={action.onClick}>
          {action.label}
        </button>
      ) : (
        aside && <span class="aside">{aside}</span>
      )}
    </div>
  );
}

export function Bar({ value, color, height = 6 }: { value: number; color?: string; height?: number }) {
  const width = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100;
  return (
    <div class="bar" style={{ height: `${height}px` }}>
      <span style={{ width: `${width}%`, background: color }} />
    </div>
  );
}

export function Empty({ children }: { children: ComponentChildren }) {
  return <div class="empty">{children}</div>;
}

/* ---------- bottom sheet ---------- */

export function Sheet({
  title,
  onClose,
  onSave,
  canSave = true,
  onDelete,
  deleteLabel = "Delete",
  deleteConfirm = "Delete this for good?",
  saveLabel = "Save",
  top,
  animate = true,
  children,
}: {
  title: string;
  onClose: () => void;
  onSave?: () => void;
  canSave?: boolean;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteConfirm?: string;
  saveLabel?: string;
  top?: ComponentChildren;
  animate?: boolean;
  children: ComponentChildren;
}) {
  const [closing, setClosing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // What had the focus when it opened, read before a field inside can take it (autoFocus).
  const opener = useRef(typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null).current;
  const titleId = useRef(`sheet-${Math.random().toString(36).slice(2, 9)}`).current;
  const close = () => {
    setClosing(true);
    window.setTimeout(onClose, 180);
  };

  useEffect(() => {
    document.body.classList.add("sheet-open");
    // Tab stays in the sheet, the page behind is inert, and focus goes back after.
    const release = box.current ? trapFocus(box.current, null, opener) : () => {};
    const onKey = (e: KeyboardEvent) => {
      // Only the sheet on top closes (a sheet can open another).
      if (e.key === "Escape" && box.current && !box.current.closest("[inert]") && box.current.contains(document.activeElement)) close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("sheet-open");
      window.removeEventListener("keydown", onKey);
      release();
    };
  }, []);

  return createPortal(
    <div class={`sheet-layer${closing ? " closing" : ""}${animate ? "" : " still"}`}>
      <div class="sheet-scrim" onClick={close} />
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box}>
        <div class="sheet-head">
          <div class="grabber" />
          <div class="sheet-bar">
            <button type="button" class="link plain" onClick={close}>
              Cancel
            </button>
            <strong id={titleId}>{title}</strong>
            {onSave ? (
              <button type="button" class="link strong" disabled={!canSave} onClick={onSave}>
                {saveLabel}
              </button>
            ) : (
              <span />
            )}
          </div>
        </div>
        <div class="sheet-body">
          {top}
          {children}
          {onDelete && (
            <button
              type="button"
              class="group delete"
              onClick={() => {
                if (confirm(deleteConfirm)) onDelete();
              }}
            >
              {deleteLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- grouped form rows ---------- */

export function Group({ children, label, note }: { children: ComponentChildren; label?: string; note?: ComponentChildren }) {
  return (
    <div class="group-wrap">
      {label && <div class="group-label">{label}</div>}
      <div class="group">{children}</div>
      {note && <div class="group-note">{note}</div>}
    </div>
  );
}

export function Row({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="frow">
      <span class="frow-label">{label}</span>
      {children}
    </label>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
  numeric,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  numeric?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, []);
  return (
    <Row label={label}>
      <input
        ref={ref}
        type="text"
        value={value}
        placeholder={placeholder}
        inputMode={numeric ? "numeric" : undefined}
        autoComplete="off"
        onInput={(e) => onChange(e.currentTarget.value)}
      />
    </Row>
  );
}

/**
 * Keeps your keystrokes (so "12." survives) while handing the parent a clean
 * number. `prefix`/`suffix` sit inside the right-aligned input.
 */
export function NumberField({
  label,
  value,
  onChange,
  prefix = "",
  suffix = "",
  placeholder,
  integer,
  autoFocus,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  integer?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <Row label={label}>
      <NumberInput value={value} onChange={onChange} prefix={prefix} suffix={suffix} placeholder={placeholder} integer={integer} autoFocus={autoFocus} />
    </Row>
  );
}

export function NumberInput({
  value,
  onChange,
  prefix = "",
  suffix = "",
  placeholder,
  integer,
  autoFocus,
  class: cls,
}: {
  value: number;
  onChange: (value: number) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  integer?: boolean;
  autoFocus?: boolean;
  class?: string;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, []);
  // Follow outside changes (e.g. the $/% toggle converting the value).
  useEffect(() => {
    if ((parseFloat(text) || 0) !== value) setText(value ? String(value) : "");
  }, [value]);
  return (
    <span class={`num-input ${cls ?? ""}`}>
      {prefix && text && <span class="affix">{prefix}</span>}
      <input
        ref={ref}
        type="text"
        inputMode={integer ? "numeric" : "decimal"}
        value={text}
        placeholder={placeholder ?? `${prefix}0${suffix}`}
        autoComplete="off"
        onInput={(e) => {
          // Digits only, and at most one decimal point ("1.2.3" would otherwise read as 1.2).
          const digits = e.currentTarget.value.replace(integer ? /[^0-9]/g : /[^0-9.]/g, "");
          const dot = digits.indexOf(".");
          const raw = dot < 0 ? digits : digits.slice(0, dot + 1) + digits.slice(dot + 1).replace(/\./g, "");
          if (raw !== e.currentTarget.value) e.currentTarget.value = raw;
          setText(raw);
          const parsed = parseFloat(raw);
          onChange(Number.isFinite(parsed) ? parsed : 0);
        }}
      />
      {suffix && text && <span class="affix">{suffix}</span>}
    </span>
  );
}

export const MoneyField = (props: { label: string; value: number; onChange: (v: number) => void; placeholder?: string; autoFocus?: boolean }) => (
  <NumberField {...props} prefix="$" />
);

/** A click anywhere on a date or time input opens its picker, not just on its little icon. */
export const openPicker = (e: Event) => {
  try {
    (e.currentTarget as HTMLInputElement).showPicker?.();
  } catch {
    // Not allowed here (or already open): the browser's own way still works.
  }
};

export function DateField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Row label={label}>
      <input type="date" value={value} onClick={openPicker} onInput={(e) => onChange(e.currentTarget.value)} />
    </Row>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <Row label={label}>
      <select
        value={String(value)}
        onChange={(e) => {
          const picked = options.find((o) => String(o.id) === e.currentTarget.value);
          if (picked) onChange(picked.id);
        }}
      >
        {options.map((o) => (
          <option key={String(o.id)} value={String(o.id)}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} class={`switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function ToggleField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div class="frow">
      <span class="frow-label">{label}</span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function SegField<T extends string>(props: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="group-wrap">
      <div class="group-label">{props.label}</div>
      <Seg value={props.value} options={props.options} onChange={props.onChange} />
    </div>
  );
}

/* ---------- charts ---------- */

/** Vertical bars with the value on top; the tallest bar gets the warm gradient. */
export function BarChart({ bars, format }: { bars: { label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div class="barchart" role="img" aria-label={bars.map((b) => `${b.label} ${format(b.value)}`).join(", ")}>
      {bars.map((b, i) => (
        <div key={b.label + i} class="barchart-col" title={`${b.label}: ${format(b.value)}`}>
          <span class="barchart-val">{format(b.value)}</span>
          <span class={`barchart-bar${b.value === max && b.value > 0 ? " peak" : ""}`} style={{ height: `${Math.max(4, (b.value / max) * 100)}%` }} />
          <span class={`barchart-label${i === 0 ? " now" : ""}`}>{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * An area + line chart in a 320-wide viewBox. Touch or hover to read the value
 * at any point.
 */
export function AreaChart({
  values,
  height = 110,
  id,
  stops,
  fill,
  format,
  labelFor,
}: {
  values: number[];
  height?: number;
  id: string;
  stops: string[];
  fill: string;
  format: (v: number) => string;
  labelFor: (index: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const max = Math.max(1, ...values);
  const top = 8;
  const pts = values.map((v, i) => [values.length > 1 ? (i / (values.length - 1)) * 320 : 0, height - 2 - (v / max) * (height - top)] as const);
  const line = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" L")}`;
  const area = `${line} L320,${height} L0,${height} Z`;

  const track = (e: PointerEvent) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || values.length < 2) return;
    const x = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    setHover(Math.round(x * (values.length - 1)));
  };

  const hp = hover === null ? null : pts[hover];
  return (
    <div class="area" onPointerMove={track} onPointerDown={track} onPointerLeave={() => setHover(null)}>
      <svg ref={svgRef} viewBox={`0 0 320 ${height}`} preserveAspectRatio="none" style={{ height: `${height}px` }}>
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color={fill} stop-opacity=".3" />
            <stop offset="1" stop-color={fill} stop-opacity="0" />
          </linearGradient>
          <linearGradient id={`${id}-line`} x1="0" y1="0" x2="1" y2="0">
            {stops.map((c, i) => (
              <stop key={c + i} offset={stops.length > 1 ? i / (stops.length - 1) : 0} stop-color={c} />
            ))}
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${id}-fill)`} />
        <path d={line} fill="none" stroke={`url(#${id}-line)`} stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
        {hp && <line x1={hp[0]} x2={hp[0]} y1="0" y2={height} stroke="var(--ink3)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3" />}
      </svg>
      {hp && hover !== null && (
        <>
          <span class="area-dot" style={{ left: `${(hp[0] / 320) * 100}%`, top: `${hp[1]}px` }} />
          <span class="area-tip" style={{ left: `${Math.min(80, Math.max(20, (hp[0] / 320) * 100))}%` }}>
            <strong>{format(values[hover])}</strong> {labelFor(hover)}
          </span>
        </>
      )}
    </div>
  );
}

/** Conic donut with a 2px surface gap between segments. */
export function Donut({ segments, children }: { segments: { value: number; color: string }[]; children?: ComponentChildren }) {
  const total = segments.reduce((t, s) => t + Math.max(0, s.value), 0) || 1;
  let acc = 0;
  const stops: string[] = [];
  for (const s of segments) {
    if (s.value <= 0) continue;
    const a0 = (acc / total) * 360;
    const a1 = ((acc + s.value) / total) * 360;
    stops.push(`${s.color} ${a0 + 0.8}deg ${a1 - 0.8}deg`, `var(--card) ${a1 - 0.8}deg ${a1}deg`);
    acc += s.value;
  }
  return (
    <div class="donut">
      <div class="donut-ring" style={{ background: stops.length ? `conic-gradient(${stops.join(",")})` : "var(--track)" }} />
      <div class="donut-center">{children}</div>
    </div>
  );
}
