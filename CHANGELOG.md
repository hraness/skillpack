# Changelog

## local-efficiency 0.19.2 - 2026-12-03

- Canceling a UI test while the fallback scheduler checks desktop availability now stops it on both Macs. The scheduler releases the desktop for the next command.

## local-efficiency 0.19.1 - 2026-12-03

- On a Mac configured to share its machine lock with CI, fallback `mac-ui` jobs join the same desktop queue as native and simulator tests. Headless compute continues to take the shared machine lock.

## local-efficiency 0.19.0 - 2026-12-03

- The throughput report breaks each lane's measured queue time into time waiting for its capability slot and time waiting for CPU admission. Its JSON includes the number of measured attempts and whether they ran locally, were pinned here or arrived from another host. Older attempts still count toward the overall queue time.

## local-efficiency 0.18.0 - 2026-12-02

- The installed `host-run` command uses OH Router when it advertises support for command execution. Both versions use the same machine permits. Older installations continue to run the bundled scheduler.
- Use `oh-router compute status --json` on a supporting Router to see reservations and waiting commands, including permits still held after a wrapper exits.

## local-efficiency 0.17.1 - 2026-12-02

- Heavy compute forwarded to another Mac now gives way to that Mac's CI, as
  it was meant to. It ran under `nice -n 10`, which macOS ignores here: on the
  receiving Mac, processes at nice 5, 10, and 15 all ran at priority 31, the
  same as CI jobs and a CI virtual machine. It now runs with its quality of
  service (QoS, the class macOS schedules a thread by) clamped to utility
  (`taskpolicy -c utility`), at priority 20. A receiving Mac without
  `taskpolicy` keeps `nice -n 10`.
- On an M4 Max at a load average of 120 to 196, a one-thread loop took 1.1
  to 1.9 s at default QoS, 1.2 to 1.7 s at nice 10, 5.8 to 19 s at utility,
  and 11 to 12 s in the background band, which has only the efficiency cores.
  Utility has costs: 50 ms sleeps ended about 70 ms late, against about 4 ms
  at default QoS, and disk I/O waits while default-QoS I/O is busy, so a
  forwarded test suite with tight time limits can run slower.
- The remote half now rejects every uppercase commit name. In a UTF-8 locale,
  bash 3.2's `[a-f]` also matched A to E, so an uppercase name with no F in
  it passed the check.

## local-efficiency 0.17.0 - 2026-12-02

- The managed Claude and Codex guidance no longer sends pull requests to the
  owner for review. The owner reviews no pull requests. When a change needs
  more than its checks, it stays a draft without auto-merge until an agent
  that did not write it has reviewed it; the author fixes the findings that
  hold up, marks it ready and queues auto-merge on the reviewed commit.
  `hold` now only marks a pull request that waits on something other than
  review, such as another change or a release window, and the session that
  set it removes it. On 2026-12-02 a session held a launcher fix for the
  owner's review, and the owner said they should never need to review
  anything.

## local-efficiency 0.16.1 - 2026-12-02

- `host-run` no longer hangs when macOS hangs while reporting key idle time.
  Between 2026-11-28 and 11-30, 18 `host-run presence` runs on one Mac never
  returned and kept their worktrees in use: the macOS call that reports how
  long ago a key was pressed deadlocked inside the system library. Key,
  display and lock state now come from a small reader process. host-run ends
  it if it does not answer within 5 s, counts that check as failed, and starts
  a new reader for the next check. The reader runs in `/`, so a stuck one
  cannot keep a worktree in use.
- `host-run presence` prints `"available": false` and exits 1 when the check
  fails, instead of the usage text.

## local-efficiency 0.16.0 - 2026-12-02

- A heavy run pinned with `--local` on a Mac that forwards compute now says
  this Mac's load on its placement line, and at 0.5 per core or more that
  tests and checks don't need `--local`. On 2026-12-01 and 12-02, 62 Rust
  runs pinned to a workstation at about 3 load per core took a median 396 s,
  while the other Mac ran the same repository's tests in a median 109 s.
- The forwarding line no longer ends with "pass --local to run here". It says
  the output and exit code come back here and that `--local` is for runs
  whose files must stay on this Mac.
- The managed Codex and Claude guidance says tests, lint and checks don't need
  `--local`.

## local-efficiency 0.15.0 - 2026-12-01

