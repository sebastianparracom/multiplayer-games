import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CorrectAnswer, PublicQuestion, QuizPlayerView } from '@mg/quiz';
import { Button, LETTERS } from '../../components/ui';
import { useSecondsLeft, vibrate, type Clock } from '../../lib/socket';
import type { PlayerScreenProps } from '../registry';

type Answer = { choice: number } | { choices: number[] } | { order: number[] };

export default function QuizPlayer({ view: raw, clock, act, me, onExit }: PlayerScreenProps) {
  const view = raw as QuizPlayerView;
  const { t } = useTranslation();

  switch (view.phase) {
    case 'lobby':
      return (
        <Center>
          <div aria-hidden="true" className="grid size-20 place-items-center rounded-full bg-accent text-4xl font-extrabold text-ink">
            ✓
          </div>
          <h1 className="display text-5xl">{t('play.youreIn')}</h1>
          <p className="display text-3xl text-accent break-all">{me.nickname}</p>
          <p className="max-w-xs text-muted">{t('play.lookAtScreen')}</p>
        </Center>
      );
    case 'countdown':
      return <CountdownCard view={view} clock={clock} />;
    case 'question':
      return <QuestionPlay key={view.qIndex} view={view} clock={clock} act={act} />;
    case 'reveal':
      return <Reveal key={view.qIndex} view={view} />;
    case 'leaderboard':
      return (
        <Center>
          <p className="eyebrow">{t('play.rank')}</p>
          <p className="display num text-8xl text-accent">#{view.rank ?? '–'}</p>
          <p className="text-muted">{t('play.rankOf', { rank: view.rank ?? '–', count: view.playerCount })}</p>
          <ScoreLine score={view.score} />
        </Center>
      );
    case 'finished':
      return (
        <Center>
          <p className="eyebrow">{t('play.gameOver')}</p>
          <p className="display num text-8xl text-accent">#{view.final?.rank ?? '–'}</p>
          <p className="text-muted">{t('play.finalPlace')}</p>
          <dl className="grid w-full max-w-xs grid-cols-3 border border-line">
            <Stat label={t('play.total')} value={view.final?.score.toLocaleString() ?? '0'} />
            <Stat label={t('play.correctAnswers')} value={view.final?.correctCount ?? 0} />
            <Stat label={t('play.incorrectAnswers')} value={view.final?.incorrectCount ?? 0} />
          </dl>
          <Button variant="outline" onClick={onExit} className="w-full max-w-xs">
            {t('play.playAgain')}
          </Button>
        </Center>
      );
  }
}

function Center({ children }: { children: React.ReactNode }) {
  return <section className="animate-pop flex flex-1 flex-col items-center justify-center gap-5 text-center">{children}</section>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col gap-1 border-r border-line p-3 last:border-r-0">
      <dt className="text-xs font-bold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="num text-2xl font-extrabold">{value}</dd>
    </div>
  );
}

function ScoreLine({ score }: { score: number }) {
  const { t } = useTranslation();
  return (
    <p className="num text-xl font-bold">
      {score.toLocaleString()} <span className="text-muted">{t('common.pointsLong')}</span>
    </p>
  );
}

function CountdownCard({ view, clock }: { view: QuizPlayerView; clock: Clock }) {
  const { t } = useTranslation();
  const secs = useSecondsLeft(view.endsAt, clock);
  return (
    <Center>
      <p className="eyebrow">
        {t('play.question')} {view.qIndex + 1}/{view.total}
      </p>
      <h1 className="display text-5xl">{t('play.getReady')}</h1>
      <p aria-live="polite" className="display num text-[9rem] leading-none text-accent">
        {secs ?? ''}
      </p>
    </Center>
  );
}

function QuestionHeader({ view, clock }: { view: QuizPlayerView; clock: Clock }) {
  const { t } = useTranslation();
  const secs = useSecondsLeft(view.endsAt, clock);
  const q = view.question!;
  const pct = secs === null ? 100 : Math.min(100, (secs / q.timeLimitSec) * 100);
  return (
    <header className="flex flex-col gap-2">
      <div className="flex items-end justify-between border-b border-line pb-2">
        <span className="eyebrow">
          {t('play.question')} <span className="text-fg">{view.qIndex + 1}</span>/{view.total}
        </span>
        <span className="display num text-5xl leading-none text-accent" aria-label={`${t('play.timeLeft')}: ${secs ?? 0}`}>
          {secs ?? ''}
        </span>
      </div>
      <div aria-hidden="true" className="h-1.5 bg-line">
        <div className="h-full bg-accent transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
      </div>
    </header>
  );
}

