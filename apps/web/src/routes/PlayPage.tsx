import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Socket } from 'socket.io-client';
import { Button, ErrorText, FullScreenMessage, LangToggle, Logo, Spinner } from '../components/ui';
import { errorKey } from '../i18n';
import { Clock, createSocket, emitAck, useWakeLock } from '../lib/socket';
import { games, type RoomMeta } from '../games/registry';

const SAVED_KEY = 'mg.player';

interface Saved {
  sessionId: string;
  playerId: string;
  token: string;
  nickname: string;
}

interface PlayerState extends RoomMeta {
  me: { id: string; nickname: string };
  view: unknown;
}

type Stage = 'pin' | 'nickname' | 'connecting' | 'game' | 'kicked' | 'closed';

const loadSaved = (): Saved | null => {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
};
const save = (s: Saved) => localStorage.setItem(SAVED_KEY, JSON.stringify(s));
const clearSaved = () => localStorage.removeItem(SAVED_KEY);

export default function PlayPage() {
  const { t } = useTranslation();
  const initialPin = new URLSearchParams(window.location.search).get('pin')?.replace(/\D/g, '').slice(0, 6) ?? '';
  const [stage, setStageState] = useState<Stage>(loadSaved() ? 'connecting' : 'pin');
  const stageRef = useRef(stage);
  const setStage = (s: Stage) => {
    stageRef.current = s;
    setStageState(s);
  };
  const [pin, setPin] = useState(initialPin);
  const [nickname, setNickname] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(true);
  const [state, setState] = useState<PlayerState | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const clock = useRef(new Clock()).current;

  useWakeLock(stage === 'game');

  useEffect(() => {
    const s = createSocket();
    socketRef.current = s;

    s.on('connect', async () => {
      setConnected(true);
      void clock.sync(s);
      const saved = loadSaved();
      if (saved) {
        const res = await emitAck(s, 'player:resume', saved);
        if (res.ok) {
          setStage('game');
        } else {
          clearSaved();
          setState(null);
          setStage(res.error === 'kicked' ? 'kicked' : stageRef.current === 'game' ? 'closed' : 'pin');
        }
      } else if (stageRef.current === 'connecting') {
        setStage('pin');
      }
    });
    s.on('disconnect', () => setConnected(false));
    s.on('player:state', (p: PlayerState) => {
      clock.observe(p.serverNow);
      setState(p);
    });
    s.on('player:kicked', () => {
      clearSaved();
      setState(null);
      setStage('kicked');
    });
    s.on('room:closed', () => {
      clearSaved();
      setState(null);
      setStage('closed');
    });

    // Phones suspend sockets in the background; reconnect as soon as we're visible again.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !s.connected) s.connect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      s.close();
    };
  }, [clock]);

  const checkPin = useCallback(
    async (value: string) => {
      const s = socketRef.current;
      if (!s) return;
      if (!/^\d{6}$/.test(value)) return setError(t('errors.invalid_pin'));
      setBusy(true);
      setError(null);
      const res = await emitAck<{ ok: boolean; error?: string; title?: string }>(s, 'player:check', { pin: value });
      setBusy(false);
      if (!res.ok) return setError(res.error === 'not_found' ? t('play.notFound') : t(errorKey(res.error)));
      setTitle(res.title ?? '');
      setStage('nickname');
    },
    [t],
  );

  // A QR code link carries ?pin=; check it once the socket is up.
  const autoChecked = useRef(false);
  useEffect(() => {
    if (autoChecked.current || stage !== 'pin' || initialPin.length !== 6 || !connected) return;
    autoChecked.current = true;
    void checkPin(initialPin);
  }, [stage, initialPin, connected, checkPin]);

  const onPin = (e: FormEvent) => {
    e.preventDefault();
    void checkPin(pin);
  };

  const onNickname = async (e: FormEvent) => {
    e.preventDefault();
    const s = socketRef.current;
    if (!s) return;
    setBusy(true);
    setError(null);
    const res = await emitAck<{ ok: boolean; error?: string; sessionId?: string; playerId?: string; token?: string }>(s, 'player:join', {
      pin,
      nickname,
    });
    setBusy(false);
    if (!res.ok) return setError(t(errorKey(res.error === 'not_found' ? 'not_found' : res.error)));
    save({ sessionId: res.sessionId!, playerId: res.playerId!, token: res.token!, nickname: nickname.trim() });
    setStage('game');
  };

  const exitGame = () => {
    socketRef.current?.emit('player:leave', {});
    clearSaved();
    setState(null);
    setPin('');
    setNickname('');
    setError(null);
    setStage('pin');
  };

  if (stage === 'kicked' || stage === 'closed') {
    return (
      <FullScreenMessage title={stage === 'kicked' ? t('play.kicked') : t('play.closed')}>
        <Button variant="outline" onClick={exitGame}>
          {t('play.playAgain')}
        </Button>
      </FullScreenMessage>
    );
  }

  if (stage === 'game' || stage === 'connecting') {
    const ui = state ? games[state.gameType] : undefined;
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <header className="flex items-center justify-between">
          <Logo className="text-xl" />
          {state && (
            <span className="max-w-[60%] truncate text-sm text-muted">
              {t('play.playingAs')} <strong className="text-fg">{state.me.nickname}</strong>
            </span>
          )}
        </header>
        {!connected && (
          <p role="status" className="bg-live px-3 py-2 text-center text-sm font-bold text-ink">
            {t('play.reconnecting')}
          </p>
        )}
        {state && ui ? (
          <Suspense fallback={<Spinner />}>
            <ui.PlayerScreen
              view={state.view}
              meta={state}
              me={state.me}
              clock={clock}
              act={(action) => socketRef.current?.emit('player:action', action)}
              onExit={exitGame}
            />
          </Suspense>
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        )}
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <Logo className="text-2xl" />
        <LangToggle />
      </header>
      <div className="flex flex-1 flex-col justify-center gap-5">
        {stage === 'pin' ? (
          <form onSubmit={onPin} className="flex flex-col gap-4" noValidate>
            <h1 className="display text-6xl">{t('play.joinTitle')}</h1>
            <label htmlFor="pin" className="eyebrow mt-2">
              {t('play.pinLabel')}
            </label>
            <input
              id="pin"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={7}
              value={pin.length > 3 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              aria-describedby="pin-hint"
              className="num -mt-2 h-16 w-full border-0 border-b-[3px] border-accent bg-transparent text-5xl font-extrabold tracking-[0.12em] text-accent outline-none placeholder:text-line-strong"
              placeholder="000 000"
            />
            <p id="pin-hint" className="text-sm text-muted">
              {t('play.pinHint')}
            </p>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={busy || pin.length !== 6} className="min-h-14 text-xl">
              {t('play.join')}
            </Button>
          </form>
        ) : (
          <form onSubmit={onNickname} className="flex flex-col gap-4" noValidate>
            {title && <p className="eyebrow">{title}</p>}
            <h1 className="display text-5xl">{t('play.nicknameTitle')}</h1>
            <label htmlFor="nickname" className="eyebrow mt-2">
              {t('play.nicknameLabel')}
            </label>
            <input
              id="nickname"
              autoComplete="nickname"
              autoCapitalize="words"
              maxLength={20}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              aria-describedby="nick-hint"
              className="-mt-2 h-14 w-full border-0 border-b-[3px] border-fg bg-transparent text-3xl font-extrabold outline-none focus:border-accent"
            />
            <p id="nick-hint" className="text-sm text-muted">
              {t('play.nicknameHint')}
            </p>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={busy || nickname.trim().length === 0} className="min-h-14 text-xl">
              {t('play.enter')}
            </Button>
            <Button variant="ghost" onClick={() => { setStage('pin'); setError(null); }}>
              {t('common.back')}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
