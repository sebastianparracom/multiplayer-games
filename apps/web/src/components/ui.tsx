import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { setLang, type Lang } from '../i18n';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-ink border-2 border-accent hover:bg-accent-soft hover:border-accent-soft disabled:opacity-40',
  outline: 'bg-transparent text-fg border-2 border-fg hover:bg-fg hover:text-ink disabled:opacity-40',
  ghost: 'bg-transparent text-muted border-2 border-transparent hover:text-fg disabled:opacity-40',
  danger: 'bg-transparent text-live border-2 border-live hover:bg-live hover:text-ink disabled:opacity-40',
};

export function Button({
  variant = 'primary',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex min-h-11 items-center justify-center gap-2 px-5 font-extrabold uppercase tracking-wide transition-colors ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Logo({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex items-center gap-2 font-extrabold uppercase tracking-tight ${className}`}>
      <span aria-hidden="true" className="inline-block size-[0.6em] rounded-full bg-accent" />
      {t('app.name')}
    </span>
  );
}

export function LangToggle({ onChange, className = '' }: { onChange?: (lang: Lang) => void; className?: string }) {
  const { t, i18n } = useTranslation();
  const current = i18n.language as Lang;
  const pick = (lang: Lang) => (onChange ? onChange(lang) : setLang(lang));
  return (
    <div role="group" aria-label={t('lang.label')} className={`flex border border-line-strong ${className}`}>
      {(['en', 'es'] as const).map((lang) => (
        <button
          key={lang}
          type="button"
          aria-pressed={current === lang}
          onClick={() => pick(lang)}
          className={`min-h-11 min-w-11 px-2 text-sm font-bold ${current === lang ? 'bg-fg text-ink' : 'text-muted hover:text-fg'}`}
        >
          {t(`lang.${lang}`)}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="eyebrow">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-sm text-muted">{hint}</p>}
      {error && (
        <p role="alert" className="text-sm font-semibold text-live">
          {error}
        </p>
      )}
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="border-l-4 border-live bg-panel px-3 py-2 text-sm font-semibold text-live">
      {children}
    </p>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex items-center gap-3 text-muted">
      <span aria-hidden="true" className="inline-block size-4 animate-spin rounded-full border-2 border-muted border-t-accent" />
      <span>{label ?? t('common.loading')}</span>
    </div>
  );
}

export function FullScreenMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <Logo className="text-2xl" />
      <h1 className="display text-4xl">{title}</h1>
      {children}
    </main>
  );
}

/** Letter badge for answer options (A–F). */
export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
