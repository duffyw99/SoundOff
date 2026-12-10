import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db/db';
import type { TickAuthorizer } from './auth';
import { processTick } from './processTick';

export interface TickRoutesOptions {
  db: Db;
  authorize: TickAuthorizer;
  /** Overridable clock for tests. */
  now?: () => Date;
  /** How long to wait for the database before giving up with a 500. Default 30 seconds. */
  timeoutMs?: number;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const ERROR_NAMES = { 401: 'Unauthorized', 403: 'Forbidden', 503: 'Service Unavailable' } as const;

/**
 * POST /internal/tick, called by Cloud Scheduler. Requests are authenticated before the body is
 * read, and the response says nothing about why a request was refused (the reason goes to the log).
 */
export const tickRoutes: FastifyPluginAsync<TickRoutesOptions> = async (app, options) => {
  // Cloud Scheduler sends POST with content-type application/octet-stream and no body. Fastify
  // would answer that with 415 unless we accept any content type (this only applies to this plugin).
  app.addContentTypeParser('*', (_request, payload, done) => {
    payload.on('error', done);
    payload.on('end', () => done(null, undefined));
    payload.resume();
  });

  app.addHook('onRequest', async (request, reply) => {
    const result = await options.authorize(request.headers.authorization);
    if (!result.ok) {
      request.log.warn({ reason: result.reason }, 'tick rejected');
      return reply.code(result.status).send({ error: ERROR_NAMES[result.status] });
    }
    return undefined;
  });

  app.post('/internal/tick', async (request, reply) => {
    const now = (options.now ?? (() => new Date()))();
    try {
      const result = await withTimeout(processTick(options.db, now), options.timeoutMs ?? 30_000);
      request.log.info(
        { changed: result.changed, count: result.count, slot: result.slot },
        'tick processed',
      );
      return { ok: true, ...result };
    } catch (err) {
      // A stuck or failing database must not leave the request hanging. The scheduler will try
      // again, and the slot check in processTick makes a late or repeated attempt harmless.
      request.log.error({ err }, 'tick failed');
      return reply.code(500).send({ error: 'Internal Server Error' });
    }
  });
};
