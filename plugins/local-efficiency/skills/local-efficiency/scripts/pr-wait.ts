#!/usr/bin/env bun

// pr-wait: wait for a pull request to finish without spending agent turns on CI.
//
//   pr-wait 123                          # a pull request in the current repository
//   pr-wait https://github.com/o/r/pull/123
//   pr-wait --repo o/r 123 --interval 60 --timeout 6h
//
// Start it once in the background after queueing auto-merge
// (`gh pr merge --auto --squash --match-head-commit <sha> <number>`). It asks
// GitHub through the gh CLI every --interval seconds, stays quiet while the
// pull request is in progress, and prints one line when there is something to
// do:
//
//   merged    exit 0  merged; the line names the merge commit
//   failed    exit 1  a required check failed or was cancelled; the line links its log
//   green     exit 2  required checks passed but nothing is merging it (auto-merge
//                     not queued, a draft, or still open five minutes later)
//   closed    exit 3  closed without merging
//   conflict  exit 4  the branch conflicts with its base
//   timeout   exit 5
//   error     exit 6  gh failed five times in a row (sign-in, network, unknown pull request)
//
// It only reads. It never merges, pushes, reruns or comments.

import { spawnSync } from "node:child_process";

export type PullView = {
  readonly autoMergeRequest: unknown;
  readonly isDraft: boolean;
  readonly mergeCommit: { readonly oid: string } | null;
  readonly mergeStateStatus: string;
  readonly number: number;
  readonly state: string;
  readonly url: string;
};

export type RequiredCheck = { readonly bucket: string; readonly link: string; readonly name: string };

export type Outcome = { readonly code: number; readonly line: string };

export type GhResult = { readonly status: number; readonly stderr: string; readonly stdout: string };

export type WaitOptions = {
  readonly intervalSeconds: number;
  readonly pull: string;
  readonly repo: string | null;
  readonly timeoutSeconds: number;
  readonly verbose: boolean;
};

export const greenGraceMilliseconds = 5 * 60_000;
const maximumConsecutiveErrors = 5;
const viewFields = "autoMergeRequest,isDraft,mergeCommit,mergeStateStatus,number,state,url";
const usage = "usage: pr-wait [--repo OWNER/REPO] [--interval SECONDS] [--timeout DURATION] [--verbose] <number|url|branch>";

/** "o/r#12" from a pull request URL, or the URL itself when it has another shape. */
export function pullName(url: string): string {
  const match = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/u.exec(url);
  return match === null ? url : `${match[1]}#${match[2]}`;
}

/**
 * Required checks from `gh pr checks --required --json`, or null while none
 * are reported yet (gh exits 1 with "no required checks reported"). Throws on
 * any other failure so the caller can count it as an error.
 */
export function parseRequiredChecks(result: GhResult): readonly RequiredCheck[] | null {
  const text = result.stdout.trim();
  if (text.startsWith("[")) {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("gh pr checks returned something other than a list");
    return parsed.map((entry) => ({
      bucket: String((entry as Record<string, unknown>).bucket ?? ""),
      link: String((entry as Record<string, unknown>).link ?? ""),
      name: String((entry as Record<string, unknown>).name ?? ""),
    }));
  }
  if (`${result.stdout}\n${result.stderr}`.includes("no required checks reported")) return null;
  throw new Error(`gh pr checks failed: ${(result.stderr || result.stdout).trim().slice(0, 200)}`);
}

/** Required checks all passed, or none are required and GitHub calls the pull request clean. */
export function isGreen(view: PullView, checks: readonly RequiredCheck[] | null): boolean {
  if (checks === null) return view.mergeStateStatus === "CLEAN";
  return checks.length > 0 && checks.every((check) => check.bucket === "pass" || check.bucket === "skipping");
}

/** What one look at the pull request says, or null to keep waiting. */
export function decide(view: PullView, checks: readonly RequiredCheck[] | null, greenForMilliseconds: number): Outcome | null {
  const name = pullName(view.url);
  if (view.state === "MERGED") return { code: 0, line: `merged ${name} as ${view.mergeCommit?.oid ?? "an unknown commit"}` };
  if (view.state === "CLOSED") return { code: 3, line: `closed ${name} without merging` };
  const failed = (checks ?? []).filter((check) => check.bucket === "fail" || check.bucket === "cancel");
  if (failed.length > 0) {
    return { code: 1, line: `failed ${name}: ${failed.map((check) => `${check.name} ${check.bucket} ${check.link}`.trim()).join(", ")}` };
  }
  if (view.mergeStateStatus === "DIRTY") return { code: 4, line: `conflict ${name}: merge its base branch in and push` };
  if (!isGreen(view, checks)) return null;
  if (view.isDraft) return { code: 2, line: `green ${name}: required checks passed on a draft; mark it ready to merge` };
  if (view.autoMergeRequest === null || view.autoMergeRequest === undefined) {
    return { code: 2, line: `green ${name}: required checks passed and auto-merge is not queued` };
  }
  if (greenForMilliseconds >= greenGraceMilliseconds) {
    return { code: 2, line: `green ${name}: required checks passed but it is still open (${view.mergeStateStatus})` };
  }
  return null;
}

