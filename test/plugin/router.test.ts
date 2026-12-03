import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginRouter } from '@signalk/server-api';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { registerRoutes } from '../../src/plugin/router';
import { ServiceError, type AssessmentService } from '../../src/plugin/service';
import { createStore } from '../../src/plugin/store';
import { assessment } from '../helpers/assessment';

/** An express router standing in for Signal K's PluginRouter; records the access level of each route. */
function pluginRouter(levels: string[]): PluginRouter {
  const router = express.Router();
  return Object.assign(router, {
    access(level: string) {
      const scoped = {
        get: (path: string, ...h: express.RequestHandler[]) => (levels.push(`GET ${path} ${level}`), router.get(path, ...h), scoped),
        post: (path: string, ...h: express.RequestHandler[]) => (levels.push(`POST ${path} ${level}`), router.post(path, ...h), scoped),
        put: () => scoped,
        patch: () => scoped,
        delete: () => scoped,
      };
      return scoped;
    },
  });
}

function setup() {
  const store = createStore(mkdtempSync(join(tmpdir(), 'route-comfort-')));
  const service: AssessmentService = {
    async assess(req) {
      if (req.routeId === 'nowhere') throw new ServiceError(404, 'No route "nowhere"');
      if (req.routeId === 'boom') throw new Error('kaboom');
      const a = assessment({ routeId: req.routeId });
      await store.save(a);
      return a;
    },
  };
  const levels: string[] = [];
  const router = pluginRouter(levels);
  registerRoutes(router, service, store);
  const app = express();
  app.use(express.json());
  app.use(router);
  return { app, store, levels };
}

describe('registerRoutes', () => {
  it('POST /assess returns the new assessment and its id', async () => {
    const { app } = setup();
    const res = await request(app).post('/assess').send({ routeId: 'route-a' });
    expect(res.status).toBe(200);
    const body = res.body as { assessmentId: string; assessment: { id: string } };
    expect(body.assessmentId).toBe(body.assessment.id);
  });

  it('POST /assess passes the service status and message through', async () => {
    const res = await request(setup().app).post('/assess').send({ routeId: 'nowhere' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'No route "nowhere"' });
  });

  it('POST /assess 400s a body that is not an object', async () => {
    const res = await request(setup().app).post('/assess').set('Content-Type', 'application/json').send('[1]');
    expect(res.status).toBe(400);
  });

  it('POST /assess 500s an unexpected failure without leaking a stack', async () => {
    const res = await request(setup().app).post('/assess').send({ routeId: 'boom' });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'kaboom' });
  });

  it('GET /assessments/:id returns one or 404s', async () => {
    const { app, store } = setup();
    const a = assessment();
    await store.save(a);
    expect((await request(app).get(`/assessments/${a.id}`)).body).toEqual(a);
    expect((await request(app).get(`/assessments/${randomUUID()}`)).status).toBe(404);
    expect((await request(app).get('/assessments/..%2Fetc')).status).toBe(404);
  });

  it('GET /assessments?routeId= lists only that route, newest first, as summaries', async () => {
    const { app, store } = setup();
    const a = assessment({ routeId: 'x' }, 1);
    const b = assessment({ routeId: 'y' }, 2);
    const c = assessment({ routeId: 'x' }, 3);
    for (const s of [a, b, c]) await store.save(s);
    const res = await request(app).get('/assessments').query({ routeId: 'x' });
    const body = res.body as { id: string; departures?: unknown }[];
    expect(body.map((s) => s.id)).toEqual([c.id, a.id]);
    expect(body[0]).toMatchObject({ id: c.id, routeId: 'x', routeName: c.routeName, createdAt: c.createdAt });
    expect(body[0]?.departures).toBeUndefined();
    expect(((await request(app).get('/assessments')).body as unknown[]).length).toBe(3);
  });

  it('lets crew assess and read, not just admins', () => {
    const { levels } = setup();
    expect(levels).toEqual(['POST /assess readwrite', 'GET /assessments/:id readonly', 'GET /assessments readonly']);
  });
});
