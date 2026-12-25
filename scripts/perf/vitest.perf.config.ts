// The load measures of the terminals (`src/test/perf/*.perf.tsx`): real app
// modules, made-up output, no app and no AI. Not part of the test suite: the
// suite collects `*.test.tsx` only. Run on a quiet machine:
//
//   npx vitest run --config scripts/perf/vitest.perf.config.ts --maxWorkers=1
//
// Each measure prints one `PERF {json}` line per case, medians of the rounds
// (PLY_PERF_ROUNDS, default 3).
import { fileURLToPath } from "node:url";
import suite from "../../vitest.config";

const config = suite as { test?: Record<string, unknown> };

export default {
  ...config,
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: { ...config.test, include: ["src/test/perf/**/*.perf.tsx"], testTimeout: 300_000, fileParallelism: false },
};
