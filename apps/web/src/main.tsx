import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Outlet } from 'react-router';
import './styles.css';
import './i18n';
import { AuthProvider } from './lib/auth';
import { FullScreenMessage, Spinner } from './components/ui';
import i18n from './i18n';

// The player screen loads first and alone; admin and host code are split off.
import PlayPage from './routes/PlayPage';
const HostPage = lazy(() => import('./routes/HostPage'));
const AppLayout = lazy(() => import('./routes/app/AppLayout'));
const LoginPage = lazy(() => import('./routes/app/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./routes/app/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ActivitiesPage = lazy(() => import('./routes/app/ActivitiesPage'));
const EditActivityPage = lazy(() => import('./routes/app/EditActivityPage'));
const SessionsPage = lazy(() => import('./routes/app/SessionsPages').then((m) => ({ default: m.SessionsPage })));
const SessionDetailPage = lazy(() => import('./routes/app/SessionsPages').then((m) => ({ default: m.SessionDetailPage })));
const AccountPage = lazy(() => import('./routes/app/AccountPages').then((m) => ({ default: m.AccountPage })));
const PlatformPage = lazy(() => import('./routes/app/AccountPages').then((m) => ({ default: m.PlatformPage })));

function Loading() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Spinner />
    </div>
  );
}

/** Admin and host routes need the signed-in user; the player route does not. */
function WithAuth() {
  return (
    <AuthProvider>
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </AuthProvider>
  );
}

function NotFound() {
  return <FullScreenMessage title={i18n.t('errors.not_found')} />;
}

const router = createBrowserRouter([
  { path: '/', element: <PlayPage /> },
  {
    element: <WithAuth />,
    children: [
      { path: '/host/:sessionId', element: <HostPage /> },
      { path: '/app/login', element: <LoginPage /> },
      { path: '/app/register', element: <RegisterPage /> },
      {
        path: '/app',
        element: <AppLayout />,
        children: [
          { index: true, element: <ActivitiesPage /> },
          { path: 'activities/:id', element: <EditActivityPage /> },
          { path: 'sessions', element: <SessionsPage /> },
          { path: 'sessions/:id', element: <SessionDetailPage /> },
          { path: 'account', element: <AccountPage /> },
          { path: 'platform', element: <PlatformPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
