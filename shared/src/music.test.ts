import { describe, expect, it } from 'vitest';
import { suggestArtist, youtubeThumbnailUrl } from './index';

describe('suggestArtist', () => {
  it.each([
    ['Some Artist - Topic', 'Some Artist'],
    ['Some Artist - topic', 'Some Artist'],
    ['Some Artist-Topic', 'Some Artist'],
    ['SomeArtistVEVO', 'SomeArtist'],
    ['Some Artist VEVO', 'Some Artist'],
    ['Some Artist vevo', 'Some Artist'],
    ['  Some   Artist  ', 'Some Artist'],
    ['The Topic Band', 'The Topic Band'], // "Topic" inside a name is kept
    ['Evo Records', 'Evo Records'],
    ['Official Artist Channel', 'Official Artist Channel'],
  ])('%s -> %s', (channel, artist) => {
    expect(suggestArtist(channel)).toBe(artist);
  });

  it('keeps a name that is only the suffix, and an empty name', () => {
    expect(suggestArtist('VEVO')).toBe('VEVO');
    expect(suggestArtist('- Topic')).toBe('- Topic');
    expect(suggestArtist('')).toBe('');
  });
});

describe('youtubeThumbnailUrl', () => {
  it('points at the standard preview image', () => {
    expect(youtubeThumbnailUrl('abcdefghijk')).toBe(
      'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
    );
  });
});
