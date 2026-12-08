// @ts-check
import { defineConfig } from "eslint/config";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import tseslint from "typescript-eslint";

const CLOCK = "src/core must not read the clock: pass time in as an argument.";
const tsconfigRootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(
  { ignores: ["dist/", "coverage/", "public/app.js", "node_modules/", ".*/"] },
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.mjs"] },
        tsconfigRootDir,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    // JSX event handlers: `onClick={() => onSelect(id)}` is the idiomatic React/Preact form.
    files: ["web/**/*.tsx", "test/web/**/*.tsx"],
    rules: { "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }] },
  },
  {
    // The core stays pure: no Signal K, no I/O, no clock, no timers. Time is passed in.
    // test/lint/corePurity.test.ts checks this rule against known escape routes.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@signalk/*"], message: "src/core must not depend on Signal K." },
            {
              group: ["node:*", ...builtinModules, ...builtinModules.map((m) => `${m}/*`)],
              message: "src/core must not do I/O.",
            },
            { regex: "^(\\.\\./)+(plugin|sources|index)(/|$)", message: "src/core must not import outer layers." },
            { regex: "(^|/)src/(plugin|sources|index)(/|$)", message: "src/core must not import outer layers." },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: CLOCK },
        { selector: "MemberExpression[object.name='Date'][property.value='now']", message: CLOCK },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: CLOCK },
        { selector: "CallExpression[callee.name='Date']", message: CLOCK },
        { selector: "ImportExpression", message: "src/core must not load modules dynamically." },
        { selector: "MemberExpression[object.name='globalThis']", message: "src/core must not reach for globals." },
      ],
      "no-restricted-globals": [
        "error",
        ...["fetch", "XMLHttpRequest", "WebSocket"].map((name) => ({ name, message: "src/core must not touch the network." })),
        ...["process", "performance", "require"].map((name) => ({ name, message: "src/core must not touch the runtime." })),
        ...["setTimeout", "setInterval", "setImmediate"].map((name) => ({ name, message: "src/core must not use timers." })),
      ],
    },
  },
);
