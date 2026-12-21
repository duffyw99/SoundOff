import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE_SETTINGS, THEME_PRESETS } from '@soundoff/shared';
import { toLocalInput } from '../../format';
import {
  fakeServer,
  leagueFixture,
  meFixture,
  renderApp,
  reply,
  roundsFixture,
} from '../../testing';

afterEach(() => vi.unstubAllGlobals());

const base = {
  'GET /api/me': () => meFixture(),
  'GET /api/leagues/:id/requests': [],
};
const unlaunched = { launched: false, rounds: [] };
const DAY = 24 * 60 * 60 * 1000;
const inDays = (n: number) => toLocalInput(new Date(Date.now() + n * DAY));
const setStart = (value: string) =>
  fireEvent.change(screen.getByLabelText('Round 1 opens'), { target: { value } });

describe('launch form', () => {
  it('previews the schedule and explains each choice in one line', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByRole('heading', { name: 'Launch the league' })).toBeInTheDocument();
    expect(
      screen.getByText(/10 rounds, each with 3 days to submit songs and 4 days to vote/),
    ).toBeInTheDocument();
    expect(screen.getByText(/changes nothing else/)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Pacing'), 'dynamic');
    expect(screen.getByText(/moves everything after it earlier/)).toBeInTheDocument();

    await userEvent.click(screen.getByText('See every round'));
    expect(screen.getAllByText(/^Round \d+$/)).toHaveLength(10);
    expect(screen.getAllByText('Theme: admins')).toHaveLength(10);
  });

  it('shows which rounds admins set and which winners set in King of the Hill', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.selectOptions(
      await screen.findByLabelText('Who picks the themes'),
      'kingOfTheHill',
    );
    expect(screen.getByText(/you set the themes for rounds 1 and 2/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('See every round'));
    expect(screen.getAllByText('Theme: admins')).toHaveLength(2);
    expect(screen.getByText('Theme: winner of round 1')).toBeInTheDocument();
    expect(screen.getByText('Theme: winner of round 8')).toBeInTheDocument();
  });

  it('says so when a King of the Hill league is too short for winners to matter', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture({
        settings: { ...DEFAULT_LEAGUE_SETTINGS, rounds: 2 },
      }),
      'GET /api/leagues/:id/rounds': unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.selectOptions(
      await screen.findByLabelText('Who picks the themes'),
      'kingOfTheHill',
    );
    expect(screen.getByText(/with only 2 rounds, you set every theme/)).toBeInTheDocument();
  });

  it('refuses a start in the past or more than a year away, with the reason next to the field', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    await screen.findByLabelText('Round 1 opens');
    setStart(inDays(-2));
    expect(screen.getByText('The start time has already passed.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review and launch' }));
    expect(screen.queryByRole('group', { name: 'Confirm launch' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Round 1 opens')).toHaveFocus();

    setStart(inDays(400));
    expect(screen.getByText(/more than a year away/)).toBeInTheDocument();
    expect(screen.queryByText('See every round')).not.toBeInTheDocument();

    setStart('');
    expect(screen.getByText('Choose a valid start date and time.')).toBeInTheDocument();
  });

  it('asks before launching, saves the choices, then launches at the chosen moment', async () => {
    const start = inDays(10);
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
      'PATCH /api/leagues/:id': leagueFixture(),
      'POST /api/leagues/:id/launch': roundsFixture(10),
    });
    renderApp('/leagues/l1/rounds');
    await screen.findByLabelText('Round 1 opens');
    setStart(start);
    await userEvent.selectOptions(screen.getByLabelText('Pacing'), 'dynamic');
    await userEvent.selectOptions(screen.getByLabelText('Who picks the themes'), 'kingOfTheHill');

    await userEvent.click(screen.getByRole('button', { name: 'Review and launch' }));
    const confirm = screen.getByRole('group', { name: 'Confirm launch' });
    expect(within(confirm).getByText(/cannot be changed/)).toBeInTheDocument();
    expect(calls.some((c) => c.method !== 'GET')).toBe(false);

    await userEvent.click(within(confirm).getByRole('button', { name: 'Not yet' }));
    expect(screen.queryByRole('group', { name: 'Confirm launch' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Review and launch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Launch league' }));

    expect(await screen.findByRole('heading', { name: 'Rounds' })).toBeInTheDocument();
    const writes = calls.filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([
      'PATCH /api/leagues/l1',
      'POST /api/leagues/l1/launch',
    ]);
    expect(writes[0]?.body).toEqual({
      settings: { pacing: 'dynamic', themeStyle: 'kingOfTheHill' },
    });
    expect(writes[1]?.body).toEqual({ startsAt: new Date(start).toISOString() });
  });

  it('does not rewrite settings that did not change', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
      'POST /api/leagues/:id/launch': roundsFixture(10),
    });
    renderApp('/leagues/l1/rounds');
    await screen.findByLabelText('Round 1 opens');
    await userEvent.click(screen.getByRole('button', { name: 'Review and launch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Launch league' }));
    await screen.findByRole('heading', { name: 'Rounds' });
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('shows the server’s reason when launching fails, and keeps the form', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': unlaunched,
      'POST /api/leagues/:id/launch': () =>
        reply(409, { error: 'This league has already been launched.' }),
    });
    renderApp('/leagues/l1/rounds');
    await screen.findByLabelText('Round 1 opens');
    await userEvent.click(screen.getByRole('button', { name: 'Review and launch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Launch league' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been launched');
    expect(screen.getByRole('button', { name: 'Review and launch' })).toBeInTheDocument();
  });

  it('offers a retry when the rounds cannot be loaded', async () => {
    let attempts = 0;
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'GET /api/leagues/:id/rounds': () =>
        ++attempts === 1 ? reply(500, { error: 'Broke.' }) : unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByRole('alert')).toHaveTextContent('Broke.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Launch the league' })).toBeInTheDocument();
  });
});

