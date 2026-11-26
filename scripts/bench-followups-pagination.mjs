// scripts/bench-followups-pagination.mjs
// ══════════════════════════════════════════════════════════════
//  Daily Follow-up pagination — REPRODUCIBLE MEASUREMENT BENCH
//
//  Runs the REAL GET /api/follow-ups route handler (through the m01
//  in-memory db harness — no network, no Firebase) against a
//  REPRESENTATIVE dataset and prints measured numbers:
//    • wall time of the handler (median of N warm runs)
//    • records returned in `data` (+ attention payload sizes)
//    • JSON payload bytes
//    • DB read calls, grouped by function/table (from the harness log)
//    • records handed to the employee-enrichment join
//    • computeRisk invocations
//
//  WHAT THIS DOES AND DOES NOT MEASURE
//    It measures the route's own compute + payload + read COUNT. It
//    does NOT include Realtime-Database network latency (the harness
//    replaces I/O with in-memory tables). Read counts are exact; read
//    *time* is not represented here.
//
//  Usage:
//    node scripts/bench-followups-pagination.mjs <path-to-bench.ts>
//  (the .ts body lives beside this file so tsx + tsconfig.test.json
//   resolve the project's path aliases and the server-only stub)
// ══════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const body = join(here, 'bench-followups-pagination.body.ts');
const result = spawnSync(
  process.execPath,
  ['node_modules/tsx/dist/cli.mjs', '--tsconfig', 'tsconfig.test.json', body, ...process.argv.slice(2)],
  { stdio: 'inherit', cwd: join(here, '..') },
);
process.exit(result.status ?? 1);
