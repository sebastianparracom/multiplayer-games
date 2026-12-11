import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Field, LangToggle, Logo } from '../../components/ui';
import { errorCode, patch, post } from '../../lib/api';
import { useAuth, type Me } from '../../lib/auth';
import { errorKey } from '../../i18n';

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/app';
}

function AuthShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="hidden flex-col justify-between border-r border-line bg-panel p-12 lg:flex">
        <Logo className="text-3xl" />
        <div className="flex flex-col gap-6">
          <h1 className="display text-7xl">{t('auth.welcome')}</h1>
          <p className="max-w-md text-xl text-muted">{t('auth.welcomeSub')}</p>
        </div>
        <p className="eyebrow">{t('app.tagline')}</p>
      </section>
      <section className="flex flex-col p-6 sm:p-12">
        <div className="flex items-center justify-between">
          <Logo className="text-2xl lg:invisible" />
          <LangToggle />
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 py-10">{children}</div>
      </section>
    </main>
  );
}

export function LoginPage() {
  const { t } = useTranslation();
  const { me, setMe } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));

  if (me) return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMe(await post<Me>('/api/auth/login', { email, password }));
      navigate(next, { replace: true });
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="display text-5xl">{t('auth.signIn')}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('auth.email')} htmlFor="email">
          <input id="email" type="email" autoComplete="email" required className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('auth.password')} htmlFor="password">
          <input id="password" type="password" autoComplete="current-password" required className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={busy} className="min-h-12">
          {t('auth.signIn')}
        </Button>
      </form>
      <p className="text-sm text-muted">{t('auth.forgot')}</p>
      <p className="text-muted">
        {t('auth.noAccount')}{' '}
        <Link to={`/app/register${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-bold text-accent underline">
          {t('auth.signUp')}
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ organizationName: '', name: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to="/app" replace />;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.password.length < 8) return setError(t('auth.passwordHint'));
    setBusy(true);
    setError(null);
    try {
      const created = await post<Me>('/api/auth/register', form);
      // Keep the language they picked on this page.
      const locale = i18n.language === 'es' ? 'es' : 'en';
      setMe({ ...created, user: { ...created.user, locale } });
      void patch('/api/auth/me', { locale }).catch(() => {});
      navigate('/app', { replace: true });
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="display text-5xl">{t('auth.signUp')}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('auth.organization')} htmlFor="org">
          <input id="org" autoComplete="organization" required minLength={2} className="field" value={form.organizationName} onChange={set('organizationName')} />
        </Field>
        <Field label={t('auth.name')} htmlFor="name">
          <input id="name" autoComplete="name" required className="field" value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('auth.email')} htmlFor="email">
          <input id="email" type="email" autoComplete="email" required className="field" value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('auth.password')} htmlFor="password" hint={t('auth.passwordHint')}>
          <input id="password" type="password" autoComplete="new-password" required minLength={8} className="field" value={form.password} onChange={set('password')} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={busy} className="min-h-12">
          {t('auth.signUp')}
        </Button>
      </form>
      <p className="text-muted">
        {t('auth.haveAccount')}{' '}
        <Link to="/app/login" className="font-bold text-accent underline">
          {t('auth.signIn')}
        </Link>
      </p>
    </AuthShell>
  );
}