- The managed Codex and Claude guidance now hands a pull request to the OH
  Router (`oh-router pr watch <number> --then '<next step>'`) after queueing
  auto-merge, so the agent can end its turn. The Router queues a prompt into the
  session only when a check fails, the branch conflicts, nothing is merging it,
  it closes, or it merges with a next step. `pr-wait` stays the fallback where
  the Router has no `pr` command yet or cannot wake the session (a shell, a
  headless Codex worker, or a Claude terminal from before Router 0.1.33).

## local-efficiency 0.14.0 - 2026-12-01

- New `pr-wait` command: wait for a pull request to merge or fail and get one
  line back, with the failing check's log link when it fails. It asks GitHub
  once a minute and prints nothing in between, so a background wait costs an
  agent no turns.
- The managed Codex and Claude guidance now says to queue squash auto-merge
  when a pull request opens and to wait with one background `pr-wait` instead
  of watching CI in the foreground or polling it with repeated commands.

## local-efficiency 0.13.1 - 2026-11-28

- A run now waits 5 seconds instead of 20 before it may borrow idle CPU
  permits, so a host whose permits are held by long, nearly idle runs admits
  new work sooner. The room check is unchanged: the cores the run would use
  plus 20% of all cores must be idle, at least 25% of memory must be free,
  and a loan from the last 90 seconds still counts at its full share.

## local-efficiency 0.13.0 - 2026-11-28

- host-run lends idle CPU permits. When every permit is held, a `shared` or
  `heavy` run that has waited 20 seconds may borrow permits from a second
  pool of the same size, while the cores it would use plus 20% of all cores
  are idle and at least 25% of memory is free. Before this, long, mostly idle
  holders such as soaks and emulators could keep every other run on the host
  queued while most cores sat idle.
- An `exclusive` run never borrows, and a run that takes every CPU permit
  waits for borrowed permits to come back before it starts. No new loan
  starts while such a run waits, and when the borrowed-permit pool cannot be
  used it runs on its own permits instead of failing.
- `--status` shows `borrowed=N` and `pool=overflow`; telemetry records
  `pool: "overflow"` for a borrowed run. `LOCAL_EFFICIENCY_LENDING=off` turns
  lending off for a run.
- A heavy run whose `--max-hold` is over an hour, or `none`, now runs on this
  Mac instead of being forwarded. A forwarded run holds the other Mac's CI
  machine lock for its whole run, so a soak there could keep CI steps that
  need that Mac to themselves waiting for hours. `--remote` refuses such a run
  with exit 69, and a forwarded run that names no hold is stopped after an
  hour there.
- The background-priority test no longer fails when the whole check runs at
  background priority, as it does under host-run while the owner is typing.

## local-efficiency 0.12.0 - 2026-11-27

- `disk-reclaim` drops the legacy `oh reclaim` pass; the `oh` CLI is being
  retired. `oh-router reclaim` is the only automatic cleanup. Trash, Claude
  jobs and scratchpads, `.local/tmp`, temp-dir runtime caches, uninstalled app
  caches and Time Machine snapshots are now measured and reported only, and
  removed by hand after the owner agrees.

## local-efficiency 0.11.0 - 2026-11-27

- The `session-transcripts` skill is removed. The owner retired session
  transcript sync; nothing in the pack syncs, pushes or deletes agent
  session transcripts any more. Transcripts already pushed to `transcripts`
  branches and local transcript files are left as they are.
- `disk-reclaim` no longer mentions transcript sync. The legacy `oh reclaim`
  pass is always run with `--no-transcripts`, and `oh transcripts` is not
  run.

## local-efficiency 0.10.0 - 2026-11-27

- Two new skills move here from the retired Diocles repository:
  `disk-reclaim` and `session-transcripts`.
- `disk-reclaim` starts from `oh-router reclaim`, which covers worktree build
  output, package caches and finished worktrees on its own 15-minute timer.
  The legacy `oh reclaim` pass is still documented for the targets the Router
  does not cover yet: Trash, Claude jobs and scratchpads, `.local/tmp`,
  temp-dir runtime caches, uninstalled app caches, Time Machine snapshots and
  transcript sync. The old `report-reclaim` loop and `oh reclaim setup` are
  retired.
- `session-transcripts` keeps the same sanitizing, orphan-branch layout and
  reclaim rules. It says that the fallback for unmapped sessions is still
  `hraness/diocles`, and that once that repository is archived those sessions
  are kept locally instead of pushed or reclaimed.

