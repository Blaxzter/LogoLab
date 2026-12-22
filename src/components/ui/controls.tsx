import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Ban, ChevronDown, Info } from './icons'
import { isValidHex, normalizeHex, SWATCHES } from '../../lib/colorUtils'
import { Tooltip } from './Tooltip'

/* ------------------------------------------------------------------ Field */

/**
 * The id of the enclosing Field's label. Controls name themselves by it, so a
 * slider inside `<Field label="Padding">` is read out as "Padding".
 */
const FieldLabel = createContext<string | undefined>(undefined)

export function Field({
  label,
  hint,
  right,
  onInfo,
  children,
}: {
  label: string
  hint?: string
  right?: ReactNode
  /** When set, renders an (i) button after the label that opens an info dialog. */
  onInfo?: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <FieldLabel.Provider value={id}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <span id={id} className="field-label">
              {label}
            </span>
            {onInfo && (
              <Tooltip label={`What does ${label} do?`}>
                <button
                  type="button"
                  onClick={onInfo}
                  aria-label={`What does ${label} do?`}
                  className="-m-1 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted transition-colors hover:text-accent"
                >
                  <Info size={13} />
                </button>
              </Tooltip>
            )}
          </span>
          {right}
        </div>
        {children}
        {hint && <p className="text-xs text-muted leading-snug">{hint}</p>}
      </div>
    </FieldLabel.Provider>
  )
}

/* ------------------------------------------------------------- Collapsible */

/**
 * A titled disclosure section. Collapsed by default; when collapsed it can show
 * a one-line `summary` of the current values so the panel stays glanceable.
 */
export function Collapsible({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: string
  summary?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="rounded-lg border border-line">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-ink">{title}</span>
          {summary && !open && <span className="truncate text-[11px] text-muted">{summary}</span>}
        </span>
        <ChevronDown size={16} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="flex flex-col gap-5 border-t border-line px-3 py-4">{children}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ Slider */

export function Slider({
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
  format,
  dead,
  ariaLabel,
}: {
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (v: number) => void
  format?: (v: number) => string
  /**
   * Sub-ranges (in value units) where this control can't produce a usable
   * result, drawn as struck-out track. The handle is not clamped out of them:
   * the estimate behind them can be wrong on unusual art, so the value must
   * stay reachable.
   */
  dead?: { from: number; to: number }[]
  /** The name, where there is no Field around it to take one from. */
  ariaLabel?: string
}) {
  const field = useContext(FieldLabel)
  const display = format ? format(value) : `${value}${unit}`
  const span = max - min || 1
  const pct = (v: number) => `${(((v - min) / span) * 100).toFixed(2)}%`
  // Painted under the native track: the dead spans in a muted warn tint.
  const trackStyle =
    dead && dead.length
      ? {
          backgroundImage: dead
            .map(
              (d) =>
                `linear-gradient(to right, transparent ${pct(d.from)}, var(--slider-dead) ${pct(
                  d.from,
                )}, var(--slider-dead) ${pct(d.to)}, transparent ${pct(d.to)})`,
            )
            .join(', '),
        }
      : undefined
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={trackStyle}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : field}
        aria-valuetext={display}
        className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-control"
      />
      <span className="w-12 shrink-0 text-right font-mono text-xs tabular-nums text-ink-2">{display}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ Toggle */

export function Toggle({
  checked,
  onChange,
  label,
  ariaLabel,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  /** Drawn beside the switch. Leave it out in a Field's `right`: the Field names it. */
  label?: string
  ariaLabel?: string
}) {
  const field = useContext(FieldLabel)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={label || ariaLabel ? undefined : field}
      onClick={() => onChange(!checked)}
      className="group flex items-center gap-2.5"
    >
      <span
        className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-control'
        }`}
      >
        <span
          className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
      {label && <span className="text-left text-sm text-ink">{label}</span>}
    </button>
  )
}

/* -------------------------------------------------------- SegmentedControl */

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  /** `ariaLabel` names an option whose label is an icon, or whose text can hide; default the title. */
  options: { value: T; label: ReactNode; title?: string; ariaLabel?: string }[]
  onChange: (v: T) => void
  /** Names the group, where there is no Field around it to take a name from. */
  ariaLabel?: string
}) {
  const field = useContext(FieldLabel)
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : field}
      className="flex rounded-lg bg-surface-3 p-0.5"
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <Tooltip key={opt.value} label={opt.title ?? ''}>
            <button
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              aria-label={opt.ariaLabel ?? (typeof opt.label === 'string' ? undefined : opt.title)}
              className={`flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] px-2 text-xs font-medium transition-all ${
                active ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink-2'
              }`}
            >
              {opt.label}
            </button>
          </Tooltip>
        )
      })}
    </div>
  )
}

/* --------------------------------------------------------------- ColorField */

export function ColorField({
  value,
  onChange,
  allowTransparent = false,
}: {
  value: string
  onChange: (v: string) => void
  allowTransparent?: boolean
}) {
  const field = useContext(FieldLabel)
  const [text, setText] = useState(value)
  const transparent = value === 'transparent'

  useEffect(() => {
    setText(value)
  }, [value])

  const commit = (raw: string) => {
    const norm = normalizeHex(raw)
    if (norm) onChange(norm)
    else setText(value)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <label className="relative h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-control shadow-xs has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
          <span
            className={`block h-full w-full ${transparent ? 'checkerboard' : ''}`}
            style={transparent ? undefined : { backgroundColor: value }}
          />
          <input
            type="color"
            value={transparent ? '#ffffff' : (normalizeHex(value) ?? '#ffffff')}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label="Pick color"
          />
        </label>
        <input
          className="input font-mono text-xs"
          aria-labelledby={field}
          value={transparent ? 'transparent' : text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          spellCheck={false}
        />
        {allowTransparent && (
          <Tooltip label="Transparent">
            <button
              type="button"
              aria-label="Transparent"
              aria-pressed={transparent}
              onClick={() => onChange(transparent ? '#ffffff' : 'transparent')}
              className={`btn ${transparent ? 'btn-primary' : 'btn-secondary'} h-9 px-2.5`}
            >
              <Ban size={14} />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {SWATCHES.map((c) => (
          <Tooltip key={c} label={c}>
            <button
              type="button"
              aria-label={c}
              aria-pressed={normalizeHex(value) === c}
              onClick={() => onChange(c)}
              className={`forced-color-adjust-none h-5 w-5 rounded-md border transition-transform hover:scale-110 ${
                normalizeHex(value) === c ? 'border-accent ring-2 ring-accent-soft' : 'border-line'
              }`}
              style={{ backgroundColor: c }}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  )
}

/* --------------------------------------------------------------- TextField */

export function TextField({
  value,
  onChange,
  placeholder,
  maxLength,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  maxLength?: number
}) {
  const field = useContext(FieldLabel)
  return (
    <input
      className="input"
      aria-labelledby={field}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/* small helper so callers can validate before committing custom hex */
export { isValidHex }

/* Tiny mount-once helper used by panels for entrance animation timing. */
export function useMounted() {
  const ref = useRef(false)
  useEffect(() => {
    ref.current = true
  }, [])
  return ref.current
}
