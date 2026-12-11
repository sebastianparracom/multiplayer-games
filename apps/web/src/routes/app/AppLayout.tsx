import { NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LangToggle, Logo, Spinner } from '../../components/ui';
import { useAuth } from '../../lib/auth';

export default function AppLayout() {
  const { t } = useTranslation();
  const { me, loading, logout, changeLang } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  }
  if (!me) return <Navigate to={`/app/login?next=${encodeURIComponent(location.pathname)}`} replace />;

  const link = ({ isActive }: { isActive: boolean }) =>
    `inline-flex min-h-11 items-center border-b-2 px-1 font-bold uppercase tracking-wide ${isActive ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg'}`;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-6 py-3">
          <NavLink to="/app" end aria-label={t('nav.activities')}>
            <Logo className="text-2xl" />
          </NavLink>
          <nav className="flex flex-1 flex-wrap gap-6 text-sm">
            <NavLink to="/app" end className={link}>
              {t('nav.activities')}
            </NavLink>
            <NavLink to="/app/sessions" className={link}>
              {t('nav.sessions')}
            </NavLink>
            {me.user.isSuperadmin && (
              <NavLink to="/app/platform" className={link}>
                {t('nav.platform')}
              </NavLink>
            )}
          </nav>
          <div className="flex items-center gap-3">
            <LangToggle onChange={changeLang} />
            <NavLink to="/app/account" className={link}>
              <span className="max-w-40 truncate normal-case">{me.organization.name}</span>
            </NavLink>
            <button type="button" onClick={() => void logout()} className="min-h-11 px-2 text-sm font-bold uppercase text-muted hover:text-fg">
              {t('auth.signOut')}
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
