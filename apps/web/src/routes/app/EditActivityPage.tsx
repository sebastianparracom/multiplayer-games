import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Spinner } from '../../components/ui';
import { errorCode, get, put } from '../../lib/api';
import { errorKey } from '../../i18n';
import { games } from '../../games/registry';
import { useHost } from './ActivitiesPage';

interface Activity {
  id: string;
  title: string;
  gameType: string;
  config: unknown;
}

export default function EditActivityPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const host = useHost();
  const [activity, setActivity] = useState<Activity | null>(null);
  const [title, setTitle] = useState('');
  const [config, setConfig] = useState<unknown>(null);
  const [dirty, setDirtyState] = useState(false);
  // The blocker reads a ref: "save and host" navigates before React re-renders.
  const dirtyRef = useRef(false);
  const setDirty = (v: boolean) => {
    dirtyRef.current = v;
    setDirtyState(v);
  };
  const [mediaEnabled, setMediaEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [validator, setValidator] = useState<((c: unknown) => string[][]) | null>(null);

  useEffect(() => {
    Promise.all([get<{ activity: Activity }>(`/api/activities/${id}`), get<{ mediaEnabled: boolean }>('/api/config')])
      .then(async ([a, cfg]) => {
        setActivity(a.activity);
        setTitle(a.activity.title);
        setConfig(a.activity.config);
        setMediaEnabled(cfg.mediaEnabled);
        const ui = games[a.activity.gameType];
        if (ui) {
          const fn = await ui.validate();
          setValidator(() => fn);
        }
      })
      .catch((err) => setError(t(errorKey(errorCode(err)))));
  }, [id, t]);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(t('editor.leaveConfirm'))) blocker.proceed();
    else blocker.reset();
  }, [blocker, t]);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const problems = useMemo(() => (validator && config ? validator(config) : []), [validator, config]);

  if (error && !activity) return <ErrorText>{error}</ErrorText>;
  if (!activity || config === null) return <Spinner />;
  const ui = games[activity.gameType];
  if (!ui) return <ErrorText>{t('errors.generic')}</ErrorText>;

  const save = async (): Promise<boolean> => {
    setError(null);
    setStatus('saving');
    try {
      await put(`/api/activities/${activity.id}`, { title: title.trim() || activity.title, config });
      setDirty(false);
      setStatus('saved');
      return true;
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
      setStatus('idle');
      return false;
    }
  };

  const saveAndHost = async () => {
    if (dirty && !(await save())) return;
    try {
      await host(activity.id);
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  const canSave = problems.length === 0 && title.trim().length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-72 flex-1 flex-col gap-1.5">
          <Link to="/app" className="eyebrow hover:text-fg">
            ← {t('nav.activities')}
          </Link>
          <label htmlFor="title" className="sr-only">
            {t('editor.titleLabel')}
          </label>
          <input
            id="title"
            maxLength={120}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
              setStatus('idle');
            }}
            className="display w-full border-0 border-b-2 border-line bg-transparent py-1 text-4xl outline-none focus:border-accent"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-sm text-muted">
            {status === 'saving' ? t('common.saving') : dirty ? t('editor.unsaved') : status === 'saved' ? t('common.saved') : ''}
          </span>
          <Button variant="outline" disabled={!canSave || !dirty || status === 'saving'} onClick={() => void save()}>
            {t('common.save')}
          </Button>
          <Button disabled={!canSave || status === 'saving'} onClick={() => void saveAndHost()}>
            {t('editor.saveAndHost')}
          </Button>
        </div>
      </div>

      {problems.length > 0 && (
        <div className="border-l-4 border-live bg-panel px-4 py-3 text-sm">
          <p className="font-bold">{t('editor.problems')}</p>
          <ul className="mt-1 list-disc pl-5 text-muted">
            {problems.slice(0, 6).map(([key, n]) => (
              <li key={`${key}-${n}`}>{t(key!, { n })}</li>
            ))}
          </ul>
        </div>
      )}
      <ErrorText>{error}</ErrorText>

      <Suspense fallback={<Spinner />}>
        <ui.Editor
          value={config}
          mediaEnabled={mediaEnabled}
          onChange={(next) => {
            setConfig(next);
            setDirty(true);
            setStatus('idle');
          }}
        />
      </Suspense>
    </div>
  );
}
