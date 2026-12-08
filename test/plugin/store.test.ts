import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createStore, type Assessment } from "../../src/plugin/store";
import { assessment } from "../helpers/assessment";

const tempDir = (): string => mkdtempSync(join(tmpdir(), "route-comfort-"));

describe("createStore", () => {
  it("saves and gets an assessment back", async () => {
    const store = createStore(join(tempDir(), "assessments"));
    const a = assessment();
    await store.save(a);
    expect(await store.get(a.id)).toEqual(a);
  });

  it("gives undefined for an id it does not have", async () => {
    expect(await createStore(tempDir()).get(randomUUID())).toBeUndefined();
  });

  it("lists newest first, filtered by route", async () => {
    const store = createStore(tempDir());
    const a = assessment({}, 1);
    const b = assessment({ routeId: "route-b" }, 2);
    const c = assessment({}, 3);
    for (const x of [a, b, c]) await store.save(x);
    expect((await store.list()).map((x) => x.id)).toEqual([c.id, b.id, a.id]);
    expect((await store.list({ routeId: "route-a" })).map((x) => x.id)).toEqual([c.id, a.id]);
  });

  it("keeps only the newest maxKept", async () => {
    const dir = tempDir();
    const store = createStore(dir, 50);
    const saved: Assessment[] = [];
    for (let i = 0; i < 51; i++) {
      const a = assessment({}, i);
      saved.push(a);
      await store.save(a);
    }
    expect(await store.get(saved[0]?.id ?? "")).toBeUndefined();
    expect(await store.get(saved[1]?.id ?? "")).toBeDefined();
    expect(readdirSync(dir)).toHaveLength(50);
  });

  it("refuses ids that are not UUIDs, so a path can never leave the directory", async () => {
    const parent = tempDir();
    writeFileSync(join(parent, "etc.json"), JSON.stringify(assessment()));
    const store = createStore(join(parent, "store"));
    expect(await store.get("../etc")).toBeUndefined();
    await expect(store.save(assessment({ id: "../etc" }))).rejects.toThrow(/not a valid assessment id/);
    expect(await store.delete("../etc")).toBe(false);
  });

  it("deletes", async () => {
    const store = createStore(tempDir());
    const a = assessment();
    await store.save(a);
    expect(await store.delete(a.id)).toBe(true);
    expect(await store.get(a.id)).toBeUndefined();
    expect(await store.delete(a.id)).toBe(false);
  });

  it("skips a damaged file instead of failing the list", async () => {
    const dir = tempDir();
    const store = createStore(dir);
    const a = assessment();
    await store.save(a);
    writeFileSync(join(dir, `${randomUUID()}.json`), "{ not json");
    expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
  });

  it("skips a file that is JSON but not an assessment, and still saves", async () => {
    const dir = tempDir();
    const store = createStore(dir);
    writeFileSync(join(dir, `${randomUUID()}.json`), JSON.stringify({ hello: "world" }));
    const a = assessment();
    await store.save(a);
    expect((await store.list()).map((x) => x.id)).toEqual([a.id]);
  });

  // A v1 document: no schemaVersion, and a score and ranking this plugin no longer makes.
  const v1 = (): { id: string; routeId: string; createdAt: string; ranking: unknown[] } => ({
    id: randomUUID(),
    routeId: "route-a",
    createdAt: "2026-12-01T00:00:00.000Z",
    ranking: [],
  });

  it("does not list or get a schema 1 document", async () => {
    const dir = tempDir();
    const old = v1();
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.list()).toEqual([]);
    expect(await store.get(old.id)).toBeUndefined();
  });

  it("removes a schema 1 document from disk when it saves", async () => {
    const dir = tempDir();
    const old = v1();
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    const a = assessment();
    await store.save(a);
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
    expect(readdirSync(dir)).toEqual([`${a.id}.json`]);
  });

  it("removes a document of another schema version, but leaves a file that does not parse alone", async () => {
    const dir = tempDir();
    const future = { ...v1(), schemaVersion: 5 };
    const damaged = randomUUID();
    writeFileSync(join(dir, `${future.id}.json`), JSON.stringify(future));
    writeFileSync(join(dir, `${damaged}.json`), "{ not json");
    await createStore(dir).save(assessment());
    expect(existsSync(join(dir, `${future.id}.json`))).toBe(false);
    expect(existsSync(join(dir, `${damaged}.json`))).toBe(true);
  });

  it("skips a schema 3 document, which had a source on every rating, and cleans it up on save", async () => {
    const dir = tempDir();
    const old = { ...assessment(), schemaVersion: 3 };
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.get(old.id)).toBeUndefined();
    await store.save(assessment());
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
  });

  it("skips a schema 2 document and cleans it up on save", async () => {
    const dir = tempDir();
    const old = { ...v1(), schemaVersion: 2 };
    writeFileSync(join(dir, `${old.id}.json`), JSON.stringify(old));
    const store = createStore(dir);
    expect(await store.list()).toEqual([]);
    expect(await store.get(old.id)).toBeUndefined();
    await store.save(assessment());
    expect(existsSync(join(dir, `${old.id}.json`))).toBe(false);
  });

  it("keeps a document of the current schema that it did not write", async () => {
    const dir = tempDir();
    const other = assessment({}, 5);
    writeFileSync(join(dir, `${other.id}.json`), JSON.stringify(other));
    const store = createStore(dir);
    await store.save(assessment({}, 6));
    expect(await store.get(other.id)).toEqual(other);
  });
});