## local-efficiency 0.9.4 - 2026-11-27

- The skill has a new section, "Offloading whole tasks". It says when to
  send an independent task to another device with
  `oh-router spawn --device auto --headless --cwd REPO "BRIEF"`, how to
  follow it with `oh-router ps` and `oh-router inspect`, that its result
  comes back as a pushed branch or PR, and which work stays here. Guidance
  only; host-run is unchanged.

## local-efficiency 0.9.3 - 2026-11-27

- Forwarded runs no longer fail with "could not apply the commit bundle:
  some prerequisite commits exist in the object store, but are not connected
  to the repository's history". That happened when the remote clone was a
  partial (blob-less) clone and no ref there reached the commits the run
  built on, as with a pull request fetched into `FETCH_HEAD` for a detached
  worktree. mac-ui runs exited 69; compute runs rebuilt their cached
  workspace, losing its build output, and then ran on this Mac.
- host-run now sends a Git pack of the new commits instead of a
  `git bundle`, with the list of commits they build on. The remote checks
  that it has each of those and stops with exit 69 naming any it lacks. A
  full clone gets a thin pack, as with a bundle, so a one-line edit to a
  large file still travels as a small delta.
- A partial remote clone gets a self-contained pack instead: a changed file
  travels whole rather than as a delta against an old version that clone may
  never have fetched. Until now, such a run could stop with "pack has 1
  unresolved delta".
- When this clone has a reachability bitmap, a file the new commits share
  with a commit the remote has, but not with the commits they build on, is
  no longer left out of what host-run sends. A fix cherry-picked from main
  onto an older branch is one such file. A partial remote clone lacked it:
  mac-ui runs exited 69 with "checking out ... left 1 tracked files out",
  and compute runs rebuilt their workspace and then ran on this Mac.
- The remote side accepts only full commit names (40 hex digits, or 64 for
  SHA-256) for the commit to run and the commits it builds on. A shorter
  prefix used to pass.

## local-efficiency 0.9.2 - 2026-11-26

- A source comment in `host-run.ts` still said that a workstation's mac-ui
  lane never runs locally. Since 0.9.0, with a `presence` entry, it runs
  there only while the owner is idle at an unlocked screen. The comment now
  says so. Behaviour is unchanged.

## local-efficiency 0.9.1 - 2026-11-26

- Forwarding to a Mac whose clone is a partial (blob-less) clone works
  without credentials there: this Mac sends the file contents that clone
  lacks, once, with their count and size, into host-run's own object store
  on that Mac. The clone itself is never written.
- A forwarded checkout that leaves files out now stops with that reason
  instead of a later "could not apply the uncommitted changes" error.

## local-efficiency 0.9.0 - 2026-11-25

- With a `presence` entry in `~/.config/host-run/remote.json`, a
  workstation checks whether its owner is using it before each UI or heavy
  build run, and prints where the run goes and why.
- UI tests run here only while the owner is idle at an unlocked screen. If
  they start typing, play video, join a call or lock the screen, the run
  stops here and reruns on the other Mac. While they are busy and the other
  Mac is unreachable, the run waits instead of taking focus.
- Heavy builds stay here while the owner is idle or away and this Mac has
  room, and go to the other Mac otherwise. A build already running here
  drops to background priority while the owner is busy and returns to
  normal afterwards.
- `host-run presence` prints the check as JSON. `--remote` sends a run to
  the other Mac or fails; `--local` now also applies to UI runs. No signal
  needs a privacy prompt or grant.

## local-efficiency 0.8.0 - 2026-11-25

- A workstation can send heavy and exclusive compute runs to another Mac by
  adding a `compute` entry to `~/.config/host-run/remote.json`. The remote
  keeps a cached worktree per repository, reset to your commit and
  uncommitted changes on each run, so later builds are incremental. Runs
  there go through its own host-run and CI machine lock, at a lower priority.
- If the run cannot start there (host down, not a Git repository, changed
  submodules), it runs here and says why. A failure on the remote is final
  and is not rerun here. `--local` keeps a heavy run on this Mac.
- Only build settings such as `CARGO_*` and `RUSTFLAGS` travel with the
  run; tokens, secrets and local paths stay here.