describe('round list and theme editor', () => {
  const launched = leagueFixture({ launched: true });

  it('lists every round with its state, dates and theme', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(3, (i) => ({
        phase: i === 1 ? 'voting' : 'scheduled',
        theme: i === 1 ? { title: 'Opening night', description: 'Anything goes.' } : null,
        themeSetBy: i === 1 ? 'admin' : undefined,
      })),
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByRole('heading', { name: 'Round 1' })).toBeInTheDocument();
    expect(screen.getByText('Voting')).toBeInTheDocument();
    expect(screen.getAllByText('Not open yet')).toHaveLength(2);
    expect(screen.getByText('Opening night')).toBeInTheDocument();
    expect(screen.getByText('Anything goes.')).toBeInTheDocument();
    expect(screen.getByText(/2 rounds still need a theme/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit theme for round 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set theme for round 2' })).toBeInTheDocument();
  });

  it('starts from a preset, lets the admin change it, and saves', async () => {
    const preset = THEME_PRESETS[0]!;
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(2),
      'PATCH /api/leagues/:id/rounds/:index/theme': ({ body, params }) =>
        roundsFixture(2, (i) => ({
          theme: i === Number(params.index) ? body : null,
          themeSetBy: 'admin',
        })),
    });
    renderApp('/leagues/l1/rounds');
    const open = await screen.findByRole('button', { name: 'Set theme for round 2' });
    await userEvent.click(open);

    expect(screen.getByLabelText('Title')).toHaveFocus();
    await userEvent.selectOptions(screen.getByLabelText('Start from a preset'), preset.id);
    expect(screen.getByLabelText('Title')).toHaveValue(preset.title);
    expect(screen.getByLabelText('Description')).toHaveValue(preset.description);

    await userEvent.clear(screen.getByLabelText('Title'));
    await userEvent.type(screen.getByLabelText('Title'), 'My own theme');
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));

    expect(await screen.findByText('My own theme')).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.path).toBe('/api/leagues/l1/rounds/2/theme');
    expect(patch?.body).toEqual({ title: 'My own theme', description: preset.description });
    // The editor closes and focus returns to the button that opened it.
    expect(screen.queryByRole('button', { name: 'Save theme' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Edit theme for round 2' })).toHaveFocus(),
    );
  });

  it('presets are grouped by category', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(1),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: 'Set theme for round 1' }));
    const groups = screen.getByLabelText('Start from a preset').querySelectorAll('optgroup');
    expect([...groups].map((g) => g.label)).toEqual([
      'Rules and constraints',
      'Vibe and situation',
      'Personal and storytelling',
      'Challenge and niche',
    ]);
  });

  it('shows problems next to the field and sends nothing', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(1),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: 'Set theme for round 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));
    expect(screen.getByText('Enter a title for the theme.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Title')).toHaveFocus();

    await userEvent.type(screen.getByLabelText('Title'), 'x'.repeat(61));
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));
    expect(screen.getByText(/title to 60 characters/)).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Title'));
    await userEvent.type(screen.getByLabelText('Title'), 'Fine');
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'y'.repeat(301) } });
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));
    expect(screen.getByText(/description to 300 characters/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('shows the reason when saving is refused, and keeps what was typed', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(1),
      'PATCH /api/leagues/:id/rounds/:index/theme': () =>
        reply(403, { error: 'You cannot change this theme.' }),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: 'Set theme for round 1' }));
    await userEvent.type(screen.getByLabelText('Title'), 'Keep me');
    await userEvent.click(screen.getByRole('button', { name: 'Save theme' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot change this theme');
    expect(screen.getByLabelText('Title')).toHaveValue('Keep me');
  });

  it('can be cancelled without sending anything', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(1),
    });
    renderApp('/leagues/l1/rounds');
    await userEvent.click(await screen.findByRole('button', { name: 'Set theme for round 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Set theme for round 1' })).toHaveFocus(),
    );
  });

  it('hides the edit button for rounds that have opened', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(2, (i) => ({
        phase: i === 1 ? 'submission' : 'scheduled',
        canEditTheme: i === 2,
        theme: { title: `T${i}`, description: '' },
      })),
    });
    renderApp('/leagues/l1/rounds');
    await screen.findByText('T1');
    expect(screen.queryByRole('button', { name: /theme for round 1/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /theme for round 2/ })).toBeInTheDocument();
  });

  it('King of the Hill: only rounds 1 and 2 count as needing an admin, and winners’ themes are labelled', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture({
        launched: true,
        settings: { ...DEFAULT_LEAGUE_SETTINGS, themeStyle: 'kingOfTheHill' },
      }),
      'GET /api/leagues/:id/rounds': roundsFixture(4, (i) => ({
        theme: i === 3 ? { title: 'Winner’s pick', description: '' } : null,
        themeSetBy: i === 3 ? 'winner' : undefined,
      })),
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByText(/2 rounds still need a theme/)).toBeInTheDocument();
    expect(screen.getByText('chosen by a winner')).toBeInTheDocument();
    expect(screen.getByText(/Waiting for the winner of round 2 to choose it/)).toBeInTheDocument();
  });

  it('marks themes that were filled in automatically', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': launched,
      'GET /api/leagues/:id/rounds': roundsFixture(1, () => ({
        phase: 'submission',
        canEditTheme: false,
        theme: { title: 'A color in the title', description: '' },
        themeSetBy: 'automatic',
      })),
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByText('picked automatically')).toBeInTheDocument();
  });
});

