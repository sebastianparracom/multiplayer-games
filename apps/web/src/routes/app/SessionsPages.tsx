import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Spinner } from '../../components/ui';
import { del, errorCode, get, post } from '../../lib/api';
import { errorKey } from '../../i18n';

interface SessionRow {
  id: string;
  title: string;
  gameType: string;
  pin: string;
  status: 'lobby' | 'running' | 'finished' | 'aborted';
  createdAt: string;
  playerCount: number;
  live: boolean;
}

function StatusBadge({ status }: { status: SessionRow['status'] }) {
  const { t } = useTranslation();
  const style =
    status === 'running' || status === 'lobby'
      ? 'border-live text-live'
      : status === 'finished'
        ? 'border-accent text-accent'
        : 'border-line-strong text-muted';
  return <span className={`inline-block border px-2 py-0.5 text-xs font-bold uppercase tracking-wider ${style}`}>{t(`sessions.status_${status}`)}</span>;
}

export function SessionsPage() {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<{ sessions: SessionRow[] }>('/api/game-sessions')
      .then((r) => setRows(r.sessions))
      .catch((err) => setError(t(errorKey(errorCode(err)))));
  }, [t]);

  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="flex flex-col gap-8">
      <h1 className="display text-5xl">{t('sessions.title')}</h1>
      <ErrorText>{error}</ErrorText>
      {rows === null ? (
        !error && <Spinner />
      ) : rows.length === 0 ? (
        <p className="border border-dashed border-line-strong p-10 text-center text-lg text-muted">{t('sessions.empty')}</p>
      ) : (
        <div className="overflow-x-auto border border-line">
          <table className="w-full min-w-[42rem] text-left">
            <thead className="border-b border-line bg-panel">
              <tr>
                <th scope="col" className="eyebrow p-3">{t('sessions.date')}</th>
                <th scope="col" className="eyebrow p-3">{t('sessions.activity')}</th>
                <th scope="col" className="eyebrow p-3 text-right">{t('sessions.players')}</th>
                <th scope="col" className="eyebrow p-3">{t('sessions.status')}</th>
                <th scope="col" className="p-3"><span className="sr-only">{t('sessions.viewResults')}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-b border-line last:border-b-0">
                  <td className="num p-3 text-muted">{fmt.format(new Date(s.createdAt))}</td>
                  <td className="p-3 font-bold">{s.title}</td>
                  <td className="num p-3 text-right">{s.playerCount}</td>
                  <td className="p-3"><StatusBadge status={s.status} /></td>
                  <td className="p-3 text-right">
                    {s.live ? (
                      <Link to={`/host/${s.id}`} className="font-bold text-accent underline">{t('sessions.openHost')}</Link>
                    ) : (
                      <Link to={`/app/sessions/${s.id}`} className="font-bold underline hover:text-accent">{t('sessions.viewResults')}</Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface ResultRow {
  participantId: string;
  nickname: string;
  rank: number;
  totalPoints: number;
  correctCount: number;
  incorrectCount: number;
}

interface SessionDetail {
  session: SessionRow & { questionCount: number | null; startedAt: string | null; finishedAt: string | null };
  results: ResultRow[];
}

export function SessionDetailPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [data, setData] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'delete' | 'abort' | null>(null);

  useEffect(() => {
    get<SessionDetail>(`/api/game-sessions/${id}`)
      .then(setData)
      .catch((err) => setError(t(errorKey(errorCode(err)))));
  }, [id, t]);

  if (!data) return error ? <ErrorText>{error}</ErrorText> : <Spinner />;
  const { session, results } = data;
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeStyle: 'short' });

  const run = async (fn: () => Promise<unknown>, after: () => void) => {
    try {
      await fn();
      after();
    } catch (err) {
      setError(t(errorKey(errorCode(err))));
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Link to="/app/sessions" className="eyebrow hover:text-fg">← {t('sessions.title')}</Link>
          <h1 className="display text-5xl break-words">{session.title}</h1>
          <p className="flex flex-wrap items-center gap-3 text-muted">
            <StatusBadge status={session.status} />
            <span>{fmt.format(new Date(session.createdAt))}</span>
            <span>· {t('results.playersCount', { count: results.length || session.playerCount })}</span>
            {session.questionCount !== null && <span>· {t('results.questionsCount', { count: session.questionCount })}</span>}
            <span className="num">· PIN {session.pin}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {session.live ? (
            <>
              <Link to={`/host/${session.id}`} className="inline-flex min-h-11 items-center border-2 border-accent bg-accent px-5 font-extrabold uppercase text-ink">
                {t('sessions.openHost')}
              </Link>
              <Button variant="danger" onClick={() => setConfirm('abort')}>{t('sessions.abort')}</Button>
            </>
          ) : (
            <>
              {results.length > 0 && (
                <a href={`/api/game-sessions/${session.id}/results.csv`} className="inline-flex min-h-11 items-center border-2 border-accent bg-accent px-5 font-extrabold uppercase text-ink">
                  {t('results.downloadCsv')}
                </a>
              )}
              <Button variant="ghost" onClick={() => setConfirm('delete')}>{t('common.delete')}</Button>
            </>
          )}
        </div>
      </div>

      {confirm && (
        <div className="flex flex-wrap items-center gap-3 border border-live bg-panel p-4">
          <span className="font-bold">{confirm === 'delete' ? t('sessions.deleteConfirm') : t('host.endConfirm')}</span>
          <Button
            variant="danger"
            onClick={() =>
              confirm === 'delete'
                ? void run(() => del(`/api/game-sessions/${session.id}`), () => navigate('/app/sessions'))
                : void run(() => post(`/api/game-sessions/${session.id}/abort`), () => window.location.reload())
            }
          >
            {t('common.yes')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirm(null)}>{t('common.no')}</Button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>

      {results.length === 0 ? (
        <p className="border border-dashed border-line-strong p-10 text-center text-muted">{t('results.noResults')}</p>
      ) : (
        <div className="overflow-x-auto border border-line">
          <table className="w-full min-w-[36rem] text-left">
            <caption className="sr-only">{t('results.title')}</caption>
            <thead className="border-b border-line bg-panel">
              <tr>
                <th scope="col" className="eyebrow w-20 p-3">{t('results.rank')}</th>
                <th scope="col" className="eyebrow p-3">{t('results.player')}</th>
                <th scope="col" className="eyebrow p-3 text-right">{t('results.points')}</th>
                <th scope="col" className="eyebrow p-3 text-right">{t('results.correct')}</th>
                <th scope="col" className="eyebrow p-3 text-right">{t('results.incorrect')}</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.participantId} className="border-b border-line last:border-b-0">
                  <td className={`num p-3 text-xl font-extrabold ${r.rank === 1 ? 'text-accent' : ''}`}>{r.rank}</td>
                  <td className="p-3 font-bold">{r.nickname}</td>
                  <td className="num p-3 text-right font-extrabold">{r.totalPoints.toLocaleString()}</td>
                  <td className="num p-3 text-right">{r.correctCount}</td>
                  <td className="num p-3 text-right text-muted">{r.incorrectCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
