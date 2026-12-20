import { ReactNode, useId } from 'react';
import { Icon } from './Icon';
import { navigate } from '../core/nav';

export type Tone = 'visual' | 'hearing' | 'movement' | 'touch' | 'neutral';

export function Screen({ title, subtitle, tone = 'neutral', icon, children, actions }: {
  title: string; subtitle?: string; tone?: Tone; icon?: string; children: ReactNode; actions?: ReactNode;
}) {
  return (
    <main className={`screen tone-${tone}`} aria-labelledby="screen-title">
      <header className="screen-head">
        <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : navigate('/'))} aria-label="Back">
          <Icon name="back" />
        </button>
        <div className="screen-head-text">
          <h1 id="screen-title" tabIndex={-1}>{icon && <span className="title-icon"><Icon name={icon} size={20} /></span>}{title}</h1>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="stack">{children}</div>
    </main>
  );
}

export function Card({ children, className = '', tone }: { children: ReactNode; className?: string; tone?: Tone }) {
  return <section className={`card ${tone ? `card-${tone}` : ''} ${className}`}>{children}</section>;
}

export function Button({ children, onClick, kind = 'secondary', icon, disabled, big, type = 'button', label, className = '' }: {
  children?: ReactNode; onClick?: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: string; disabled?: boolean; big?: boolean; type?: 'button' | 'submit'; label?: string; className?: string;
}) {
  return (
    <button type={type} className={`btn btn-${kind} ${big ? 'btn-big' : ''} ${className}`} onClick={onClick} disabled={disabled} aria-label={label}>
      {icon && <Icon name={icon} size={big ? 24 : 20} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <label className="row toggle" htmlFor={id}>
      <span className="row-text"><span className="row-label">{label}</span>{hint && <span className="row-hint">{hint}</span>}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  );
}

export function Slider({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  const id = useId();
  return (
    <div className="row slider">
      <label htmlFor={id} className="row-text"><span className="row-label">{label}</span></label>
      <output htmlFor={id} className="slider-value">{format ? format(value) : value}</output>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, value, onChange, placeholder, type = 'text', inputMode, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
  inputMode?: 'text' | 'tel' | 'decimal' | 'numeric' | 'email'; autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} value={value} placeholder={placeholder} inputMode={inputMode} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function More({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="more" open={open}>
      <summary><span>{title}</span><Icon name="chevron" size={18} /></summary>
      <div className="more-body">{children}</div>
    </details>
  );
}

export function Note({ children, kind = 'info' }: { children: ReactNode; kind?: 'info' | 'warn' }) {
  return (
    <p className={`note note-${kind}`}><Icon name={kind === 'warn' ? 'alert' : 'info'} size={18} /><span>{children}</span></p>
  );
}

export function Pill({ children, kind = 'neutral' }: { children: ReactNode; kind?: 'neutral' | 'live' | 'warn' | 'ok' }) {
  return <span className={`pill pill-${kind}`}>{children}</span>;
}

export function Big({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`big-readout ${className}`} aria-live="polite">{children}</p>;
}
