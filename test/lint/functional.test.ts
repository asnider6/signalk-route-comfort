import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/** The functional-style rules are warnings for now; these tests check that each one is wired up. */
const eslint = new ESLint();
const RULES = [
  "functional/no-let",
  "functional/immutable-data",
  "functional/no-loop-statements",
  "functional/no-classes",
  "no-nested-ternary",
  "no-restricted-syntax",
  "max-params",
];

// An existing file, so the type-aware parser accepts the path; its text is replaced.
async function rulesFor(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.severity >= 1)
    .flatMap((m) => (m.ruleId !== null && RULES.includes(m.ruleId) ? [m.ruleId] : []));
}

describe("functional lint rules", () => {
  // Each snippet reports its rule (severity 1 or 2, so this test survives the switch to errors).
  it.each([
    ["export let x = 1;", "functional/no-let"],
    ["export const f = (a: number[]) => { a.push(1); };", "functional/immutable-data"],
    ["export const f = () => { for (const _ of [1]) {} };", "functional/no-loop-statements"],
    ["export class A {}", "functional/no-classes"],
    ["export const f = (a: boolean, b: boolean) => (a ? 1 : b ? 2 : 3);", "no-nested-ternary"],
    ["export const f = (a: string) => { switch (a) { default: return 1; } };", "no-restricted-syntax"],
    ["export const f = (a: number, b: number, c: number, d: number, e: number) => a + b + c + d + e;", "max-params"],
  ])("flags %s in src/core", async (code, rule) => {
    expect(await rulesFor(code, "src/core/units.ts")).toContain(rule);
  });

  it("leaves tests free to mutate fixtures", async () => {
    expect(await rulesFor("let x = 1; x++; const a: number[] = []; a.push(x);", "test/core/units.test.ts")).toEqual([]);
  });
});
