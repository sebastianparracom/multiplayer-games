import { Suspense, useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Socket } from 'socket.io-client';
import { FullScreenMessage, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { Clock, createSocket, emitAck } from '../lib/socket';
import { games, type RoomMeta } from '../games/registry';

interface HostState extends RoomMeta {
  view: unknown;
}

/**
 * The host screen is designed on a 1920×1080 grid. Scaling the root font size
 * keeps every rem-based size proportional to the window, so it looks the same
 * on a laptop or a projector, and through a screen share.
 */
function useStageScale() {
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.fontSize;
    html.style.fontSize = 'min(calc(100vw / 120), calc(100vh / 67.5))';
    return () => {
      html.style.fontSize = prev;
    };
  }, []);
}

export default function HostPage() {
  const { sessionId } = useParams();
  const { me, loading } = useAuth();
  const { t } = useTranslation();
  const [state, setState] = useState<HostState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const socketRef = useRef<Socket | null>(null);
  const clock = useRef(new Clock()).current;
  useStageScale();

  useEffect(() => {
    if (!me || !sessionId) return;
    const s = createSocket();
    socketRef.current = s;
    s.on('connect', async () => {
      setConnected(true);
      void clock.sync(s);
      const res = await emitAck(s, 'host:attach', { sessionId });
      if (!res.ok) setError(res.error ?? 'not_found');
    });
    s.on('disconnect', () => setConnected(false));
    s.on('host:state', (p: HostState) => {
      clock.observe(p.serverNow);
      setState(p);
    });
    return () => {
      s.close();
    };
  }, [me, sessionId, clock]);

  if (loading) return <FullScreenMessage title={t('common.loading')} />;
  if (!me) return <Navigate to={`/app/login?next=${encodeURIComponent(`/host/${sessionId}`)}`} replace />;
  if (error) return <FullScreenMessage title={t('host.notAllowed')} />;
  if (!state) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  }

  const ui = games[state.gameType];
  if (!ui) return <FullScreenMessage title={t('errors.generic')} />;
  const joinUrl = `${window.location.origin}/?pin=${state.pin}`;

  return (
    <main className="relative min-h-dvh">
      {!connected && (
        <p role="status" className="absolute inset-x-0 top-0 z-10 bg-live py-1 text-center text-sm font-bold text-ink">
          {t('play.reconnecting')}
        </p>
      )}
      <Suspense fallback={<Spinner />}>
        <ui.HostScreen
          view={state.view}
          meta={state}
          clock={clock}
          joinUrl={joinUrl}
          command={(cmd) => socketRef.current?.emit('host:command', cmd)}
          kick={(playerId) => socketRef.current?.emit('host:kick', { playerId })}
        />
      </Suspense>
    </main>
  );
}
