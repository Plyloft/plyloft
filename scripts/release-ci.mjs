// On push, reuse only the exact synthetic merge tree checked in this repository.
// On the release Mac, require a completed push run with either proof or all jobs.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = /^[a-f0-9]{40}$/;
const required = ['frontend', 'rust-mac', 'rust-windows / rust'];
const only = (rows, name) => {
  const matches = rows.filter(row => row.name === name);
  return matches.length === 1 ? matches[0] : undefined;
};

function evidence(api, repo, event, head) {
  const run = api('actions/workflows/ci.yml/runs?event=' + event +
    '&head_sha=' + head + '&per_page=1').workflow_runs[0];
  if (!run || run.event !== event || run.head_sha !== head ||
      run.path !== '.github/workflows/ci.yml' || run.status !== 'completed' ||
      run.conclusion !== 'success' || !Number.isSafeInteger(run.id) ||
      run.repository.full_name.toLowerCase() !== repo.toLowerCase() ||
      run.head_repository.full_name.toLowerCase() !== repo.toLowerCase() ||
      (event === 'push' && run.head_branch !== 'main')) return;
  const { jobs, total_count } = api('actions/runs/' + run.id + '/jobs?filter=latest&per_page=100');
  if (jobs.length !== total_count || jobs.some(job => job.run_id !== run.id)) return;
  return { run, jobs };
}

export function checked({ api, repo, head, before, commit, mode }) {
  if (!sha.test(head)) return false;
  const reuse = mode === 'reuse';
  if (!reuse && mode !== 'release') return false;
  if (reuse && (!sha.test(before) || !sha.test(commit.tree) ||
      commit.parents.length !== 2 || commit.parents[0] !== before ||
      !sha.test(commit.parents[1]))) return false;
  const proof = evidence(api, repo, reuse ? 'pull_request' : 'push', reuse ? commit.parents[1] : head);
  if (!proof) return false;
  const { run, jobs } = proof;
  const results = required.map(name => only(jobs, name)?.conclusion);
  if (!reuse) {
    if (results.every(r => r === 'success')) return true;
    // A skipped reusable workflow can appear under its caller's name alone.
    if (!jobs.some(j => j.name === required[2])) results[2] = only(jobs, 'rust-windows')?.conclusion;
    const gate = only(jobs, 'reuse');
    return results.every(r => r === 'skipped') && gate?.conclusion === 'success' &&
      only(gate.steps, 'Reused PR checks')?.conclusion === 'success';
  }
  // GitHub can omit the PR association after the topic branch is deleted.
  // The PR-only main marker and independently fetched merge parents are required either way.
  if (!results.every(r => r === 'success') ||
      (run.pull_requests.length && !run.pull_requests.some(pr => pr.base.ref === 'main' && pr.base.sha === before &&
        pr.head.sha === commit.parents[1]))) return false;
  const markers = only(jobs, 'frontend').steps.filter(s =>
    s.conclusion === 'success' && /^Tested merge [a-f0-9]{40}$/.test(s.name));
  if (markers.length !== 1) return false;
  const tested = markers[0].name.split(' ')[2];
  const merge = api('git/commits/' + tested);
  return merge.sha === tested && merge.tree.sha === commit.tree &&
    merge.parents.length === 2 && merge.parents.every((p, i) => p.sha === commit.parents[i]);
}

function main() {
  const [, , mode, head, before] = process.argv;
  const repo = mode === 'reuse' ? process.env.GITHUB_REPOSITORY : 'Plyloft/plyloft';
  const read = (tool, args) => execFileSync(tool, args, { encoding: 'utf8', timeout: 15000 }).trim();
  const api = path => JSON.parse(read('gh', ['api', '--hostname', 'github.com', 'repos/' + repo + '/' + path]));
  let commit;
  if (mode === 'reuse') {
    const [actual, tree, ...parents] = read('git', ['show', '-s', '--format=%H %T %P', 'HEAD']).split(' ');
    commit = { tree, parents };
    if (actual !== head) throw Error('Checkout differs from push');
  }
  if (!checked({ api, repo, head, before, commit, mode })) throw Error('No matching green CI run');
  if (mode === 'reuse') appendFileSync(process.env.GITHUB_OUTPUT, 'matched=true\n');
  console.log('Verified CI for ' + head);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) {
    if (process.argv[2] === 'reuse') console.log('No verified PR match. Running full CI.');
    else { console.error('Cannot verify CI on main:', error.message); process.exitCode = 1; }
  }
}
