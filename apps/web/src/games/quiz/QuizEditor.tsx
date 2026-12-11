import { useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TIME_LIMIT_DEFAULT, TIME_LIMIT_MAX, TIME_LIMIT_MIN, type QuestionType } from '@mg/quiz';
import { Button, ErrorText, LETTERS } from '../../components/ui';
import { errorCode, post } from '../../lib/api';
import { errorKey } from '../../i18n';
import type { EditorProps } from '../registry';
import type { DraftQuestion, DraftQuiz } from './validate';

const TYPES: QuestionType[] = ['single', 'multiple', 'truefalse', 'order'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

class UploadError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const newId = () => `q_${Math.random().toString(36).slice(2, 10)}`;

export function blankQuestion(): DraftQuestion {
  return { id: newId(), type: 'single', text: '', options: ['', '', '', ''], correct: 0, timeLimitSec: TIME_LIMIT_DEFAULT, imageUrl: null };
}

/** Converts a question to another type, keeping whatever text still makes sense. */
function convert(q: DraftQuestion, type: QuestionType): DraftQuestion {
  const base = { id: q.id, text: q.text, timeLimitSec: q.timeLimitSec, imageUrl: q.imageUrl ?? null };
  const texts =
    q.type === 'single' || q.type === 'multiple' ? q.options : q.type === 'order' ? q.items : ['', '', '', ''];
  const four = [...texts, '', '', '', ''].slice(0, Math.max(2, Math.min(4, texts.length)));
  switch (type) {
    case 'single':
      return { ...base, type, options: four, correct: q.type === 'multiple' ? (q.correct[0] ?? 0) : q.type === 'single' ? q.correct : 0 };
    case 'multiple':
      return { ...base, type, options: four, correct: q.type === 'single' ? [q.correct] : q.type === 'multiple' ? q.correct : [0] };
    case 'truefalse':
      return { ...base, type, correct: true };
    case 'order':
      return { ...base, type, items: [...texts, '', ''].slice(0, Math.max(2, Math.min(6, texts.length))) };
  }
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it!);
  return next;
}

