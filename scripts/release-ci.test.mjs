import test from 'node:test';
import assert from 'node:assert/strict';
import { checked } from './release-ci.mjs';

function fixture(mode = 'reuse') {
  const repo = 'Plyloft/plyloft', head = 'a'.repeat(40), before = 'b'.repeat(40);
  const tip = 'c'.repeat(40), tested = 'd'.repeat(40), tree = 'e'.repeat(40);
  const commit = { parents: [before, tip], tree };
  const merge = { sha: tested, tree: { sha: tree }, parents: [{ sha: before }, { sha: tip }] };
  const run = {
    id: 9, status: 'completed', conclusion: 'success', path: '.github/workflows/ci.yml',
    repository: { full_name: repo }, head_repository: { full_name: repo },
    pull_requests: [{ base: { ref: 'main', sha: before }, head: { sha: tip } }],
    head_branch: mode === 'reuse' ? 'topic' : 'main',
    event: mode === 'reuse' ? 'pull_request' : 'push', head_sha: mode === 'reuse' ? tip : head,
  };
  const jobs = ['frontend', 'rust-mac', 'rust-windows / rust'].map(name =>
    ({ name, conclusion: 'success', run_id: 9, steps: [] }));
  jobs[0].steps.push({ name: 'Tested merge ' + tested, conclusion: 'success' });
  const api = path => {
    if (path === 'actions/workflows/ci.yml/runs?event=' + (mode === 'reuse' ? 'pull_request' : 'push') +
      '&head_sha=' + (mode === 'reuse' ? tip : head) + '&per_page=1') return { workflow_runs: [run] };
    if (path === 'actions/runs/9/jobs?filter=latest&per_page=100') return { jobs, total_count: jobs.length };
    if (path === 'git/commits/' + tested) return merge;
    throw Error('unexpected API request');
  };
  return { repo, head, before, commit, api, mode, run, jobs, merge };
}

test('same tested merge tree, different commit hashes', () => assert.equal(checked(fixture()), true));
for (const [label, change] of Object.entries({
  direct: f => f.commit.parents.pop(), octopus: f => f.commit.parents.push(f.head),
  'wrong base': f => f.run.pull_requests[0].base.sha = f.head,
  'other branch': f => f.run.pull_requests[0].base.ref = 'other',
  fork: f => f.run.head_repository.full_name = 'other/repo',
  'failed PR': f => f.run.conclusion = 'failure', 'still running': f => f.run.status = 'in_progress',
  'old workflow': f => f.jobs[0].steps = [], 'unverified step': f => f.jobs[0].steps[0].conclusion = 'skipped',
  'different tree': f => f.merge.tree.sha = f.head, 'wrong parent': f => f.merge.parents[1].sha = f.before,
  'missing Windows': f => f.jobs.pop(), 'failed Mac': f => f.jobs[1].conclusion = 'failure',
  'ambiguous job': f => f.jobs.push(f.jobs[0]), 'another run': f => f.jobs[2].run_id = 10,
})) test('run full CI on ' + label, () => {
  const f = fixture(); change(f); assert.equal(checked(f), false);
});
test('release requires successful main jobs or explicit successful proof', () => {
  const f = fixture('release');
  assert.equal(checked(f), true);
  for (const job of f.jobs) job.conclusion = 'skipped';
  assert.equal(checked(f), false);
  f.jobs.push({ name: 'reuse', run_id: 9, conclusion: 'success', steps: [
    { name: 'Reused PR checks', conclusion: 'success' }] });
  assert.equal(checked(f), true);
  f.jobs[2].name = 'rust-windows';
  assert.equal(checked(f), true);
  f.jobs[3].steps[0].conclusion = 'skipped';
  assert.equal(checked(f), false);
  f.jobs[3].steps[0].conclusion = 'success';
  f.jobs[1].conclusion = 'failure';
  assert.equal(checked(f), false);
});

test('deleted branch with no PR association still requires exact merge proof', () => {
  const f = fixture();
  f.run.pull_requests = [];
  assert.equal(checked(f), true);
  f.merge.tree.sha = f.before;
  assert.equal(checked(f), false);
});

test('push command on a real two-parent checkout emits an output only for the tested tree', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { execFileSync } = await import('node:child_process');
  const cwd = mkdtempSync(join(tmpdir(), 'ply-ci-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const env = {
    PATH: cwd + ':' + process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'CI', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'CI', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    GITHUB_OUTPUT: join(cwd, 'proof'), GITHUB_REPOSITORY: 'Plyloft/plyloft',
  };
  const exec = (command, ...args) => execFileSync(command, args, { cwd, env, encoding: 'utf8' }).trim();
  const git = (...args) => exec('git', ...args);
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'base', '--allow-empty');
  const before = git('rev-parse', 'HEAD');
  git('checkout', '-qb', 'topic');
  writeFileSync(join(cwd, 'file'), 'content');
  git('add', 'file');
  git('commit', '-qm', 'change');
  const tip = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', 'topic', '-m', 'merge');
  const head = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
  const f = fixture();
  f.run.head_sha = tip;
  f.run.pull_requests = [];
  f.merge.tree.sha = tree;
  f.merge.parents = [{ sha: before }, { sha: tip }];
  writeFileSync(join(cwd, 'gh'), [
    '#!/bin/sh', 'case "$4" in',
    '  */runs\\?*) cat run.json ;;', '  */jobs\\?*) cat jobs.json ;;',
    '  */git/commits/*) cat commit.json ;;', '  *) exit 1 ;;', 'esac',
  ].join('\n'), { mode: 0o700 });
  writeFileSync(join(cwd, 'run.json'), JSON.stringify({ workflow_runs: [f.run] }));
  writeFileSync(join(cwd, 'jobs.json'), JSON.stringify({ total_count: 3, jobs: f.jobs }));
  const check = () => {
    writeFileSync(env.GITHUB_OUTPUT, '');
    writeFileSync(join(cwd, 'commit.json'), JSON.stringify(f.merge));
    exec(process.execPath, fileURLToPath(new URL('./release-ci.mjs', import.meta.url)), 'reuse', head, before);
    return readFileSync(env.GITHUB_OUTPUT, 'utf8');
  };
  assert.equal(check(), 'matched=true\n');
  f.merge.tree.sha = git('rev-parse', 'HEAD^1^{tree}');
  assert.equal(check(), '');
  writeFileSync(join(cwd, 'gh'), '#!/bin/sh\nexit 1\n');
  assert.equal(check(), '');
});