/** "90", "90s", "45m", "6h" in seconds; null when unreadable. */
export function parseDuration(text: string): number | null {
  const match = /^(\d+)([smh]?)$/u.exec(text.trim());
  if (match === null) return null;
  const value = Number(match[1]);
  const unit = match[2] === "h" ? 3_600 : match[2] === "m" ? 60 : 1;
  return value * unit;
}

export function parseArguments(arguments_: readonly string[]): WaitOptions | string {
  let pull: string | null = null;
  let repo: string | null = null;
  let intervalSeconds = 60;
  let timeoutSeconds = 6 * 3_600;
  let verbose = false;
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index]!;
    const [flag, inline] = argument.startsWith("--") && argument.includes("=")
      ? [argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)]
      : [argument, null];
    const value = (): string | null => inline ?? arguments_[++index] ?? null;
    if (flag === "--help" || flag === "-h") return usage;
    if (flag === "--verbose") verbose = true;
    else if (flag === "--repo" || flag === "-R") {
      repo = value();
      if (repo === null || !/^[\w.-]+\/[\w.-]+$/u.test(repo)) return "--repo needs OWNER/REPO";
    } else if (flag === "--interval") {
      const seconds = parseDuration(value() ?? "");
      if (seconds === null || seconds < 15) return "--interval needs at least 15 seconds";
      intervalSeconds = seconds;
    } else if (flag === "--timeout") {
      const seconds = parseDuration(value() ?? "");
      if (seconds === null || seconds < 60) return "--timeout needs at least 60 seconds (for example 90m or 6h)";
      timeoutSeconds = seconds;
    } else if (flag.startsWith("-")) return `unknown option ${flag}\n${usage}`;
    else if (pull === null) pull = argument;
    else return `one pull request at a time\n${usage}`;
  }
  if (pull === null) return usage;
  return { intervalSeconds, pull, repo, timeoutSeconds, verbose };
}

export type WaitDependencies = {
  readonly gh: (arguments_: readonly string[]) => GhResult;
  readonly log: (line: string) => void;
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => Promise<void>;
};

export async function waitForPull(options: WaitOptions, dependencies: WaitDependencies): Promise<Outcome> {
  const target = options.repo === null ? [options.pull] : [options.pull, "--repo", options.repo];
  const started = dependencies.now();
  let greenSince: number | null = null;
  let errors = 0;
  let lastError = "";
  for (;;) {
    try {
      const viewResult = dependencies.gh(["pr", "view", ...target, "--json", viewFields]);
      if (viewResult.status !== 0) throw new Error(`gh pr view failed: ${(viewResult.stderr || viewResult.stdout).trim().slice(0, 200)}`);
      const view = JSON.parse(viewResult.stdout) as PullView;
      const checks = view.state === "OPEN"
        ? parseRequiredChecks(dependencies.gh(["pr", "checks", ...target, "--required", "--json", "bucket,link,name"]))
        : [];
      errors = 0;
      const now = dependencies.now();
      greenSince = isGreen(view, checks) ? greenSince ?? now : null;
      const outcome = decide(view, checks, greenSince === null ? 0 : now - greenSince);
      if (outcome !== null) return outcome;
      if (options.verbose) {
        const summary = checks === null ? "no required checks yet" : checks.map((check) => `${check.name}=${check.bucket}`).join(" ");
        dependencies.log(`[pr-wait] ${pullName(view.url)} ${view.mergeStateStatus.toLowerCase()} ${summary}`);
      }
    } catch (error) {
      errors += 1;
      lastError = error instanceof Error ? error.message : String(error);
      if (options.verbose) dependencies.log(`[pr-wait] ${lastError}`);
      if (errors >= maximumConsecutiveErrors) return { code: 6, line: `error ${options.pull}: ${lastError}` };
    }
    if (dependencies.now() - started + options.intervalSeconds * 1_000 > options.timeoutSeconds * 1_000) {
      return { code: 5, line: `timeout ${options.pull}: still not finished after ${Math.round(options.timeoutSeconds / 60)} minutes` };
    }
    await dependencies.sleep(options.intervalSeconds * 1_000);
  }
}

function runGh(arguments_: readonly string[]): GhResult {
  const result = spawnSync("gh", arguments_, { encoding: "utf8", timeout: 60_000 });
  if (result.error !== undefined) return { status: 127, stderr: result.error.message, stdout: "" };
  return { status: result.status ?? 1, stderr: result.stderr ?? "", stdout: result.stdout ?? "" };
}

export async function main(arguments_: readonly string[]): Promise<number> {
  const options = parseArguments(arguments_);
  if (typeof options === "string") {
    console.error(options);
    return options.startsWith("usage:") && (arguments_.includes("--help") || arguments_.includes("-h")) ? 0 : 64;
  }
  const outcome = await waitForPull(options, {
    gh: runGh,
    log: (line) => console.error(line),
    now: () => Date.now(),
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  });
  console.log(outcome.line);
  return outcome.code;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`pr-wait: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 6;
  }
}
