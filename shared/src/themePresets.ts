/**
 * The preset theme library (FR-4.2). Original wording written for this project. Admins and
 * King of the Hill winners can use one as a starting point and edit it.
 */

export type ThemeCategory = 'rules' | 'vibe' | 'story' | 'challenge';

export const THEME_CATEGORY_LABELS: Record<ThemeCategory, string> = {
  rules: 'Rules and constraints',
  vibe: 'Vibe and situation',
  story: 'Personal and storytelling',
  challenge: 'Challenge and niche',
};

export interface ThemePreset {
  id: string;
  category: ThemeCategory;
  title: string;
  description: string;
}

const p = (
  id: string,
  category: ThemeCategory,
  title: string,
  description: string,
): ThemePreset => ({ id, category, title, description });

export const THEME_PRESETS: readonly ThemePreset[] = [
  // Rules and constraints
  p(
    'color-title',
    'rules',
    'A color in the title',
    'Any color counts. Shades like "indigo" or "crimson" are fine too.',
  ),
  p(
    'number-title',
    'rules',
    'A number in the title',
    'Written out ("Seven") or as digits both count.',
  ),
  p(
    'under-three',
    'rules',
    'Under three minutes',
    'Short and sharp. Count the video length, not the album version.',
  ),
  p('one-word', 'rules', 'A one-word title', 'The whole song title is a single word.'),
  p(
    'no-drums',
    'rules',
    'No drums allowed',
    'Pick a song with no drum kit or drum machine anywhere in it.',
  ),
  p(
    'year-you-were-born',
    'rules',
    'Released the year you were born',
    'Check the release year before you commit.',
  ),
  p(
    'instrumental',
    'rules',
    'Instrumentals only',
    'No lead vocals. Choirs and samples as texture are fine.',
  ),
  p(
    'place-name',
    'rules',
    'A place in the title',
    'A city, country, street, river, or made-up town that is named in the title.',
  ),
  p(
    'question-title',
    'rules',
    'A question as the title',
    'The title asks something, with or without a question mark.',
  ),
  p(
    'first-letter',
    'rules',
    'Starts with the same letter as your name',
    'Use the first letter of your own first name.',
  ),
  // Vibe and situation
  p(
    'rainy-drive',
    'vibe',
    'Music for a rainy drive',
    'Windshield wipers, gray skies, somewhere to be.',
  ),
  p(
    'workout',
    'vibe',
    'Last ten minutes of a workout',
    'The song that gets you through the final stretch.',
  ),
  p(
    'main-character',
    'vibe',
    'Main character walking in',
    'The song that plays when you enter the room in the movie of your life.',
  ),
  p('sunday-morning', 'vibe', 'Slow Sunday morning', 'Coffee, no plans, nowhere to be.'),
  p(
    'road-trip',
    'vibe',
    'Road trip singalong',
    'Everyone in the car knows the words, or will by the chorus.',
  ),
  p('late-night', 'vibe', 'Midnight and still awake', 'Quiet, a little restless, lights low.'),
  p('summer-start', 'vibe', 'The first warm day of the year', 'Windows down, jackets off.'),
  p('cleaning-house', 'vibe', 'Deep cleaning the house', 'Upbeat enough to keep the mop moving.'),
  p(
    'party-floor',
    'vibe',
    'A song that fills the dance floor',
    'It is 11 pm and this one comes on. People stand up.',
  ),
  p(
    'rainy-nap',
    'vibe',
    'Falling asleep on the couch',
    'Warm, soft, and a good place to doze off.',
  ),
  // Personal and storytelling
  p(
    'nostalgia',
    'story',
    'Your most nostalgic song',
    'Tell us in the comment where it takes you back to.',
  ),
  p(
    'first-concert',
    'story',
    'Something from your first concert',
    'Or the closest thing to it. The story is the fun part.',
  ),
  p(
    'desert-island',
    'story',
    'Desert island pick',
    'One song for the rest of your life. Defend it.',
  ),
  p(
    'embarrassing',
    'story',
    'A guilty pleasure you will admit to',
    'No explanations needed, but they are welcome.',
  ),
  p(
    'parents-played',
    'story',
    'What your parents played at home',
    'A song that was on in your house growing up.',
  ),
  p('changed-mind', 'story', 'A song you hated and now love', 'What changed?'),
  p(
    'someone-else',
    'story',
    'A song that reminds you of someone here',
    'Do not say who. We will guess at the reveal.',
  ),
  p(
    'last-year',
    'story',
    'The song of your last year',
    'The one you have played more than any other.',
  ),
  p(
    'wedding',
    'story',
    'Your first dance, or the one you would pick',
    'Real or imagined, you choose.',
  ),
  p('teenage', 'story', 'Your teenage bedroom soundtrack', 'Headphones on, door closed.'),
  // Challenge and niche
  p(
    'feature-better',
    'challenge',
    'The feature steals the show',
    'A guest appearance that outshines the main artist.',
  ),
  p(
    'cover-better',
    'challenge',
    'A cover better than the original',
    'Name the original in your comment.',
  ),
  p(
    'not-english',
    'challenge',
    'Not in English',
    'Sung in any other language. Feel free to explain what it means.',
  ),
  p('key-change', 'challenge', 'A dramatic key change', 'You will know it when the song lifts.'),
  p(
    'diss-track',
    'challenge',
    'A reply or a rebuttal',
    'A song answering another song, or a person, or a feeling.',
  ),
  p(
    'one-hit',
    'challenge',
    'A one-hit wonder at its best',
    'The artist never matched it, and that is fine.',
  ),
  p(
    'live-version',
    'challenge',
    'A live recording',
    'It has to be a live recording, with the crowd noise if there is any.',
  ),
  p(
    'theme-song',
    'challenge',
    'A TV theme tune',
    'Full-length, or the opening that everyone remembers.',
  ),
  p(
    'very-long',
    'challenge',
    'A song over seven minutes',
    'Worth every second. Check the league length limit first.',
  ),
  p('b-side', 'challenge', 'A B-side or deep cut', 'Not the single. The song the fans love.'),
];
