import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { MeResponse } from '@soundoff/shared';
import { DEFAULT_LEAGUE_SETTINGS } from '@soundoff/shared';
import { App } from './App';
import { SessionProvider } from './session';

type Handler = (call: { body: unknown; params: Record<string, string> }) => unknown;
export interface Reply {
  status: number;
  body: unknown;
}
export const reply = (status: number, body: unknown): Reply => ({ status, body });

export interface FakeCall {
  method: string;
  path: string;
  body: unknown;
}

/**
 * Replaces fetch with routes like "GET /api/leagues/:id". A handler returns data (sent as 200)
 * or reply(status, body). Unmatched calls fail the test so nothing is silently ignored.
 */
type Route = Handler | Record<string, unknown> | unknown[];

export function fakeServer(routes: Record<string, Route>) {
  const calls: FakeCall[] = [];
  const compiled = Object.entries(routes).map(([key, handler]) => {
    const [method, pattern] = key.split(' ') as [string, string];
    const names: string[] = [];
    const regex = new RegExp(
      '^' +
        pattern.replace(/:([a-zA-Z]+)/g, (_m, n: string) => {
          names.push(n);
          return '([^/?]+)';
        }) +
        '(?:\\?.*)?$',
    );
    return { method, regex, names, handler };
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    for (const route of compiled) {
      const match = route.regex.exec(path);
      if (route.method === method && match) {
        const params = Object.fromEntries(
          route.names.map((n, i) => [n, decodeURIComponent(match[i + 1] ?? '')]),
        );
        const out =
          typeof route.handler === 'function'
            ? (route.handler as Handler)({ body, params })
            : route.handler;
        const r: Reply =
          out && typeof out === 'object' && 'status' in out && 'body' in out
            ? (out as Reply)
            : { status: 200, body: out };
        return new Response(JSON.stringify(r.body), {
          status: r.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export const meFixture = (over: Partial<MeResponse> = {}): MeResponse => ({
  user: { id: 'u-owner', displayName: 'Dana' },
  isOwner: true,
  canCreateLeagues: true,
  leagues: [{ id: 'l1', name: 'Friday Picks', role: 'owner', pendingRequests: 2 }],
  requests: [],
  ...over,
});

export const leagueFixture = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  name: 'Friday Picks',
  role: 'owner',
  createdAt: '2026-12-01T00:00:00.000Z',
  settings: DEFAULT_LEAGUE_SETTINGS,
  launched: false,
  inviteToken: 'T'.repeat(32),
  ...over,
});

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

/** A round as the rounds API returns it. Round 1 opens at `firstOpen`, three days of each phase. */
export function roundFixture(index: number, over: Record<string, unknown> = {}) {
  const day = 24 * 60 * 60 * 1000;
  const opens = Date.parse('2099-03-01T18:00:00.000Z') + (index - 1) * 7 * day;
  return {
    index,
    phase: 'scheduled',
    submissionOpensAt: new Date(opens).toISOString(),
    submissionClosesAt: new Date(opens + 3 * day).toISOString(),
    votingClosesAt: new Date(opens + 7 * day).toISOString(),
    version: 1,
    theme: null,
    canEditTheme: true,
    ...over,
  };
}

export const roundsFixture = (
  count: number,
  over: (index: number) => Record<string, unknown> = () => ({}),
) => ({
  launched: true,
  startsAt: '2099-03-01T18:00:00.000Z',
  rounds: Array.from({ length: count }, (_, i) => roundFixture(i + 1, over(i + 1))),
});