export default function QuizEditor({ value, onChange, mediaEnabled }: EditorProps) {
  const quiz = value as DraftQuiz;
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  const questions = quiz.questions;
  const index = Math.min(selected, questions.length - 1);
  const q = questions[index]!;

  const setQuestions = (qs: DraftQuestion[]) => onChange({ ...quiz, questions: qs });
  const update = (patch: Partial<DraftQuestion>) =>
    setQuestions(questions.map((x, i) => (i === index ? ({ ...x, ...patch } as DraftQuestion) : x)));

  const add = () => {
    setQuestions([...questions, blankQuestion()]);
    setSelected(questions.length);
  };
  const duplicate = () => {
    const copy = { ...structuredClone(q), id: newId() };
    setQuestions([...questions.slice(0, index + 1), copy, ...questions.slice(index + 1)]);
    setSelected(index + 1);
  };
  const remove = () => {
    if (questions.length <= 1) return;
    setQuestions(questions.filter((_, i) => i !== index));
    setSelected(Math.max(0, index - 1));
  };
  const reorder = (dir: -1 | 1) => {
    setQuestions(move(questions, index, index + dir));
    setSelected(Math.max(0, Math.min(questions.length - 1, index + dir)));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <nav aria-label={t('editor.questions')} className="flex flex-col gap-2">
        <p className="eyebrow">{t('editor.questions')}</p>
        <ol className="flex flex-col gap-1">
          {questions.map((item, i) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={i === index ? 'true' : undefined}
                onClick={() => setSelected(i)}
                className={`flex w-full items-start gap-3 border-2 p-3 text-left ${i === index ? 'border-accent' : 'border-line hover:border-line-strong'}`}
              >
                <span className="num font-extrabold text-accent">{i + 1}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">{t(`editor.type_${item.type}`)}</span>
                  <span className="truncate font-semibold">{item.text || t('editor.newQuestion')}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <Button variant="outline" onClick={add}>
          + {t('editor.addQuestion')}
        </Button>
      </nav>

      <section className="flex flex-col gap-6 border border-line bg-panel p-6" aria-label={`${t('editor.question')} ${index + 1}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="display text-2xl">
            {t('editor.question')} {index + 1}
          </h2>
          <div className="flex flex-wrap gap-1">
            <IconButton label={t('editor.moveUp')} disabled={index === 0} onClick={() => reorder(-1)} path="M5 15l7-7 7 7" />
            <IconButton label={t('editor.moveDown')} disabled={index === questions.length - 1} onClick={() => reorder(1)} path="M5 9l7 7 7-7" />
            <IconButton label={t('editor.duplicateQuestion')} onClick={duplicate} path="M8 8h12v12H8zM4 16V4h12" />
            <IconButton label={t('editor.removeQuestion')} disabled={questions.length <= 1} onClick={remove} path="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" danger />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`type-${q.id}`} className="eyebrow">
              {t('editor.type')}
            </label>
            <select id={`type-${q.id}`} className="field" value={q.type} onChange={(e) => update(convert(q, e.target.value as QuestionType))}>
              {TYPES.map((ty) => (
                <option key={ty} value={ty}>
                  {t(`editor.type_${ty}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`time-${q.id}`} className="eyebrow">
              {t('editor.timeLimit')} ({t('common.seconds')})
            </label>
            <input
              id={`time-${q.id}`}
              type="number"
              className="field num"
              min={TIME_LIMIT_MIN}
              max={TIME_LIMIT_MAX}
              step={5}
              value={q.timeLimitSec}
              onChange={(e) => update({ timeLimitSec: Number(e.target.value) || TIME_LIMIT_DEFAULT })}
              onBlur={() => update({ timeLimitSec: Math.min(TIME_LIMIT_MAX, Math.max(TIME_LIMIT_MIN, Math.round(q.timeLimitSec))) })}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`text-${q.id}`} className="eyebrow">
            {t('editor.questionText')}
          </label>
          <textarea
            id={`text-${q.id}`}
            className="field min-h-24 text-xl font-bold"
            maxLength={300}
            value={q.text}
            onChange={(e) => update({ text: e.target.value })}
          />
        </div>

        {mediaEnabled && <ImagePicker url={q.imageUrl ?? null} onChange={(imageUrl) => update({ imageUrl })} />}

        <AnswersEditor q={q} update={update} />
      </section>
    </div>
  );
}

function IconButton({ label, path, onClick, disabled, danger }: { label: string; path: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-11 place-items-center border border-line-strong disabled:opacity-30 ${danger ? 'hover:bg-live hover:text-ink' : 'hover:bg-fg hover:text-ink'}`}
    >
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d={path} />
      </svg>
    </button>
  );
}

function ImagePicker({ url, onChange }: { url: string | null; onChange: (url: string | null) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_IMAGE_BYTES) {
      return setError(t('errors.invalid_image'));
    }
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ uploadUrl: string; publicUrl: string; headers: Record<string, string> }>('/api/media/upload-url', {
        contentType: file.type,
        bytes: file.size,
      });
      let put: Response;
      try {
        put = await fetch(res.uploadUrl, { method: 'PUT', headers: res.headers, body: file });
      } catch {
        throw new UploadError('network');
      }
      if (!put.ok) throw new UploadError('upload_failed');
      onChange(res.publicUrl);
    } catch (err) {
      setError(t(errorKey(err instanceof UploadError ? err.code : errorCode(err))));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="eyebrow">{t('editor.image')}</span>
      <div className="flex flex-wrap items-center gap-4">
        {url && <img src={url} alt="" className="h-28 w-44 border border-line object-contain" />}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={onFile} aria-label={t('editor.uploadImage')} />
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? t('editor.uploading') : t('editor.uploadImage')}
        </Button>
        {url && (
          <Button variant="ghost" onClick={() => onChange(null)}>
            {t('editor.removeImage')}
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function AnswersEditor({ q, update }: { q: DraftQuestion; update: (p: Partial<DraftQuestion>) => void }) {
  const { t } = useTranslation();

  if (q.type === 'truefalse') {
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="eyebrow mb-2">{t('editor.correctAnswer')}</legend>
        <div className="grid grid-cols-2 gap-3">
          {[true, false].map((v) => (
            <label key={String(v)} className={`flex min-h-16 cursor-pointer items-center gap-3 border-2 px-4 ${q.correct === v ? 'border-accent' : 'border-line'}`}>
              <input type="radio" name={`tf-${q.id}`} checked={q.correct === v} onChange={() => update({ correct: v })} className="size-5 accent-[#c6ff3d]" />
              <span className="display text-xl">{v ? t('play.true') : t('play.false')}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  if (q.type === 'order') {
    const items = q.items;
    const setItems = (next: string[]) => update({ items: next });
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="eyebrow mb-1">{t('editor.items')}</legend>
        <p className="text-sm text-muted">{t('editor.orderHint')}</p>
        <ol className="flex flex-col gap-2">
          {items.map((it, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="num w-6 font-extrabold text-accent">{i + 1}</span>
              <input
                className="field flex-1"
                aria-label={t('editor.item', { n: i + 1 })}
                maxLength={120}
                value={it}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <IconButton label={t('editor.moveUp')} disabled={i === 0} onClick={() => setItems(move(items, i, i - 1))} path="M5 15l7-7 7 7" />
              <IconButton label={t('editor.moveDown')} disabled={i === items.length - 1} onClick={() => setItems(move(items, i, i + 1))} path="M5 9l7 7 7-7" />
              <IconButton
                label={t('editor.removeOption', { n: i + 1 })}
                disabled={items.length <= 2}
                onClick={() => setItems(items.filter((_, j) => j !== i))}
                path="M6 6l12 12M18 6L6 18"
                danger
              />
            </li>
          ))}
        </ol>
        {items.length < 6 && (
          <Button variant="ghost" className="self-start" onClick={() => setItems([...items, ''])}>
            + {t('editor.addItem')}
          </Button>
        )}
      </fieldset>
    );
  }

  const options = q.options;
  const isCorrect = (i: number) => (q.type === 'single' ? q.correct === i : q.correct.includes(i));
  const toggleCorrect = (i: number) => {
    if (q.type === 'single') update({ correct: i });
    else update({ correct: q.correct.includes(i) ? q.correct.filter((c) => c !== i) : [...q.correct, i].sort() });
  };
  const removeOption = (i: number) => {
    const next = options.filter((_, j) => j !== i);
    if (q.type === 'single') update({ options: next, correct: q.correct === i ? 0 : q.correct > i ? q.correct - 1 : q.correct });
    else update({ options: next, correct: q.correct.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c)) });
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="eyebrow mb-1">{t('editor.options')}</legend>
      <p className="text-sm text-muted">{q.type === 'single' ? t('editor.correctHintSingle') : t('editor.correctHintMultiple')}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {options.map((opt, i) => (
          <div key={i} className={`flex items-center gap-2 border-2 p-2 ${isCorrect(i) ? 'border-accent' : 'border-line'}`}>
            <span className="w-6 text-center font-extrabold text-accent">{LETTERS[i]}</span>
            <input
              className="field flex-1"
              aria-label={t('editor.option', { n: i + 1 })}
              maxLength={120}
              value={opt}
              onChange={(e) => update({ options: options.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            <label className="grid size-11 cursor-pointer place-items-center" title={t('editor.markCorrect', { n: i + 1 })}>
              <input
                type={q.type === 'single' ? 'radio' : 'checkbox'}
                name={`correct-${q.id}`}
                checked={isCorrect(i)}
                onChange={() => toggleCorrect(i)}
                aria-label={t('editor.markCorrect', { n: i + 1 })}
                className="size-5 accent-[#c6ff3d]"
              />
            </label>
            {options.length > 2 && (
              <IconButton label={t('editor.removeOption', { n: i + 1 })} onClick={() => removeOption(i)} path="M6 6l12 12M18 6L6 18" danger />
            )}
          </div>
        ))}
      </div>
      {options.length < 4 && (
        <Button variant="ghost" className="self-start" onClick={() => update({ options: [...options, ''] })}>
          + {t('editor.addOption')}
        </Button>
      )}
    </fieldset>
  );
}
