import { describe, expect, test } from "bun:test";
import {
  decide,
  greenGraceMilliseconds,
  isGreen,
  parseArguments,
  parseDuration,
  parseRequiredChecks,
  pullName,
  waitForPull,
  type GhResult,
  type PullView,
  type RequiredCheck,
} from "./pr-wait";

const url = "https://github.com/o/r/pull/12";

function view(overrides: Partial<PullView> = {}): PullView {
  return {
    autoMergeRequest: { mergeMethod: "SQUASH" },
    isDraft: false,
    mergeCommit: null,
    mergeStateStatus: "BLOCKED",
    number: 12,
    state: "OPEN",
    url,
    ...overrides,
  };
}

const passing: readonly RequiredCheck[] = [{ bucket: "pass", link: "https://ci/1", name: "Required" }];
const pending: readonly RequiredCheck[] = [{ bucket: "pending", link: "https://ci/1", name: "Required" }];

describe("pullName", () => {
  test("shortens a pull request URL", () => {
    expect(pullName(url)).toBe("o/r#12");
    expect(pullName("feature-branch")).toBe("feature-branch");
  });
});

describe("parseRequiredChecks", () => {
  test("reads gh's JSON list whatever the exit status", () => {
    const result: GhResult = { status: 8, stderr: "", stdout: '[{"bucket":"pending","link":"https://ci/1","name":"Required"}]' };
    expect(parseRequiredChecks(result)).toEqual(pending);
  });

  test("treats checks that have not started as none yet", () => {
    const result: GhResult = { status: 1, stderr: "no required checks reported on the 'x' branch\n", stdout: "" };
    expect(parseRequiredChecks(result)).toBeNull();
  });

  test("throws on any other gh failure", () => {
    expect(() => parseRequiredChecks({ status: 1, stderr: "HTTP 502", stdout: "" })).toThrow("HTTP 502");
  });
});

describe("decide", () => {
  test("keeps waiting while required checks run", () => {
    expect(decide(view(), pending, 0)).toBeNull();
    expect(decide(view(), null, 0)).toBeNull();
  });

  test("reports a merge with its commit", () => {
    expect(decide(view({ mergeCommit: { oid: "abc123" }, state: "MERGED" }), [], 0))
      .toEqual({ code: 0, line: "merged o/r#12 as abc123" });
  });

  test("reports a failed or cancelled required check with its log", () => {
    const failed: readonly RequiredCheck[] = [
      { bucket: "fail", link: "https://ci/2", name: "Required" },
      { bucket: "cancel", link: "https://ci/3", name: "Lint" },
    ];
    expect(decide(view(), failed, 0)).toEqual({
      code: 1,
      line: "failed o/r#12: Required fail https://ci/2, Lint cancel https://ci/3",
    });
  });

  test("reports a closed pull request and a conflict", () => {
    expect(decide(view({ state: "CLOSED" }), [], 0)?.code).toBe(3);
    expect(decide(view({ mergeStateStatus: "DIRTY" }), pending, 0)?.code).toBe(4);
  });

  test("waits briefly for auto-merge once checks pass", () => {
    expect(decide(view(), passing, 0)).toBeNull();
    expect(decide(view(), passing, greenGraceMilliseconds - 1)).toBeNull();
    expect(decide(view(), passing, greenGraceMilliseconds)?.code).toBe(2);
  });

  test("says green at once when nothing will merge it", () => {
    expect(decide(view({ autoMergeRequest: null }), passing, 0)?.line)
      .toBe("green o/r#12: required checks passed and auto-merge is not queued");
    expect(decide(view({ isDraft: true }), passing, 0)?.code).toBe(2);
  });

  test("counts skipped required checks as passing", () => {
    expect(isGreen(view(), [{ bucket: "skipping", link: "", name: "Required" }])).toBe(true);
  });

  test("treats a clean pull request without required checks as green", () => {
    expect(isGreen(view({ mergeStateStatus: "CLEAN" }), null)).toBe(true);
    expect(isGreen(view({ mergeStateStatus: "BLOCKED" }), null)).toBe(false);
  });
});

describe("parseArguments", () => {
  test("reads a pull request and options", () => {
    expect(parseArguments(["12", "--repo", "o/r", "--interval=30", "--timeout", "90m"])).toEqual({
      intervalSeconds: 30,
      pull: "12",
      repo: "o/r",
      timeoutSeconds: 5_400,
      verbose: false,
    });
  });

  test("refuses unsafe or unreadable input", () => {
    expect(parseArguments(["12", "--interval", "5"])).toContain("at least 15 seconds");
    expect(parseArguments(["12", "--repo", "not a repo"])).toContain("OWNER/REPO");
    expect(parseArguments(["12", "13"])).toContain("one pull request");
    expect(parseArguments([])).toStartWith("usage:");
  });

  test("reads durations", () => {
    expect(parseDuration("6h")).toBe(21_600);
    expect(parseDuration("45m")).toBe(2_700);
    expect(parseDuration("90")).toBe(90);
    expect(parseDuration("soon")).toBeNull();
  });
});

describe("waitForPull", () => {
  function scripted(responses: readonly GhResult[]) {
    const calls: string[][] = [];
    let clock = 0;
    let index = 0;
    return {
      calls,
      dependencies: {
        gh: (arguments_: readonly string[]) => {
          calls.push([...arguments_]);
          const response = responses[index % responses.length]!;
          index += 1;
          return response;
        },
        log: () => {},
        now: () => clock,
        sleep: async (milliseconds: number) => {
          clock += milliseconds;
        },
      },
    };
  }
  const ok = (value: unknown): GhResult => ({ status: 0, stderr: "", stdout: JSON.stringify(value) });
  const options = { intervalSeconds: 60, pull: "12", repo: "o/r", timeoutSeconds: 3_600, verbose: false };

  test("waits through pending checks until the merge", async () => {
    const run = scripted([
      ok(view()), { status: 1, stderr: "no required checks reported on the 'x' branch", stdout: "" },
      ok(view()), { status: 8, stderr: "", stdout: JSON.stringify(pending) },
      ok(view({ mergeCommit: { oid: "def456" }, state: "MERGED" })),
    ]);
    expect(await waitForPull(options, run.dependencies)).toEqual({ code: 0, line: "merged o/r#12 as def456" });
    expect(run.calls[0]).toEqual(["pr", "view", "12", "--repo", "o/r", "--json", "autoMergeRequest,isDraft,mergeCommit,mergeStateStatus,number,state,url"]);
    expect(run.calls[1]).toEqual(["pr", "checks", "12", "--repo", "o/r", "--required", "--json", "bucket,link,name"]);
    expect(run.calls).toHaveLength(5);
  });

  test("gives up after five gh failures in a row", async () => {
    const run = scripted([{ status: 1, stderr: "HTTP 401: Bad credentials", stdout: "" }]);
    const outcome = await waitForPull(options, run.dependencies);
    expect(outcome.code).toBe(6);
    expect(outcome.line).toContain("Bad credentials");
  });

  test("stops at the timeout", async () => {
    const run = scripted([ok(view()), { status: 8, stderr: "", stdout: JSON.stringify(pending) }]);
    const outcome = await waitForPull({ ...options, timeoutSeconds: 300 }, run.dependencies);
    expect(outcome.code).toBe(5);
  });
});