function QuestionPlay({ view, clock, act }: { view: QuizPlayerView; clock: Clock; act: (a: unknown) => void }) {
  const { t } = useTranslation();
  const q = view.question!;
  const [sent, setSent] = useState<Answer | null>(null);
  const shownRef = useRef(false);

  useEffect(() => {
    if (shownRef.current) return;
    shownRef.current = true;
    act({ type: 'shown', q: view.qIndex });
  }, [act, view.qIndex]);

  const send = (answer: Answer) => {
    if (sent || view.answered) return;
    setSent(answer);
    vibrate(30);
    act({ type: 'answer', q: view.qIndex, answer });
  };

  const locked = !!sent || view.answered;

  return (
    <section className="flex flex-1 flex-col gap-4">
      <QuestionHeader view={view} clock={clock} />
      <h1 className="display text-[1.75rem]">{q.text}</h1>
      {q.imageUrl && <img src={q.imageUrl} alt="" className="max-h-40 w-full border border-line object-contain" />}
      {locked && q.type !== 'single' && q.type !== 'truefalse' ? (
        <LockedIn />
      ) : (
        <>
          {(q.type === 'single' || q.type === 'truefalse') && (
            <ChoiceGrid question={q} picked={sent && 'choice' in sent ? sent.choice : null} locked={locked} onPick={(i) => send({ choice: i })} />
          )}
          {q.type === 'multiple' && <MultiPick question={q} onSubmit={(choices) => send({ choices })} />}
          {q.type === 'order' && <OrderPick question={q} onSubmit={(order) => send({ order })} />}
          {locked && <LockedIn compact />}
        </>
      )}
    </section>
  );
}

function LockedIn({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <div role="status" className={`flex flex-col items-center justify-center gap-2 border border-line text-center ${compact ? 'p-4' : 'flex-1 p-8'}`}>
      <p className="display text-2xl text-accent">{t('play.lockedIn')}</p>
      <p className="text-muted">{t('play.waitingOthers')}</p>
    </div>
  );
}

function choiceLabels(q: PublicQuestion, t: (k: string) => string): string[] {
  if (q.type === 'truefalse') return [t('play.true'), t('play.false')];
  if (q.type === 'single' || q.type === 'multiple') return q.options;
  return [];
}

