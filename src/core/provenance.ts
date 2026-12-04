/** Where a value came from, most to least trusted. */
export type Provenance =
  | { readonly kind: 'entered' }
  | { readonly kind: 'signalK'; readonly path: string }
  | { readonly kind: 'model'; readonly model: string }
  | { readonly kind: 'estimated'; readonly from: string };

export interface Valued<T> {
  readonly value: T;
  readonly provenance: Provenance;
}

export const entered = <T>(value: T): Valued<T> => ({ value, provenance: { kind: 'entered' } });

export const fromSignalK = <T>(value: T, path: string): Valued<T> => ({
  value,
  provenance: { kind: 'signalK', path },
});

export const fromModel = <T>(value: T, model: string): Valued<T> => ({
  value,
  provenance: { kind: 'model', model },
});

export const estimated = <T>(value: T, from: string): Valued<T> => ({
  value,
  provenance: { kind: 'estimated', from },
});
