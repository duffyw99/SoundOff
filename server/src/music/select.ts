import { MusicUnavailableError, type MusicProvider } from './provider';
import { createFakeProvider } from './fake';
import { createYouTubeProvider } from './youtube';

export interface MusicSelection {
  provider: MusicProvider;
  /** Things worth a warning at startup. */
  warnings: string[];
}

const isPlaceholder = (value: string) => value.startsWith('replace-me');

/** A provider for a server that has no YouTube key: it starts, and refuses lookups clearly. */
function createUnconfiguredProvider(): MusicProvider {
  return {
    kind: 'unconfigured',
    async lookup() {
      throw new MusicUnavailableError('Song lookup is not set up on this server yet.');
    },
  };
}

/**
 * Chooses the music provider from the environment.
 *  - A real YouTube key means the real provider.
 *  - No key in development means the fake provider, so nothing needs setting up.
 *  - No key in production means the server still starts but every lookup is refused.
 *  - `MUSIC_PROVIDER=fake` forces the fake provider, and is refused in production, where it would
 *    let anything through without checking it.
 */
export function selectMusicProvider(env: Record<string, string | undefined>): MusicSelection {
  const production = env.NODE_ENV === 'production';
  const wanted = env.MUSIC_PROVIDER?.trim() || undefined;
  if (wanted !== undefined && wanted !== 'youtube' && wanted !== 'fake') {
    throw new Error('MUSIC_PROVIDER must be "youtube" or "fake".');
  }
  if (wanted === 'fake') {
    if (production) throw new Error('MUSIC_PROVIDER=fake is not allowed in production.');
    return {
      provider: createFakeProvider(),
      warnings: ['Using the fake music provider: songs are not checked against YouTube.'],
    };
  }

  const key = env.YOUTUBE_API_KEY?.trim();
  if (key && !isPlaceholder(key))
    return { provider: createYouTubeProvider({ apiKey: key }), warnings: [] };

  if (!production && wanted !== 'youtube') {
    return {
      provider: createFakeProvider(),
      warnings: ['YOUTUBE_API_KEY is not set: using the fake music provider.'],
    };
  }
  return {
    provider: createUnconfiguredProvider(),
    warnings: ['YOUTUBE_API_KEY is not set: song submissions will be refused.'],
  };
}
