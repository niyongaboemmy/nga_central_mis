import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    setupFiles: ["./src/test/setupEnv.ts"],
    // Tests share one disposable MySQL schema (see scripts/reset-test-db.ts) —
    // run files serially for now to avoid cross-file interference on shared tables.
    fileParallelism: false,
    // Force every test file to share one module registry/process instead of
    // a fresh one each — with isolate left on, intermittent 404s were
    // observed on routes that exist in every registered request (a route
    // file re-imported/re-transformed for one test file's isolated context
    // occasionally raced with a stale dependency-graph snapshot). All tests
    // in this suite already assume a single shared `app`/`db` singleton, so
    // disabling isolation matches the intended execution model.
    isolate: false,
    testTimeout: 15000,
    // A sign-in answers with the session JWT as a cookie, and that token lists every
    // programme, grade and year. The shared test schema collects hundreds of them, which
    // pushes the response past Node's 16 KB header limit ("Parse Error: Header overflow"
    // in supertest). Tests only: a real school has a handful of each.
    execArgv: ["--max-http-header-size=262144"],
    include: ["src/**/*.test.ts"],
  },
});
