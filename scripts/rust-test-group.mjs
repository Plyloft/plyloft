// CI only: runs one group of the workspace's Rust library tests, so the
// groups can run on several machines at once. The local gate stays whole.
//   node scripts/rust-test-group.mjs <group> <groups> [--skip <text>]
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Every name lands in exactly one group, once: `--exact` runs a
 *  test that carries `#[test]` twice only once. Neighbours (one module's tests,
 *  often the slow ones) are dealt to different groups. */
export function group(names, index, total) {
  if (!Number.isInteger(total) || total < 1 || !Number.isInteger(index) || index < 1 || index > total)
    throw Error('Group must be 1 to ' + total);
  return [...new Set(names)].sort().filter((_, i) => i % total === index - 1);
}

/** The names of `--list --format terse`. */
export const listed = text => text.split(/\r?\n/).filter(l => l.endsWith(': test')).map(l => l.slice(0, -6));

/** Windows caps a command line at 32,767 characters. */
export function batches(names, limit = 28000) {
  const out = [];
  let size = Infinity;
  for (const name of names) {
    if (size + name.length + 1 > limit) { out.push([]); size = 0; }
    out.at(-1).push(name);
    size += name.length + 1;
  }
  return out;
}

/** Whether the run's own total, the last one printed (a test may start this
 *  program again for a child), is every test asked for, none failed. */
export function complete(output, asked) {
  const last = output.trimEnd().split(/\r?\n/).at(-1);
  const total = /^test result: ok\. (\d+) passed; 0 failed; (\d+) ignored;/.exec(last);
  return !!total && Number(total[1]) + Number(total[2]) === asked;
}

function main() {
  const [index, total] = process.argv.slice(2, 4).map(Number);
  const at = process.argv.indexOf('--skip');
  const skip = at > 0 ? process.argv[at + 1] : null;
  const messages = execFileSync('cargo', ['test', '--manifest-path', 'src-tauri/Cargo.toml', '--workspace', '--lib',
    '--no-run', '--message-format', 'json-render-diagnostics'],
    { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
  const built = messages.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))
    .filter(m => m.reason === 'compiler-artifact' && m.profile.test && m.executable);
  if (!built.length) throw Error('No test program was built');
  let failed = false, ran = 0;
  for (const { executable, manifest_path } of built) {
    // As cargo test does: each program runs in its own package's folder.
    const cwd = manifest_path.replace(/[\\/]Cargo\.toml$/, '');
    const env = { ...process.env, CARGO_MANIFEST_DIR: cwd };
    const all = listed(execFileSync(executable, ['--list', '--format', 'terse'], { encoding: 'utf8', cwd, env, maxBuffer: 1 << 26 }));
    const mine = group(all, index, total).filter(n => !skip || !n.includes(skip));
    console.log(`${executable}: ${mine.length} of ${all.length} tests in group ${index}/${total}`);
    for (const names of batches(mine)) {
      const run = spawnSync(executable, ['--exact', ...names], { encoding: 'utf8', cwd, env, maxBuffer: 1 << 28 });
      process.stdout.write(run.stdout ?? '');
      process.stderr.write(run.stderr ?? '');
      if (run.error || run.status !== 0 || !complete(run.stdout, names.length)) {
        console.log('FAILED: a batch of ' + names.length + ' tests did not complete' + (run.error ? ': ' + run.error.message : ''));
        failed = true;
      }
      ran += names.length;
    }
  }
  if (!ran) throw Error('This group is empty');
  console.log(`Group ${index}/${total}: ${ran} tests${failed ? ', with failures' : ', all complete'}`);
  if (failed) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