function ChoiceGrid({
  question,
  picked,
  locked,
  onPick,
}: {
  question: PublicQuestion;
  picked: number | null;
  locked: boolean;
  onPick: (i: number) => void;
}) {
  const { t } = useTranslation();
  const labels = choiceLabels(question, t);
  return (
    <div className={`grid flex-1 auto-rows-fr gap-2 ${labels.length <= 2 ? 'grid-cols-1' : 'grid-cols-2'}`}>
      {labels.map((label, i) => {
        const isPicked = picked === i;
        return (
          <button
            key={i}
            type="button"
            disabled={locked}
            aria-pressed={isPicked}
            onClick={() => onPick(i)}
            className={`flex min-h-28 flex-col items-start justify-between gap-2 border-2 p-3 text-left transition-colors ${
              isPicked
                ? 'border-accent bg-accent text-ink'
                : locked
                  ? 'border-line text-muted opacity-50'
                  : 'border-fg active:bg-panel-2'
            }`}
          >
            <span className={`text-base font-extrabold ${isPicked ? '' : 'text-accent'}`}>{LETTERS[i]}</span>
            <span className="display text-xl break-words">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function MultiPick({ question, onSubmit }: { question: PublicQuestion; onSubmit: (c: number[]) => void }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<number[]>([]);
  const labels = choiceLabels(question, t);
  const toggle = (i: number) => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  return (
    <div className="flex flex-1 flex-col gap-3">
      <p className="eyebrow">{t('play.selectAll')}</p>
      <div className="grid grid-cols-2 gap-2">
        {labels.map((label, i) => {
          const on = picked.includes(i);
          return (
            <button
              key={i}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => toggle(i)}
              className={`flex min-h-24 flex-col items-start justify-between gap-2 border-2 p-3 text-left ${on ? 'border-accent bg-accent text-ink' : 'border-fg'}`}
            >
              <span className={`text-base font-extrabold ${on ? '' : 'text-accent'}`}>{LETTERS[i]}</span>
              <span className="display text-lg break-words">{label}</span>
            </button>
          );
        })}
      </div>
      <Button className="mt-auto min-h-14 w-full text-lg" disabled={picked.length === 0} onClick={() => onSubmit([...picked].sort())}>
        {t('play.submit')}
      </Button>
    </div>
  );
}

function OrderPick({ question, onSubmit }: { question: PublicQuestion; onSubmit: (order: number[]) => void }) {
  const { t } = useTranslation();
  const initial = question.type === 'order' ? question.items : [];
  const [items, setItems] = useState(initial);
  const move = (from: number, to: number) =>
    setItems((list) => {
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [it] = next.splice(from, 1);
      next.splice(to, 0, it!);
      return next;
    });
  return (
    <div className="flex flex-1 flex-col gap-3">
      <p className="eyebrow">{t('play.orderHint')}</p>
      <ol className="flex flex-col gap-2">
        {items.map((it, i) => (
          <li key={it.id} className="flex items-center gap-2 border-2 border-fg pl-3">
            <span className="num w-6 font-extrabold text-accent">{i + 1}</span>
            <span className="display flex-1 py-2 text-lg break-words">{it.text}</span>
            <div className="flex flex-col">
              <button
                type="button"
                aria-label={t('play.moveUp', { item: it.text })}
                disabled={i === 0}
                onClick={() => move(i, i - 1)}
                className="grid min-h-11 min-w-12 place-items-center border-b border-l border-line disabled:opacity-25"
              >
                <Chevron up />
              </button>
              <button
                type="button"
                aria-label={t('play.moveDown', { item: it.text })}
                disabled={i === items.length - 1}
                onClick={() => move(i, i + 1)}
                className="grid min-h-11 min-w-12 place-items-center border-l border-line disabled:opacity-25"
              >
                <Chevron />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <Button className="mt-auto min-h-14 w-full text-lg" onClick={() => onSubmit(items.map((i) => i.id))}>
        {t('play.submit')}
      </Button>
    </div>
  );
}

function Chevron({ up = false }: { up?: boolean }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square">
      <path d={up ? 'M5 15l7-7 7 7' : 'M5 9l7 7 7-7'} />
    </svg>
  );
}

function correctText(q: PublicQuestion | null, c: CorrectAnswer, t: (k: string) => string): string[] {
  if (!q) return [];
  if (c.type === 'order') return c.items.map((it, i) => `${i + 1}. ${it.text}`);
  const labels = choiceLabels(q, t);
  const picks = c.type === 'multiple' ? c.choices : [c.choice];
  return picks.map((i) => `${LETTERS[i]} · ${labels[i] ?? ''}`);
}

function Reveal({ view }: { view: QuizPlayerView }) {
  const { t } = useTranslation();
  const r = view.result;
  useEffect(() => {
    if (!r) return;
    vibrate(r.correct ? 120 : [60, 80, 60]);
  }, [r]);
  if (!r) return null;
  const title = !r.answered ? t('play.timeUp') : r.correct ? t('play.correct') : t('play.wrong');
  return (
    <section
      className={`animate-pop -mx-5 -mb-5 flex flex-1 flex-col items-center justify-center gap-5 px-5 pb-5 text-center ${
        r.correct ? 'bg-accent text-ink' : 'bg-ink'
      }`}
    >
      <h1 className={`display text-6xl ${r.correct ? '' : 'text-live'}`}>{title}</h1>
      <p className="display num text-4xl">{t('play.youGot', { points: r.points })}</p>
      <p className={r.correct ? 'text-ink/70' : 'text-muted'}>
        {t('play.youArePlace', { rank: view.rank ?? '–' })} · {view.score.toLocaleString()} {t('common.points')}
      </p>
      {!r.correct && (
        <div className="flex w-full max-w-xs flex-col gap-1 border border-line p-3 text-left">
          <p className="eyebrow">{t('play.correctWas')}</p>
          {correctText(view.question, r.correctAnswer, t).map((line) => (
            <p key={line} className="font-bold">
              {line}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
