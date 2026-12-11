import { io, type Socket } from 'socket.io-client';
import { useEffect, useState } from 'react';

export type Ack = { ok: boolean; error?: string; [k: string]: unknown };

export function createSocket(): Socket {
  return io({ path: '/socket.io', transports: ['websocket', 'polling'], reconnectionDelayMax: 4000 });
}

export function emitAck<T extends Ack = Ack>(socket: Socket, event: string, payload: unknown = {}, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve) => {
    socket.timeout(timeoutMs).emit(event, payload, (err: unknown, res: T) => {
      resolve(err ? ({ ok: false, error: 'network' } as T) : res);
    });
  });
}

/**
 * Estimates serverTime - localTime with a few round trips and keeps the
 * sample with the lowest latency, so timers match what the server enforces.
 */
export class Clock {
  private offset = 0;
  private bestRtt = Number.POSITIVE_INFINITY;

  async sync(socket: Socket, samples = 4): Promise<void> {
    for (let i = 0; i < samples; i++) {
      const t0 = Date.now();
      const res = await emitAck<Ack & { serverNow: number }>(socket, 'time:sync', {}, 4000);
      const t1 = Date.now();
      if (typeof res.serverNow !== 'number') continue;
      const rtt = t1 - t0;
      if (rtt < this.bestRtt) {
        this.bestRtt = rtt;
        this.offset = res.serverNow - (t0 + rtt / 2);
      }
    }
  }

  /** Called with every state message; improves the estimate when it looks better. */
  observe(serverNow: number) {
    const candidate = serverNow - Date.now();
    // A message can only arrive after it was sent, so the true offset is >= candidate.
    if (this.bestRtt === Number.POSITIVE_INFINITY || candidate > this.offset) this.offset = candidate;
  }

  now(): number {
    return Date.now() + this.offset;
  }
}

/** Seconds left until a server timestamp, re-rendering 4 times a second. */
export function useSecondsLeft(endsAt: number | null | undefined, clock: Clock): number | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!endsAt) return;
    const id = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - clock.now()) / 1000));
}

/** Keeps the phone screen awake while mounted, where supported. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        lock = await navigator.wakeLock.request('screen');
      } catch {
        /* not allowed (battery saver, iframe): ignore */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancelled) void request();
    };
    void request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

export function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}
