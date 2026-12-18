/**
 * @fileoverview Per-file test runner that executes every test file in its own
 * bun test process so mock.module registrations cannot leak across files.
 * Every child process also gets its own temporary data directory,
 * so no test can read or write the real user data of this machine.
 */

import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const packageDir = join(import.meta.dirname, '..');
const testsDir = join(packageDir, 'tests');

const files = readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts') || f.endsWith('.isolated.ts'))
  .sort();

if (files.length === 0) {
  console.error('No test files found in tests/');
  process.exit(1);
}

const dataRoot = mkdtempSync(join(tmpdir(), 'persona-server-test-'));

/** Remove the temporary data directories before the runner exits. */
function finish(code: number): never {
  rmSync(dataRoot, { recursive: true, force: true });
  process.exit(code);
}

console.log(`Running ${files.length} test files, one process per file.`);
console.log(`Test data directory: ${dataRoot}\n`);

let failed = 0;
for (const f of files) {
  const rel = `./${join('tests', f)}`;
  console.log(`\n=== ${rel} ===`);
  const dataHome = join(dataRoot, f);
  mkdirSync(dataHome);
  const proc = Bun.spawnSync({
    cmd: ['bun', 'test', rel],
    cwd: packageDir,
    stdout: 'inherit',
    stderr: 'inherit',
    env: { ...process.env, XDG_DATA_HOME: dataHome },
  });
  if (proc.exitCode !== 0) {
    failed++;
    console.error(`\nFAILED: ${rel}`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} of ${files.length} test files failed.`);
  finish(1);
}

console.log(`\nAll ${files.length} test files passed.`);
finish(0);
