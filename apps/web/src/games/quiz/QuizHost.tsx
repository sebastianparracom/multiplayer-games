import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import type { CorrectAnswer, PublicQuestion, QuizHostView } from '@mg/quiz';
import { Button, LETTERS, Logo } from '../../components/ui';
import { useSecondsLeft, type Clock } from '../../lib/socket';
import type { HostScreenProps } from '../registry';

export default function QuizHost({ view: raw, meta, clock, joinUrl, command, kick }: HostScreenProps) {
  const view = raw as QuizHostView;
  const { t } = useTranslation();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const host = new URL(joinUrl).host;
  const isLast = view.qIndex >= view.total - 1;
  const connectedCount = view.players.filter((p) => p.connected).length;

  const controls: ReactNode = (() => {
    switch (view.phase) {
      case 'lobby':
        return (
          <Button className="min-h-16 px-10 text-2xl" disabled={view.players.length === 0} onClick={() => command({ type: 'start' })}>
            {t('host.start')}
          </Button>
        );
      case 'question':
        return (
          <Button variant="outline" onClick={() => command({ type: 'next' })}>
            {t('host.skip')}
          </Button>
        );
      case 'reveal':
        return (
          <Button className="min-h-14 px-8 text-xl" onClick={() => command({ type: 'next' })}>
            {isLast ? t('host.finish') : t('host.showResults')}
          </Button>
        );
      case 'leaderboard':
        return (
          <Button className="min-h-14 px-8 text-xl" onClick={() => command({ type: 'next' })}>
            {t('host.next')}
          </Button>
        );
      case 'finished':
        return (
          <div className="flex gap-3">
            <Link to={`/app/sessions/${meta.sessionId}`} className="inline-flex min-h-11 items-center border-2 border-accent bg-accent px-5 font-extrabold uppercase text-ink">
              {t('host.viewReport')}
            </Link>
            <Link to="/app" className="inline-flex min-h-11 items-center border-2 border-fg px-5 font-extrabold uppercase">
              {t('host.backToActivities')}
            </Link>
          </div>
        );
      default:
        return null;
    }
  })();

  return (
    <div className="flex h-dvh flex-col gap-6 overflow-hidden bg-ink p-8">
      {/* Top bar: always shows how to join, so late players can still get in. */}
      <header className="flex items-center justify-between border-b border-line pb-4 text-lg font-bold tracking-wider">
        <div className="flex items-center gap-5">
          <Logo className="text-3xl" />
          {view.phase !== 'finished' && (
            <span className="flex items-center gap-2 uppercase text-live">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-live" />
              {t('host.live')}
            </span>
          )}
        </div>
        {view.qIndex >= 0 && view.phase !== 'finished' && (
          <span className="num uppercase text-muted">{t('host.questionOf', { n: view.qIndex + 1, total: view.total })}</span>
        )}
        <span className="uppercase">
          {t('host.joinAt')} <span className="normal-case">{host}</span> · PIN <span className="num text-accent">{formatPin(meta.pin)}</span>
        </span>
      </header>

      <section className="min-h-0 flex-1">
        {view.phase === 'lobby' && <Lobby view={view} pin={meta.pin} host={host} joinUrl={joinUrl} kick={kick} />}
        {view.phase === 'countdown' && <Countdown view={view} clock={clock} />}
        {(view.phase === 'question' || view.phase === 'reveal') && view.question && (
          <QuestionStage view={view} question={view.question} clock={clock} />
        )}
        {view.phase === 'leaderboard' && view.leaderboard && <Leaderboard rows={view.leaderboard} />}
        {view.phase === 'finished' && view.final && <Podium rows={view.final} title={meta.title} />}
      </section>

      <footer aria-label={t('host.controls')} className="flex items-center justify-between border-t border-line pt-4">
        <span className="num text-lg text-muted">
          {t('host.players')}: <span className="font-bold text-fg">{connectedCount}</span>
          {connectedCount !== view.players.length && <span> / {view.players.length}</span>}
        </span>
        <div className="flex items-center gap-3">
          {view.phase !== 'finished' &&
            (confirmEnd ? (
              <>
                <span className="font-bold">{t('host.endConfirm')}</span>
                <Button variant="danger" onClick={() => command({ type: 'end' })}>
                  {t('common.yes')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmEnd(false)}>
                  {t('common.no')}
                </Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmEnd(true)}>
                {t('host.end')}
              </Button>
            ))}
          {controls}
        </div>
      </footer>
    </div>
  );
}

const formatPin = (pin: string) => `${pin.slice(0, 3)} ${pin.slice(3)}`;