- When the remote has no clone of the repository, forwarding (both
  `mac-ui` and compute) sends a one-time copy into host-run's own state
  there, never into `~/src`, capped at 2 GiB by default.

## local-efficiency 0.7.0 - 2026-11-25

- `host-run mac-ui install-helper` builds a small `HostRun UI.app` on the Mac
  that receives forwarded UI runs. Those runs then start through it, so you
  grant Accessibility, Screen Recording and Input Monitoring to that one app
  instead of to every shell. It only rebuilds when its own source changes,
  so grants survive host-run updates.
- The app runs only the job host-run staged for that run and refuses any
  other command. If it is configured but missing or broken, the run exits 69
  rather than starting without it.
- `host-run mac-ui probe` prints which privacy permissions a run has; run it
  through forwarding to see what forwarded runs get.

## local-efficiency 0.6.1 - 2026-11-25

- A Mac that runs CI benchmarks can name its CI machine lock in
  `~/.config/host-run/machine-lock.json`. Every `mac-ui` run there, forwarded
  or local, then holds that lock shared for the whole command, so UI tests
  never overlap a timed measurement. The wait comes before the UI slot is
  claimed, and a timeout runs nothing and exits 76.

## local-efficiency 0.6.0 - 2026-11-25

- Add a one-slot `mac-ui` host-run lane for Mac work that drives or shows UI:
  UI tests, native journeys that open windows, computer use or AppleScript
  against our own apps, and Simulator.app in front.
- On a Mac with `~/.config/host-run/remote.json`, send `mac-ui` runs to the
  configured Mac over ssh. The commit and uncommitted changes go along, the
  command runs in that Mac's desktop session in a throwaway checkout, output
  and the exit code come back, and `--artifacts=PATH` copies results home.
  Ctrl-C stops the remote run. Without the file the lane runs locally.
- Forwarding fails closed with exit 69 when the other Mac or its clone is
  unavailable. UI work never falls back to the local Mac.

## 0.2.2 - 2026-09-16

- Add optional general Hraness development support to original distribution
  guidance and the skillpack-admin closeout, with a self-contained shared helper.
- Preserve all adapted skill instructions and read-only audit behavior.

## 0.2.1 - 2026-09-01

- Reframe the root and all four plugin READMEs around a concrete result, first
  proof, working model, interfaces, evidence, boundaries, questions, and a
  source-first action.
- Align package, skills.sh, Agent Plugin, Codex, Cursor, Copilot, and OpenAI
  listing descriptions around the same bounded product promises.
- Add focused checks for the 33-skill inventory, proof-led public navigation,
  and cross-host description boundaries.

## 0.2.0 - 2026-09-01

- Rename the distribution-management plugin and skill from the misleading
  `hra-skillpack` identity to `skillpack-admin`; Hraness is the publisher, and
  none of the capability packs requires or operates the HRA product.
- Add public discovery metadata for GitHub Agent Skills and skills.sh, a
  directly addable GitHub Copilot CLI marketplace, and reviewed-submission
  packets for the OpenAI Plugins Directory and Cursor Marketplace.
- Add public support, privacy, and terms pages plus branded plugin assets.
- Publish all 33 canonical skills with explicit license metadata while
  preserving Rob Cheung's semantic material under its attributed permission
  grant rather than claiming an open-source license.
- Limit the public Cursor marketplace to the three MIT-licensed plugins;
  `semantic-algos` remains available from the source catalog and other
  compatible channels pending an accepted permissive license.
- Prepare OpenAI directory packets for Repository Engineering and Phased
  Delivery while explicitly deferring `semantic-algos` until its permission
  covers third-party public-directory redistribution.
- Preserve the legacy `.hra-skillpack-backups` repair directory for v0.1
  compatibility.

## 0.1.0 - 2026-09-01

- Add the 11-skill MECE Hraness Engineering pack, adapting selected PStack
  verification and investigation ideas with attribution.
- Consolidate Code Orchestrator into two discoverable skills with hidden worker
  protocols and an explicit HRA scheduling boundary.
- Add 19 explicit-only Semantic Algos skills by Rob Cheung, used with
  permission, with `five-whys` folded into the depth-five `n-whys` preset.
- Add Codex, Cursor, and Agent Plugins manifests; Cursor uses explicit command
  adapters for semantic operators.
- Add pack and machine audits, preview-first adoption, backup-first repair,
  routing fixtures, provenance locks, offline canaries, and two-platform CI.
