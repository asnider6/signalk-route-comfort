/**
 * REST routes at the plugin's own path (design §10). Signal K makes plugin routes admin-only by default;
 * crew can run and read assessments, so these are opened to readwrite and readonly users.
 */
import type { PluginRouter } from '@signalk/server-api';
import type { Request, Response } from 'express';
import { ServiceError, type AssessRequest, type AssessmentService } from './service';
import type { AssessmentStore } from './store';

function fail(res: Response, e: unknown): void {
  const status = e instanceof ServiceError ? e.status : 500;
  res.status(status).json({ error: e instanceof Error ? e.message : String(e) });
}

export function registerRoutes(router: PluginRouter, service: AssessmentService, store: AssessmentStore): void {
  router.access('readwrite').post('/assess', (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      fail(res, new ServiceError(400, 'Request body must be a JSON object'));
      return;
    }
    service
      .assess(body as AssessRequest)
      .then((a) => res.json({ assessmentId: a.id, assessment: a }))
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  router.access('readonly').get('/assessments/:id', (req: Request, res: Response) => {
    const id = req.params.id ?? '';
    store
      .get(id)
      .then((a) => {
        if (a === undefined) fail(res, new ServiceError(404, `No assessment "${id}"`));
        else res.json(a);
      })
      .catch((e: unknown) => {
        fail(res, e);
      });
  });

  // A light index: the full documents can be large, so fetch one by id for the details.
  router.access('readonly').get('/assessments', (req: Request, res: Response) => {
    const routeId = typeof req.query.routeId === 'string' ? req.query.routeId : undefined;
    store
      .list(routeId === undefined ? {} : { routeId })
      .then((list) =>
        res.json(
          list.map((a) => ({
            id: a.id,
            routeId: a.routeId,
            routeName: a.routeName,
            createdAt: a.createdAt,
            forecast: a.forecast,
            ranking: a.ranking,
          })),
        ),
      )
      .catch((e: unknown) => {
        fail(res, e);
      });
  });
}
