# Local Efficiency

Local Efficiency is an optional pack of two Agent Skills for Hraness
development machines: `local-efficiency` with its bundled Bun scripts and
`disk-reclaim` for node disk cleanup with `oh-router reclaim`. The
`local-efficiency` skill installs and audits a managed baseline for
Codex and Claude: approval and autonomy guidance, local capability-lane
scheduling, validation receipts, throughput telemetry, worktree and dev-server
cleanup, disk guarding, deterministic dev ports, and controlled signed-in
browser recovery.

It manages machine-local configuration only. It adds no cloud execution, no
provider credentials, and no repository bypass.

## Commands

Bootstrap links these into the configured Bun `bin` directory:

| Command | Purpose |
| --- | --- |
| `host-run` | Capability-lane scheduler and `--status` holder census: compute (heavy builds sent to a less loaded Mac when configured), browser, browser-auth, mac-native, and mac-ui (UI tests, sent to another Mac when configured, through the HostRun UI app there when installed). With presence placement, a workstation keeps both here while its owner is idle and sends them away while they type, watch video or are on a call; `host-run presence` shows the check |
| `validation-run` | Bounded validation wrapper with receipts |
| `workspace-audit` | Read-only inventory of repositories and checkouts |
| `session-audit` | Agent session and approval-surface inventory |
| `throughput-report` | Local throughput telemetry, with measured capability-slot and CPU wait by lane and mode |
| `ci-ref-audit` | Complete-history CI ref isolation and drift audit |
| `repo-adoption` | Preview or apply repository guidance adoption |
| `local-efficiency` | Doctor: verify baseline, commands, and managed blocks |
| `worktree-cleanup` | Reclaim verified clean merged worktrees by exact path |
| `dev-server-reap` | Audit stale dev servers and orphaned browser sessions |
| `orphan-runner-sweep` | List test runners left behind by finished tasks; `--apply` asks them to stop |
| `hra-port` | Deterministic per-project port assignment |
| `hra-disk-guard` | Local disk-pressure audit and bounded cleanup targets |
| `hra-chrome` | Provisioned Chrome for Testing launcher for agent runs |
| `hra-chrome-restart` | Graceful restart of the signed-in Chrome via `open -a` |
| `pr-wait` | Waits for a pull request to merge or fail and prints one line, so an agent spends no turns watching CI |

When the installed OH Router supports command execution, `host-run` passes its arguments to
`oh-router compute run`. Existing scripts keep their flags, output and exit status. Use
`oh-router compute status --json` to see how many permits are reserved and what is waiting.

## Try it

Preview the baseline without writing:

```sh
bun plugins/local-efficiency/skills/local-efficiency/scripts/bootstrap.ts --check
```

Then install with `bootstrap.ts --apply`, or use the `$local-efficiency`
skill for guided operation.

## Checks

- Audits are read-only by default; mutations preview first and refuse unsafe
  targets.
- Global config edits are marker-bounded and idempotent; unrelated user
  configuration is preserved byte-for-byte.
- Browser recovery terminates the signed-in Chrome with TERM, waits for a
  clean exit, relaunches through LaunchServices, and verifies the new
  executable record. It never force-kills or cold-launches.
- Tests use temporary fixtures and never touch real global state.

## Limits

- macOS-first: process, LaunchServices, and launchd behaviour assumes Darwin.
- The scheduler coordinates one machine; it is not a CI runner. It forwards only to Macs named in `remote.json`.
- `hra-chrome-restart` touches the user's signed-in browser only under
  explicit authorization and the `browser-auth` lane.