describe('who can see it', () => {
  it('sends plain members to the league overview, with no Rounds tab', async () => {
    fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture({ role: 'member' }),
      'GET /api/leagues/:id/rounds': unlaunched,
    });
    renderApp('/leagues/l1/rounds');
    expect(await screen.findByRole('heading', { name: 'Friday Picks' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Rounds' })).not.toBeInTheDocument();
  });

  it('gives admins a Rounds tab', async () => {
    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture() });
    renderApp('/leagues/l1');
    expect(await screen.findByRole('link', { name: 'Rounds' })).toHaveAttribute(
      'href',
      '/leagues/l1/rounds',
    );
    expect(screen.getByRole('link', { name: 'Launch the league' })).toBeInTheDocument();
  });
});

describe('settings after launch', () => {
  it('lets pacing and theme style be chosen before launch and sends them', async () => {
    const { calls } = fakeServer({
      ...base,
      'GET /api/leagues/:id': leagueFixture(),
      'PATCH /api/leagues/:id': leagueFixture(),
    });
    renderApp('/leagues/l1/settings');
    await userEvent.selectOptions(await screen.findByLabelText('Pacing'), 'dynamic');
    await userEvent.selectOptions(screen.getByLabelText('Who picks the themes'), 'kingOfTheHill');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const sent = calls.find((c) => c.method === 'PATCH')?.body as {
      settings: Record<string, unknown>;
    };
    expect(sent.settings).toMatchObject({
      pacing: 'dynamic',
      themeStyle: 'kingOfTheHill',
      rounds: 10,
    });
  });

  it('locks what the schedule was built from once the league is launched', async () => {
    fakeServer({ ...base, 'GET /api/leagues/:id': leagueFixture({ launched: true }) });
    renderApp('/leagues/l1/settings');
    for (const label of [
      'Rounds',
      'Days to submit songs',
      'Days to vote',
      'Pacing',
      'Who picks the themes',
    ]) {
      expect(await screen.findByLabelText(label)).toBeDisabled();
    }
    expect(screen.getAllByText(/Locked because the league has been launched/)).toHaveLength(5);
    expect(screen.getByLabelText('Songs per player each round')).toBeEnabled();
    expect(screen.getByLabelText('Upvote points each player gets')).toBeEnabled();
  });
});
