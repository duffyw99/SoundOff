import type { Db } from '../db/db';
import type { MusicProvider } from '../music/provider';

/** What every domain operation needs. Passing it in makes time and randomness controllable in tests. */
export interface Ctx {
  db: Db;
  now: () => Date;
  /** Random URL-safe token with this many bytes of randomness. */
  token: (bytes?: number) => string;
  /** Server-side secret used to hash device and recovery tokens. */
  pepper: string;
  /** Checks pasted song links (the YouTube service, or a fake in tests and local development). */
  music: MusicProvider;
}
