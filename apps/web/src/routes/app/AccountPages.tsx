import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Field, Spinner } from '../../components/ui';
import { errorCode, get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { errorKey } from '../../i18n';

export function AccountPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    if (next.length < 8) return setError(t('auth.passwordHint'));
    try {
      await post('/api/auth/password', { currentPassword: current, newPassword: next });
      setMsg(t('account.passwordChanged'));
      setCurrent('');
      setNext('');
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  return (
    <div className="flex max-w-xl flex-col gap-8">
      <h1 className="display text-5xl">{t('account.title')}</h1>
      <dl className="grid grid-cols-[10rem_1fr] gap-y-2">
        <dt className="eyebrow">{t('account.organization')}</dt>
        <dd className="font-bold">{me?.organization.name}</dd>
        <dt className="eyebrow">{t('auth.name')}</dt>
        <dd>{me?.user.name}</dd>
        <dt className="eyebrow">{t('auth.email')}</dt>
        <dd>{me?.user.email}</dd>
      </dl>
      <form onSubmit={submit} className="flex flex-col gap-4 border border-line bg-panel p-6">
        <h2 className="display text-2xl">{t('account.changePassword')}</h2>
        <Field label={t('account.currentPassword')} htmlFor="cur">
          <input id="cur" type="password" autoComplete="current-password" className="field" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label={t('account.newPassword')} htmlFor="new" hint={t('auth.passwordHint')}>
          <input id="new" type="password" autoComplete="new-password" className="field" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
        {msg && <p role="status" className="font-bold text-accent">{msg}</p>}
        <Button type="submit" className="self-start">{t('common.save')}</Button>
      </form>
    </div>
  );
}

interface OrgRow {
  id: string;
  name: string;
  createdAt: string;
  users: number;
  activities: number;
  sessions: number;
  owners: { email: string; name: string }[];
}

export function PlatformPage() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const [orgs, setOrgs] = useState<OrgRow[] | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!me?.user.isSuperadmin) return;
    get<{ organizations: OrgRow[] }>('/api/admin/organizations')
      .then((r) => setOrgs(r.organizations))
      .catch((err) => setError(t(errorKey(errorCode(err)))));
  }, [me, t]);

  if (!me?.user.isSuperadmin) return <Navigate to="/app" replace />;
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });

  const reset = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    try {
      await post('/api/admin/reset-password', { email, password });
      setMsg(t('platform.resetDone'));
      setPassword('');
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  return (
    <div className="flex flex-col gap-10">
      <h1 className="display text-5xl">{t('platform.title')}</h1>
      <section className="flex flex-col gap-4">
        <h2 className="display text-2xl">{t('platform.organizations')}</h2>
        {orgs === null ? (
          <Spinner />
        ) : (
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[48rem] text-left">
              <thead className="border-b border-line bg-panel">
                <tr>
                  <th scope="col" className="eyebrow p-3">{t('platform.organizations')}</th>
                  <th scope="col" className="eyebrow p-3">{t('platform.owners')}</th>
                  <th scope="col" className="eyebrow p-3 text-right">{t('platform.users')}</th>
                  <th scope="col" className="eyebrow p-3 text-right">{t('platform.activities')}</th>
                  <th scope="col" className="eyebrow p-3 text-right">{t('platform.games')}</th>
                  <th scope="col" className="eyebrow p-3">{t('platform.created')}</th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id} className="border-b border-line last:border-b-0">
                    <td className="p-3 font-bold">{o.name}</td>
                    <td className="p-3 text-sm text-muted">{o.owners.map((w) => w.email).join(', ')}</td>
                    <td className="num p-3 text-right">{o.users}</td>
                    <td className="num p-3 text-right">{o.activities}</td>
                    <td className="num p-3 text-right">{o.sessions}</td>
                    <td className="num p-3 text-muted">{fmt.format(new Date(o.createdAt))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <form onSubmit={reset} className="flex max-w-xl flex-col gap-4 border border-line bg-panel p-6">
        <h2 className="display text-2xl">{t('platform.resetPassword')}</h2>
        <Field label={t('auth.email')} htmlFor="reset-email">
          <input id="reset-email" type="email" className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('account.newPassword')} htmlFor="reset-pass" hint={t('auth.passwordHint')}>
          <input id="reset-pass" type="text" autoComplete="off" className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
        {msg && <p role="status" className="font-bold text-accent">{msg}</p>}
        <Button type="submit" className="self-start" disabled={!email || password.length < 8}>{t('common.save')}</Button>
      </form>
    </div>
  );
}
