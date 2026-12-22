import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import type { InviteInfo, JoinRequestResponse } from '@soundoff/shared';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { TOKEN_FORMAT } from '../auth/tokens';
import { DomainError, HTTP_STATUS } from '../domain/errors';
import {
  cleanDisplayName,
  decideRequest,
  listBlocked,
  listPending,
  requestToJoin,
  unblock,
} from '../domain/joinRequests';
import {
  changeInvite,
  createLeague,
  deleteLeague,
  getInvite,
  getLeague,
  updateLeague,
} from '../domain/leagues';
import { buildMe, canCreateLeagues } from '../domain/me';
import {
  getResults,
  getStandings,
  recomputeResults,
  settleRevealedRounds,
} from '../domain/results';
import { getBallot, saveBallot, submitBallot } from '../domain/ballots';
import {
  editSong,
  getPlaylist,
  listMySubmissions,
  listRoundSongs,
  previewSong,
  submitSong,
  swapSong,
} from '../domain/submissions';
import { changeRound, launchLeague, listRounds, parseIndex, setRoundTheme } from '../domain/rounds';
import { settleRound } from '../domain/settle';
import { leaveLeague, listMembers, removeMember, setRole } from '../domain/members';
import { getAppConfig, bootstrapOwner } from '../domain/setup';
import { paths } from '../domain/paths';
import { recover, regenerateRecovery, signOut } from '../domain/users';
import { DEFAULT_RATE_LIMITS, type ApiOptions } from './options';
import {
  DEVICE_COOKIE,
  clearDeviceCookie,
  currentUser,
  requireUser,
  sameOriginOnly,
  setDeviceCookie,
} from './session';

type Params = Record<string, string>;

/** The body must be a JSON object. Individual fields are checked by the domain functions. */
function bodyOf(request: FastifyRequest): Record<string, unknown> {
  const body: unknown = request.body ?? {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new DomainError('invalid', 'The request body must be a JSON object.');
  }
  return body as Record<string, unknown>;
}

