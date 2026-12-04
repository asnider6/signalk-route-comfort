/** Where a value came from: typed in by the owner, or estimated (with a label saying how). */
export type Provenance =
  | { readonly kind: 'entered' }
  | { readonly kind: 'estimated'; readonly from: string };

export interface Valued<T> {
  readonly value: T;
  readonly provenance: Provenance;
}

export const entered = <T>(value: T): Valued<T> => ({ value, provenance: { kind: 'entered' } });

export const estimated = <T>(value: T, from: string): Valued<T> => ({
  value,
  provenance: { kind: 'estimated', from },
});
