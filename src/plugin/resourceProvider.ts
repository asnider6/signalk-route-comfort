/**
 * The `routeAssessments` custom resource type (design §10), backed by the assessment store.
 * Read and delete only: assessments are made by POST /assess, never written through the Resources API.
 */
import type { ResourceProvider } from '@signalk/server-api';
import type { AssessmentStore } from './store';

export const RESOURCE_TYPE = 'routeAssessments';

/** The Resources API treats a rejection with code ENOENT as "not found". */
function notFound(id: string): Error {
  return Object.assign(new Error(`No route assessment ${id}`), { code: 'ENOENT' });
}

export function createAssessmentProvider(store: AssessmentStore): ResourceProvider {
  return {
    type: RESOURCE_TYPE,
    methods: {
      async listResources(query) {
        const routeId = typeof query.routeId === 'string' ? query.routeId : undefined;
        const list = await store.list(routeId === undefined ? {} : { routeId });
        return Object.fromEntries(list.map((a) => [a.id, a]));
      },
      async getResource(id, property) {
        const a = await store.get(id);
        if (a === undefined) throw notFound(id);
        if (property === undefined) return a;
        // The server passes a property path dotted ("departures.0.summary") and expects { value } back.
        let value: unknown = a;
        for (const key of property.split('.')) {
          if (typeof value !== 'object' || value === null || !Object.prototype.hasOwnProperty.call(value, key)) {
            throw notFound(`${id}/${property}`);
          }
          value = (value as Record<string, unknown>)[key];
        }
        return { value };
      },
      setResource() {
        return Promise.reject(new Error('assessments are created with POST /assess'));
      },
      async deleteResource(id) {
        if (!(await store.delete(id))) throw notFound(id);
      },
    },
  };
}
