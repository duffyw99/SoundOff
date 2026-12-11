import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { apiRoutes } from './api/routes';
import type { ApiOptions } from './api/options';
import { tickRoutes, type TickRoutesOptions } from './tick/routes';

export interface BuildAppOptions {
  logger?: FastifyServerOptions['logger'];
  /** Directory holding the built web app. When set, the server serves it. */
  staticDir?: string;
  /** When set, registers POST /internal/tick (called by Cloud Scheduler). */
  tick?: TickRoutesOptions;
  /** When set, registers the JSON API under /api (accounts, leagues, join requests). */
  api?: ApiOptions;
  /**
   * Which proxies in front of the server to believe about the client's address. `true` trusts all
   * of them. A function receives the proxy address and its position (0 is the nearest). Cloud
   * Run's front end is one proxy, so `(_address, hop) => hop < 1` trusts only it.
   */
  trustProxy?: boolean | ((address: string, hop: number) => boolean);
}

/** Builds the Fastify app without starting it, so tests can use `app.inject()`. */
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
  });

  // Guard: Cloud Run's front end reserves some URL paths that end in "z" (for example /healthz)
  // and returns a generic 404 for them. Fail fast if a route like that is ever added.
  app.addHook('onRoute', (route) => {
    if (/z\/?$/i.test(route.url)) {
      throw new Error(
        `Route ${route.url} ends in "z", a path style Cloud Run reserves. Rename it.`,
      );
    }
  });

  // Headers for every response. The referrer policy matters: the YouTube player needs the
  // page's origin to be sent as the referrer, so never set it to "no-referrer".
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
  });

  // Health check. Do NOT name it /healthz: Cloud Run reserves some paths ending in "z" and answers
  // them with its own 404 before the request reaches the container.
  app.get('/api/health', async () => ({ status: 'ok' }));

  if (options.api) {
    void app.register(apiRoutes, { ...options.api, prefix: '/api' });
  }

  if (options.tick) {
    void app.register(tickRoutes, options.tick);
  }

  if (options.staticDir) {
    void app.register(fastifyStatic, {
      root: options.staticDir,
      cacheControl: false,
      setHeaders(reply, filePath) {
        // Vite fingerprints files under /assets/, so they can be cached for a year.
        const immutable = /[\\/]assets[\\/]/.test(filePath);
        reply.header(
          'cache-control',
          immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });

    // Single-page app: browser navigations to unknown paths get index.html, but API paths and
    // requests for missing files still return 404.
    app.setNotFoundHandler((request, reply) => {
      const wantsHtml = request.headers.accept?.includes('text/html') ?? false;
      const isApi = ['/api', '/internal'].some(
        (prefix) => request.url === prefix || request.url.startsWith(`${prefix}/`),
      );
      if (request.method === 'GET' && wantsHtml && !isApi) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not Found' });
    });
  }

  return app;
}
