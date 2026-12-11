import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const hmac = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** 6-digit PIN that never starts with 0, so it reads the same as a number. */
export function generatePin(taken: (pin: string) => boolean): string {
  for (let i = 0; i < 1000; i++) {
    const pin = String(randomInt(100_000, 1_000_000));
    if (!taken(pin)) return pin;
  }
  throw new Error('Could not allocate a PIN');
}

/** Small seeded PRNG (mulberry32) so a session's shuffles are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A short list in English and Spanish; matched on whole words after normalising.
const BLOCKED = [
  'fuck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'asshole', 'nigger', 'nigga', 'fag', 'faggot', 'whore', 'slut',
  'puta', 'puto', 'mierda', 'verga', 'pendejo', 'pendeja', 'marica', 'maricon', 'coño', 'cono', 'culo', 'gonorrea',
  'malparido', 'malparida', 'hijueputa', 'hdp', 'perra', 'zorra', 'polla', 'chupapija', 'pinga', 'cabron', 'cabrona',
];

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[0@]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/[5$]/g, 's');
}

/**
 * Whole-word match for every blocked word; long words are also caught when
 * glued to other text ("xxputaxx" no, "malparidoXD" yes), which avoids
 * blocking innocent names like "Calculo" or "Dickens".
 */
export function isNicknameAllowed(nickname: string): boolean {
  const n = normalize(nickname);
  const squashed = n.replace(/[^a-z]/g, '');
  return !BLOCKED.some((w) => {
    const word = normalize(w);
    if (new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(n)) return true;
    return word.length >= 6 && squashed.includes(word);
  });
}

export function cleanNickname(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  // Neutralise spreadsheet formulas and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
