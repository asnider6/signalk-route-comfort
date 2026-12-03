/** A small time-to-live map. The clock is injected so tests control it. */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresMs: number }>();

  constructor(
    private readonly now: () => number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): T | undefined {
    const e = this.entries.get(key);
    if (e === undefined) return undefined;
    if (this.now() >= e.expiresMs) {
      this.entries.delete(key);
      return undefined;
    }
    return e.value;
  }

  set(key: string, value: T): void {
    const now = this.now();
    for (const [k, e] of this.entries) if (now >= e.expiresMs) this.entries.delete(k);
    this.entries.set(key, { value, expiresMs: now + this.ttlMs });
  }

  get size(): number {
    return this.entries.size;
  }
}