/** Compares secrets without revealing, through timing, how much of one was right. */
function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Everything under /api. Registered once; see `buildApp`. */
export const apiRoutes: FastifyPluginAsync<ApiOptions> = async (app: FastifyInstance, options) => {
  const { ctx } = options;
  const limits = options.rateLimits ?? DEFAULT_RATE_LIMITS;

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { global: false });
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (request) => sameOriginOnly(request));

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DomainError) {
      return reply.code(HTTP_STATUS[error.code]).send({ error: error.message, ...error.details });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429)
      return reply.code(429).send({ error: 'Too many requests. Please wait a moment.' });
    if (status !== undefined && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'Invalid request.' });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: 'Something went wrong.' });
  });

  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  // ---------------------------------------------------------------- public routes

  // One-time creation of the app owner. Absent entirely unless a setup token is configured.
  if (options.ownerSetupToken) {
    const expected = options.ownerSetupToken;
    app.post('/setup', limit(limits.setup), async (request, reply) => {
      const body = bodyOf(request);
      if (typeof body.setupToken !== 'string' || !sameSecret(body.setupToken, expected)) {
        throw new DomainError('unauthorized', 'That setup code is not correct.');
      }
      const displayName = cleanDisplayName(body.displayName);
      const owner = await bootstrapOwner(ctx, displayName);
      setDeviceCookie(reply, owner.deviceToken, options.secureCookies);
      return reply.code(201).send({
        user: { id: owner.userId, displayName },
        recoveryToken: owner.recoveryToken,
      });
    });
  }

  app.get<{ Params: Params }>(
    '/invites/:token',
    limit(limits.invite),
    async (request): Promise<InviteInfo> => {
      return getInvite(ctx, request.params.token ?? '');
    },
  );

  app.post<{ Params: Params }>(
    '/invites/:token/requests',
    limit(limits.join),
    async (request, reply): Promise<JoinRequestResponse> => {
      const body = bodyOf(request);
      const existing = await currentUser(ctx, request); // someone returning in the same browser
      const outcome = await requestToJoin(ctx, {
        inviteToken: request.params.token ?? '',
        displayName: body.displayName,
        userId: existing?.id,
      });
      if (outcome.newAccount) {
        setDeviceCookie(reply, outcome.newAccount.deviceToken, options.secureCookies);
      }
      const response: JoinRequestResponse = {
        status: outcome.status,
        leagueName: outcome.leagueName,
      };
      if (outcome.leagueId) response.leagueId = outcome.leagueId;
      if (outcome.recoveryToken) response.recoveryToken = outcome.recoveryToken;
      return response;
    },
  );

  app.post('/recover', limit(limits.recover), async (request, reply) => {
    const body = bodyOf(request);
    if (typeof body.token !== 'string' || !TOKEN_FORMAT.test(body.token)) {
      throw new DomainError('not-found', 'That recovery link is not valid.');
    }
    const account = await recover(ctx, body.token);
    setDeviceCookie(reply, account.deviceToken, options.secureCookies);
    return { user: { id: account.id, displayName: account.displayName } };
  });

  // ---------------------------------------------------------------- signed-in routes

  await app.register(async (secured) => {
    secured.addHook('preHandler', requireUser(ctx));
    const user = (request: FastifyRequest) => request.user as NonNullable<FastifyRequest['user']>;

    secured.get('/me', async (request) => buildMe(ctx, user(request), options.leagueCreation));

    secured.post('/me/recovery', async (request) => ({
      recoveryToken: await regenerateRecovery(ctx, user(request).id),
    }));

    secured.post('/me/signout', async (request, reply) => {
      await signOut(ctx, request.cookies[DEVICE_COOKIE]);
      clearDeviceCookie(reply, options.secureCookies);
      return { ok: true };
    });

    secured.post('/leagues', async (request, reply) => {
      const me = user(request);
      const config = await getAppConfig(ctx);
      const isOwner = config?.ownerUserId === me.id;
      const leagueCount = (await ctx.db.list(paths.memberships(me.id))).length;
      if (!canCreateLeagues(options.leagueCreation, isOwner, leagueCount)) {
        throw new DomainError('forbidden', 'You are not allowed to create leagues.');
      }
      const body = bodyOf(request);
      const league = await createLeague(ctx, me, { name: body.name, settings: body.settings });
      return reply.code(201).send(league);
    });

    secured.get<{ Params: Params }>('/leagues/:leagueId', async (request) =>
      getLeague(ctx, user(request).id, request.params.leagueId ?? ''),
    );

    secured.patch<{ Params: Params }>('/leagues/:leagueId', async (request) => {
      const body = bodyOf(request);
      return updateLeague(ctx, user(request).id, request.params.leagueId ?? '', {
        name: body.name,
        settings: body.settings,
      });
    });

    secured.delete<{ Params: Params }>('/leagues/:leagueId', async (request) => {
      const body = bodyOf(request);
      await deleteLeague(ctx, user(request).id, request.params.leagueId ?? '', body.name);
      return { ok: true };
    });

    secured.post<{ Params: Params }>('/leagues/:leagueId/invite/regenerate', async (request) => ({
      inviteToken: await changeInvite(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        'regenerate',
      ),
    }));

    secured.delete<{ Params: Params }>('/leagues/:leagueId/invite', async (request) => ({
      inviteToken: await changeInvite(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        'revoke',
      ),
    }));

    secured.get<{ Params: Params }>('/leagues/:leagueId/requests', async (request) =>
      listPending(ctx, user(request).id, request.params.leagueId ?? ''),
    );

    for (const decision of ['approve', 'block'] as const) {
      secured.post<{ Params: Params }>(
        `/leagues/:leagueId/requests/:userId/${decision}`,
        async (request) => {
          await decideRequest(ctx, {
            adminId: user(request).id,
            leagueId: request.params.leagueId ?? '',
            userId: request.params.userId ?? '',
            decision,
          });
          return { ok: true };
        },
      );
    }

    secured.get<{ Params: Params }>('/leagues/:leagueId/blocked', async (request) =>
      listBlocked(ctx, user(request).id, request.params.leagueId ?? ''),
    );

    secured.post<{ Params: Params }>(
      '/leagues/:leagueId/blocked/:userId/unblock',
      async (request) => {
        await unblock(ctx, {
          adminId: user(request).id,
          leagueId: request.params.leagueId ?? '',
          userId: request.params.userId ?? '',
        });
        return { ok: true };
      },
    );

    secured.get<{ Params: Params }>('/leagues/:leagueId/members', async (request) =>
      listMembers(ctx, user(request).id, request.params.leagueId ?? ''),
    );

    secured.delete<{ Params: Params; Querystring: { block?: string } }>(
      '/leagues/:leagueId/members/:userId',
      async (request) => {
        await removeMember(ctx, {
          actorId: user(request).id,
          leagueId: request.params.leagueId ?? '',
          userId: request.params.userId ?? '',
          block: request.query.block === 'true',
        });
        return { ok: true };
      },
    );

    secured.put<{ Params: Params }>('/leagues/:leagueId/members/:userId/role', async (request) => {
      await setRole(ctx, {
        actorId: user(request).id,
        leagueId: request.params.leagueId ?? '',
        userId: request.params.userId ?? '',
        role: bodyOf(request).role,
      });
      return { ok: true };
    });

    secured.post<{ Params: Params }>('/leagues/:leagueId/launch', async (request, reply) => {
      const result = await launchLeague(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        bodyOf(request).startsAt,
      );
      return reply.code(201).send(result);
    });

    secured.get<{ Params: Params }>('/leagues/:leagueId/rounds', async (request) => {
      // A round whose voting has closed gets its winner recorded before anyone reads the list,
      // so King of the Hill can see it (FR-9.6).
      await settleRevealedRounds(ctx, user(request).id, request.params.leagueId ?? '');
      return listRounds(ctx, user(request).id, request.params.leagueId ?? '');
    });

    secured.patch<{ Params: Params }>('/leagues/:leagueId/rounds/:index/theme', async (request) => {
      await settleRevealedRounds(ctx, user(request).id, request.params.leagueId ?? '');
      const body = bodyOf(request);
      return setRoundTheme(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        request.params.index,
        { title: body.title, description: body.description },
      );
    });

    for (const kind of ['advance', 'extend'] as const) {
      secured.post<{ Params: Params }>(
        `/leagues/:leagueId/rounds/:index/${kind}`,
        async (request) => {
          const leagueId = request.params.leagueId ?? '';
          const result = await changeRound(
            ctx,
            user(request).id,
            leagueId,
            request.params.index,
            kind,
            bodyOf(request),
          );
          // Ending voting early finalizes the drafts now (FR-7.6). Harmless for anything else.
          if (kind === 'advance')
            await settleRound(ctx, leagueId, parseIndex(request.params.index));
          return result;
        },
      );
    }

    // Each song lookup spends YouTube quota, so changes are limited per signed-in device.
    const submitLimit = {
      config: {
        rateLimit: {
          max: limits.submit ?? DEFAULT_RATE_LIMITS.submit ?? 20,
          timeWindow: '1 minute',
          keyGenerator: (request: FastifyRequest) =>
            `submit:${request.cookies[DEVICE_COOKIE] ?? request.ip}`,
        },
      },
    };

    secured.get<{ Params: Params }>('/leagues/:leagueId/rounds/:index/results', async (request) =>
      getResults(ctx, user(request).id, request.params.leagueId ?? '', request.params.index ?? ''),
    );

    secured.get<{ Params: Params }>('/leagues/:leagueId/standings', async (request) =>
      getStandings(ctx, user(request).id, request.params.leagueId ?? ''),
    );

    secured.post<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/results/recompute',
      async (request) =>
        recomputeResults(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
        ),
    );

    secured.post<{ Params: Params }>('/leagues/:leagueId/results/recompute', async (request) =>
      recomputeResults(ctx, user(request).id, request.params.leagueId ?? '', null),
    );

    secured.get<{ Params: Params }>('/leagues/:leagueId/rounds/:index/songs', async (request) =>
      listRoundSongs(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        request.params.index ?? '',
      ),
    );

    secured.get<{ Params: Params }>('/leagues/:leagueId/rounds/:index/playlist', async (request) =>
      getPlaylist(ctx, user(request).id, request.params.leagueId ?? '', request.params.index ?? ''),
    );

    secured.get<{ Params: Params }>('/leagues/:leagueId/rounds/:index/ballot', async (request) =>
      getBallot(ctx, user(request).id, request.params.leagueId ?? '', request.params.index ?? ''),
    );

    secured.put<{ Params: Params }>('/leagues/:leagueId/rounds/:index/ballot', async (request) =>
      saveBallot(
        ctx,
        user(request).id,
        request.params.leagueId ?? '',
        request.params.index ?? '',
        bodyOf(request),
      ),
    );

    secured.post<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/ballot/submit',
      async (request) =>
        submitBallot(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
          bodyOf(request),
        ),
    );

    secured.get<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/submissions/mine',
      async (request) =>
        listMySubmissions(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
        ),
    );

    secured.post<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/submissions/preview',
      submitLimit,
      async (request) =>
        previewSong(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
          bodyOf(request),
        ),
    );

    secured.post<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/submissions',
      submitLimit,
      async (request, reply) => {
        const result = await submitSong(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
          bodyOf(request),
        );
        return reply.code(201).send(result);
      },
    );

    secured.put<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/submissions/:submissionId',
      submitLimit,
      async (request) =>
        swapSong(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
          request.params.submissionId ?? '',
          bodyOf(request),
        ),
    );

    secured.patch<{ Params: Params }>(
      '/leagues/:leagueId/rounds/:index/submissions/:submissionId',
      submitLimit,
      async (request) =>
        editSong(
          ctx,
          user(request).id,
          request.params.leagueId ?? '',
          request.params.index ?? '',
          request.params.submissionId ?? '',
          bodyOf(request),
        ),
    );

    secured.post<{ Params: Params }>('/leagues/:leagueId/leave', async (request) => {
      await leaveLeague(ctx, user(request).id, request.params.leagueId ?? '');
      return { ok: true };
    });
  });
};
