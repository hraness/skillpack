import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireMachineLock, MachineLockTimeoutError, withAquaAdmission } from "./machine-lock";
import { QueueWaitDurations } from "./telemetry";

// A separate CI process either reserves the real Aqua file or keeps an older
// ticket locked while the desktop becomes available. No display is involved.
const peer = `import fcntl, os, sys
path = sys.argv[1]
fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o666)
fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
print("held", flush=True)
sys.stdin.read()
`;
const probe = `import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_RDWR)
try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit(1)
`;

test("local queue timing accumulates permit waits and excludes CI between attempts", () => {
  for (const cancelledDuringCapability of [false, true]) {
    const timing = new QueueWaitDurations();
    timing.mark("capability", 20);
    timing.mark("cpu", 30);
    timing.mark(null, 45); // Lost the desktop at admission. A local slot and CPU were released.
    timing.mark("capability", 400);
    if (cancelledDuringCapability) {
      timing.mark(null, 410);
      expect(timing.capabilityMilliseconds).toBe(20);
      expect(timing.cpuMilliseconds).toBe(15);
    } else {
      timing.mark("cpu", 410);
      timing.mark(null, 430);
      expect(timing.capabilityMilliseconds).toBe(20);
      expect(timing.cpuMilliseconds).toBe(35);
    }
  }
});

test("desktop commands join the CI Aqua queue before reserving the machine", async () => {
  const root = mkdtempSync(join(tmpdir(), "oh-ci-aqua-"));
  const path = join(root, "machine.lock");
  const aqua = path + ".aqua";
  const queue = aqua + ".queue";
  mkdirSync(queue);
  const config = { mode: "shared" as const, path, source: "test", waitTimeoutMilliseconds: 100 };
  try {
    for (const holder of [aqua, join(queue, "00000000000000000001-42")]) {
      const child = Bun.spawn(["python3", "-I", "-c", peer, holder], { stdin: "pipe", stdout: "pipe" });
      try {
        const ready = await child.stdout.getReader().read();
        expect(new TextDecoder().decode(ready.value)).toContain("held");
        await expect(acquireMachineLock(config, { aqua: true, log: () => {} })).rejects.toBeInstanceOf(MachineLockTimeoutError);
        expect(readdirSync(queue)).toEqual(holder === aqua ? [] : ["00000000000000000001-42"]);
        // No gate or machine reservation while blocked at Aqua. Compute can run.
        expect(existsSync(path + ".gate")).toBe(false);
        const compute = await acquireMachineLock(config, { log: () => {} });
        expect(compute).not.toBeNull();
        compute?.release();
        rmSync(path + ".gate");
        const cancelled = await acquireMachineLock(config, { aqua: true, cancelled: () => true, log: () => {} });
        expect(cancelled).toBeNull();
      } finally {
        child.stdin.end();
        await child.exited;
      }
    }
    // Both the previous peer's abandoned ticket and an independent stale entry
    // are reclaimed; neither prevents a new reservation.
    writeFileSync(join(queue, "00000000000000000002-43"), "");
    const ours = await acquireMachineLock(config, { aqua: true, log: () => {} });
    expect(ours).not.toBeNull();
    try {
      expect(readdirSync(queue)).toEqual([]);
      expect(Bun.spawnSync(["python3", "-I", "-c", probe, aqua]).exitCode).toBe(1);
    } finally { ours?.release(); }
    expect(Bun.spawnSync(["python3", "-I", "-c", probe, aqua]).exitCode).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a slow local admission leaves the desktop available and yields permits to rejoin CI", async () => {
  const root = mkdtempSync(join(tmpdir(), "oh-aqua-admit-"));
  const path = join(root, "machine.lock");
  const config = { mode: "shared" as const, path, source: "test", waitTimeoutMilliseconds: 4_000 };
  let tries = 0;
  let childRan = 0;
  try {
    const status = await withAquaAdmission(config, () => false, async (claim) => {
      if (++tries === 1) {
        await Bun.sleep(220);
        const ci = Bun.spawn(["python3", "-I", "-c", peer, path + ".aqua"], { stdin: "pipe", stdout: "pipe" });
        try {
          const ready = await ci.stdout.getReader().read();
          expect(new TextDecoder().decode(ready.value)).toContain("held");
          // CI took the desk while local permits were queued. claim must unwind this
          // callback promptly so the next CI turn can be awaited without those permits.
          await claim();
          throw new Error("local admission overtook CI");
        } finally { ci.stdin.end(); await ci.exited; }
      }
      await claim();
      childRan++;
      expect(Bun.spawnSync(["python3", "-I", "-c", probe, path + ".aqua"]).exitCode).toBe(1);
      return 17;
    });
    expect(status).toBe(17);
    expect(tries).toBe(2);
    expect(childRan).toBe(1);
    expect(Bun.spawnSync(["python3", "-I", "-c", probe, path + ".aqua"]).exitCode).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("time spent waiting for local permits does not exhaust the CI wait limit", async () => {
  const root = mkdtempSync(join(tmpdir(), "oh-aqua-budget-"));
  const path = join(root, "machine.lock");
  try {
    const result = await withAquaAdmission({ mode: "shared", path, source: "test", waitTimeoutMilliseconds: 50 },
      () => false, async (claim) => {
        await Bun.sleep(220);
        await claim();
        return "ran";
      });
    expect(result).toBe("ran");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
