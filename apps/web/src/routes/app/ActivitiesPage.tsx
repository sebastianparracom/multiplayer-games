import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Spinner } from '../../components/ui';
import { del, errorCode, get, post } from '../../lib/api';
import { errorKey } from '../../i18n';

interface ActivityRow {
  id: string;
  title: string;
  gameType: string;
  questionCount: number;
  updatedAt: string;
}

export function useHost() {
  const navigate = useNavigate();
  return async (activityId: string) => {
    const res = await post<{ sessionId: string }>(`/api/activities/${activityId}/host`);
    navigate(`/host/${res.sessionId}`);
  };
}

export default function ActivitiesPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const host = useHost();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = () =>
    get<{ activities: ActivityRow[] }>('/api/activities')
      .then((r) => setRows(r.activities))
      .catch((err) => setError(t(errorKey(errorCode(err)))));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const res = await post<{ activity: { id: string } }>('/api/activities', { title: title.trim(), gameType: 'quiz' });
      navigate(`/app/activities/${res.activity.id}`);
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' });

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="display text-5xl">{t('activities.title')}</h1>
        {!creating && <Button onClick={() => setCreating(true)}>+ {t('activities.new')}</Button>}
      </div>

      {creating && (
        <form onSubmit={create} className="flex flex-wrap items-end gap-3 border border-line bg-panel p-5">
          <div className="flex min-w-64 flex-1 flex-col gap-1.5">
            <label htmlFor="new-title" className="eyebrow">
              {t('activities.newTitle')}
            </label>
            <input id="new-title" autoFocus maxLength={120} className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <Button type="submit" disabled={!title.trim()}>
            {t('activities.create')}
          </Button>
          <Button variant="ghost" onClick={() => setCreating(false)}>
            {t('common.cancel')}
          </Button>
        </form>
      )}

      <ErrorText>{error}</ErrorText>

      {rows === null ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <p className="border border-dashed border-line-strong p-10 text-center text-lg text-muted">{t('activities.empty')}</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-col gap-4 border-2 border-line bg-panel p-5">
              <div className="flex flex-col gap-1">
                <span className="eyebrow">{t(`activities.type_${a.gameType}`)}</span>
                <Link to={`/app/activities/${a.id}`} className="display text-2xl break-words hover:text-accent">
                  {a.title}
                </Link>
                <span className="text-sm text-muted">
                  {t('activities.questions', { count: a.questionCount })} · {t('activities.updated', { date: fmt.format(new Date(a.updatedAt)) })}
                </span>
              </div>
              {confirmDelete === a.id ? (
                <div className="mt-auto flex flex-col gap-3">
                  <p className="text-sm">{t('activities.deleteConfirm', { title: a.title })}</p>
                  <div className="flex gap-2">
                    <Button variant="danger" onClick={() => act(async () => { await del(`/api/activities/${a.id}`); setConfirmDelete(null); await load(); })}>
                      {t('common.delete')}
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button onClick={() => act(() => host(a.id))}>{t('activities.host')}</Button>
                  <Link to={`/app/activities/${a.id}`} className="inline-flex min-h-11 items-center border-2 border-fg px-4 font-extrabold uppercase hover:bg-fg hover:text-ink">
                    {t('common.edit')}
                  </Link>
                  <Button variant="ghost" onClick={() => act(async () => { await post(`/api/activities/${a.id}/duplicate`); await load(); })}>
                    {t('activities.duplicate')}
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmDelete(a.id)}>
                    {t('common.delete')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