function Lobby({
  view,
  pin,
  host,
  joinUrl,
  kick,
}: {
  view: QuizHostView;
  pin: string;
  host: string;
  joinUrl: string;
  kick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(joinUrl, { margin: 1, width: 480, color: { dark: '#000000', light: '#ffffff' } }).then(setQr);
  }, [joinUrl]);

  return (
    <div className="grid h-full grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-12">
      <div className="flex flex-col justify-center gap-6">
        <p className="eyebrow text-xl">{t('host.joinAt')}</p>
        <p className="display -mt-3 text-6xl normal-case">{host}</p>
        <p className="eyebrow text-xl">{t('host.withPin')}</p>
        <p className="display num -mt-4 text-[11rem] leading-none tracking-tight text-accent">{formatPin(pin)}</p>
        <div className="flex items-center gap-6">
          {qr && <img src={qr} alt={t('host.scanToJoin')} className="size-44 bg-white" />}
          <p className="eyebrow text-lg">{t('host.scanToJoin')}</p>
        </div>
      </div>
      <div className="flex min-h-0 flex-col gap-4 border-l border-line pl-12">
        <p className="eyebrow text-xl">
          {t('host.players')} <span className="num text-fg">{view.players.length}</span>
        </p>
        {view.players.length === 0 ? (
          <p className="text-2xl text-muted">{t('host.waitingPlayers')}</p>
        ) : (
          <ul className="flex min-h-0 flex-wrap content-start gap-3 overflow-auto">
            {view.players.map((p) => (
              <li key={p.id} className={`animate-pop flex items-center border-2 ${p.connected ? 'border-fg' : 'border-line text-muted'}`}>
                <span className="px-4 py-2 text-2xl font-extrabold">{p.nickname}</span>
                <button
                  type="button"
                  onClick={() => kick(p.id)}
                  aria-label={t('host.kick', { name: p.nickname })}
                  className="grid min-h-11 min-w-11 place-items-center self-stretch border-l border-line text-muted hover:bg-live hover:text-ink"
                >
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Countdown({ view, clock }: { view: QuizHostView; clock: Clock }) {
  const { t } = useTranslation();
  const secs = useSecondsLeft(view.endsAt, clock);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <p className="eyebrow text-2xl">{t('host.questionOf', { n: view.qIndex + 1, total: view.total })}</p>
      <h1 className="display text-8xl">{t('host.getReady')}</h1>
      <p className="display num text-[16rem] leading-none text-accent">{secs ?? ''}</p>
    </div>
  );
}

function labelsFor(q: PublicQuestion, t: (k: string) => string): string[] {
  if (q.type === 'truefalse') return [t('play.true'), t('play.false')];
  if (q.type === 'order') return q.items.map((i) => i.text);
  return q.options;
}

function isCorrectIndex(c: CorrectAnswer, i: number): boolean {
  if (c.type === 'multiple') return c.choices.includes(i);
  if (c.type === 'single' || c.type === 'truefalse') return c.choice === i;
  return false;
}

function QuestionStage({ view, question, clock }: { view: QuizHostView; question: PublicQuestion; clock: Clock }) {
  const { t } = useTranslation();
  const secs = useSecondsLeft(view.phase === 'question' ? view.endsAt : null, clock);
  const reveal = view.reveal;
  const total = view.players.length;
  const answered = reveal ? reveal.answeredCount : view.answeredCount;
  const labels = labelsFor(question, t);

  return (
    <div className="flex h-full flex-col gap-6">
      <div className="flex items-start gap-8">
        <div className="flex w-44 shrink-0 flex-col">
          {reveal ? (
            <>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-32 text-accent" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square">
                <path d="M4 12.5l5 5L20 6.5" />
              </svg>
              <span className="eyebrow text-base">{t('play.correctWas')}</span>
            </>
          ) : (
            <>
              <span className="display num text-[9rem] leading-[0.95] text-accent">{secs ?? ''}</span>
              <span className="eyebrow text-base">{t('host.secondsLeft')}</span>
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <h1 className="display text-[3.5rem] break-words">{question.text}</h1>
          <AnsweredMeter answered={answered} total={total} />
        </div>
        {question.imageUrl && (
          <img src={question.imageUrl} alt="" className="h-[20rem] w-[28rem] shrink-0 border border-line object-contain" />
        )}
      </div>

      {question.type === 'order' ? (
        <OrderBoard question={question} reveal={reveal?.correct} rightCount={reveal?.distribution[0]} answered={answered} />
      ) : (
        <div className={`grid min-h-0 flex-1 auto-rows-fr gap-3 ${labels.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {labels.map((label, i) => {
            const correct = reveal ? isCorrectIndex(reveal.correct, i) : false;
            const dim = reveal && !correct;
            return (
              <div
                key={i}
                className={`flex min-h-0 flex-col justify-between border-2 p-5 transition-opacity ${
                  correct ? 'border-accent bg-accent text-ink' : 'border-fg'
                } ${dim ? 'opacity-35' : ''}`}
              >
                <div className="flex items-start justify-between">
                  <span className={`text-2xl font-extrabold ${correct ? '' : 'text-accent'}`}>{LETTERS[i]}</span>
                  {reveal && <span className="num text-3xl font-extrabold">{reveal.distribution[i] ?? 0}</span>}
                </div>
                <span className="display text-[3rem] break-words">{label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AnsweredMeter({ answered, total }: { answered: number; total: number }) {
  const { t } = useTranslation();
  const segments = total > 0 && total <= 40;
  return (
    <div className="flex flex-col gap-2">
      {segments ? (
        <div aria-hidden="true" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
          {Array.from({ length: total }, (_, i) => (
            <div key={i} className={`h-4 ${i < answered ? 'bg-accent' : 'bg-line'}`} />
          ))}
        </div>
      ) : (
        <div aria-hidden="true" className="h-4 bg-line">
          <div className="h-full bg-accent" style={{ width: `${total ? (answered / total) * 100 : 0}%` }} />
        </div>
      )}
      <span className="eyebrow text-base">
        <span className="num text-fg">
          {answered}/{total}
        </span>{' '}
        {t('host.answered')}
      </span>
    </div>
  );
}

function OrderBoard({
  question,
  reveal,
  rightCount,
  answered,
}: {
  question: Extract<PublicQuestion, { type: 'order' }>;
  reveal?: CorrectAnswer;
  rightCount?: number;
  answered: number;
}) {
  const { t } = useTranslation();
  const items = reveal && reveal.type === 'order' ? reveal.items : question.items;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <ol className="grid min-h-0 flex-1 gap-3" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it, i) => (
          <li key={it.id} className={`flex min-h-0 flex-col justify-between border-2 p-4 ${reveal ? 'border-accent bg-accent text-ink' : 'border-fg'}`}>
            <span className={`num text-2xl font-extrabold ${reveal ? '' : 'text-accent'}`}>{reveal ? i + 1 : LETTERS[i]}</span>
            <span className="display text-3xl break-words">{it.text}</span>
          </li>
        ))}
      </ol>
      {reveal && <p className="display text-3xl">{t('host.gotItRight', { n: rightCount ?? 0, total: answered })}</p>}
    </div>
  );
}

function Leaderboard({ rows }: { rows: { nickname: string; score: number; rank: number }[] }) {
  const { t } = useTranslation();
  const top = rows[0]?.score || 1;
  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col justify-center gap-6">
      <h1 className="display text-7xl">{t('host.leaderboard')}</h1>
      <ol className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <li key={`${r.nickname}-${i}`} className="animate-pop relative flex items-center gap-6 border-2 border-fg px-6 py-4" style={{ animationDelay: `${i * 80}ms` }}>
            <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-panel-2" style={{ width: `${(r.score / top) * 100}%` }} />
            <span className={`num relative w-14 text-4xl font-extrabold ${r.rank === 1 ? 'text-accent' : ''}`}>{r.rank}</span>
            <span className="display relative flex-1 truncate text-4xl normal-case">{r.nickname}</span>
            <span className="num relative text-4xl font-extrabold">{r.score.toLocaleString()}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Podium({
  rows,
  title,
}: {
  rows: { nickname: string; score: number; rank: number; correctCount: number; incorrectCount: number }[];
  title: string;
}) {
  const { t } = useTranslation();
  const [first, second, third] = rows;
  const rest = rows.slice(3, 10);
  const step = (row: (typeof rows)[number] | undefined, height: string, accent: boolean) =>
    row ? (
      <div className="flex flex-1 flex-col items-center justify-end gap-3">
        <span className="display max-w-full truncate text-4xl normal-case">{row.nickname}</span>
        <span className="num text-2xl font-bold text-muted">{row.score.toLocaleString()}</span>
        <div className={`flex w-full items-start justify-center border-2 pt-4 ${accent ? 'border-accent bg-accent text-ink' : 'border-fg'}`} style={{ height }}>
          <span className="display num text-7xl">{row.rank}</span>
        </div>
      </div>
    ) : (
      <div className="flex-1" />
    );
  return (
    <div className="grid h-full grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-12">
      <div className="flex flex-col gap-6">
        <div>
          <p className="eyebrow text-xl">{title}</p>
          <h1 className="display text-7xl">{t('host.podium')}</h1>
        </div>
        <div className="flex min-h-0 flex-1 items-end gap-4">
          {step(second, '45%', false)}
          {step(first, '65%', true)}
          {step(third, '30%', false)}
        </div>
      </div>
      <ol className="flex flex-col justify-end gap-2 border-l border-line pl-12">
        {rest.map((r) => (
          <li key={`${r.nickname}-${r.rank}`} className="flex items-center gap-4 border-b border-line py-2 text-2xl">
            <span className="num w-10 font-extrabold text-muted">{r.rank}</span>
            <span className="flex-1 truncate font-bold">{r.nickname}</span>
            <span className="num font-extrabold">{r.score.toLocaleString()}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
