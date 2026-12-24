# Owner release workflow

Base `7457bab`, Direct, 2026-12-22. Reduce repeated builds and manual
handoffs for the Apple Silicon release. The owner retains the publication
decision. Scope covers release tooling, CI and their tests and instructions.
No app, credential, site, release, version or updater change in this work.

- Keep both Rust platforms and frontend on every PR. Require matching tree,
  parents and evidence for main. Run the jobs whenever proof is missing.
- Run one preflight inside the [guided command](../RELEASING.md#guided-mac-release-for-11840).
  Generate notes, check the local guide for the manual 1.183.0 DMG and
  require the exact tag before signing or publishing.
- Preserve the shared 1.181.0 feed. Check the build receipt on retries and
  compare the three public assets before creating the source tag.
- Exercise the CI decision with local Git and simulated API responses.
  Exercise signing, interruption, upload and recovery with local bare
  repositories and stub tools in the existing release contracts. Test the
  actual hosted workflow on the next authorized PR and merge.
- No terminal, UI, IPC or persistence changes. The app walkthrough and
  Windows VM validation remain independent release checks.

## Local result

Implemented and reviewed directly on `feature/connect-continuity`. No
independent review. The preflight and release shell contracts passed,
including the unpublished guide, altered downloads, stale builds and
receipt checks. All 19 CI tests and six guide checks passed. Shell syntax,
workflow YAML structure and the patch whitespace check passed. A read-only
check against historical Actions runs accepted a successful push and
refused a push with a cancelled Mac job. No hosted job was started here.

## Local 1.183.0 candidate

Owner decision, 2026-12-22. Continue in Direct. For this manual Mac
download and its upload retries, generate and verify the guide locally.
Defer site publication. Retain the site prerequisite before promoting
updates. No public changes or new real agent sessions are authorized.

Prepare version metadata, Terminals tour copy, highlights and status.
Check the integrated candidate with PPVP and the public-source scan.
Keep release copy subject to owner approval. The next hosted PR and
merge, final live Claude and Codex walk, Apple signing, public delivery,
installation and Windows VM testing remain separate.

## 1.184.0 · Private preparation

Owner decision, 2026-12-23. Continue in Direct from a3866876. Prepare
a manual Apple Silicon download with the local guide for this version
only. Keep both feeds at 1.181.0. Preserve the checks for the exact tag,
source, CI, stable feed, retry receipt and all three downloads. Rehearse
with local bare repositories and simulated external tools. Check the
desktop tree separately on the Mac mini. Keep the experimental reader
out of the ordinary source and build. Signing, public actions, site,
installation and the Windows VM remain separate decisions.
