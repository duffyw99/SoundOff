export type DatabaseKind = 'firestore' | 'memory';

/**
 * Chooses the database from the environment. "memory" keeps everything in the running process, so
 * nothing needs installing for local development, and everything is lost when the server stops.
 * It is refused in production, where losing data on every restart would be a serious mistake.
 */
export function selectDatabase(env: Record<string, string | undefined>): DatabaseKind {
  const value = env.DATABASE?.trim() || 'firestore';
  if (value !== 'firestore' && value !== 'memory') {
    throw new Error('DATABASE must be "firestore" or "memory".');
  }
  if (value === 'memory' && env.NODE_ENV === 'production') {
    throw new Error('DATABASE=memory is not allowed in production.');
  }
  return value;
}
