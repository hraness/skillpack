/**
 * Input idle times, display state and the session's lock state, read in a
 * process of its own.
 *
 * CoreGraphics can deadlock inside the call: on one Mac between 2026-11-28 and
 * 11-30, 18 `host-run presence` runs never returned, each stopped in
 * CGEventSourceSecondsSinceLastEventType, where SkyLight's CGSEventSourceForID
 * called CGSEventSourceShutdown and waited on a lock its own thread held. No
 * deadline inside the process can end that, so host-run asks this process
 * instead, gives up after a deadline, and ends it with SIGTERM.
 *
 * Each line on stdin asks for one sample; each answer is one JSON line on
 * stdout. It exits when stdin closes.
 */
import { createInterface } from "node:readline";

import { dlopen, FFIType, ptr } from "bun:ffi";

export type NativeFacts = {
  /** Seconds since the last key press (modifier keys included). */
  readonly keyIdleSeconds: number;
  /** Seconds since any keyboard, mouse or trackpad input. */
  readonly inputIdleSeconds: number;
  readonly locked: boolean;
  readonly displaysOnline: number;
  readonly displaysAwake: number;
};

function openNative() {
  const cg = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", {
    CGDisplayIsAsleep: { args: [FFIType.u32], returns: FFIType.bool },
    CGEventSourceSecondsSinceLastEventType: { args: [FFIType.i32, FFIType.u32], returns: FFIType.f64 },
    CGGetOnlineDisplayList: { args: [FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    CGSessionCopyCurrentDictionary: { args: [], returns: FFIType.ptr },
  });
  const cf = dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", {
    CFBooleanGetValue: { args: [FFIType.ptr], returns: FFIType.bool },
    CFDictionaryGetValue: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
    CFRelease: { args: [FFIType.ptr], returns: FFIType.void },
    CFStringCreateWithCString: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.ptr },
  });
  const lockedKey = cf.symbols.CFStringCreateWithCString(null, ptr(Buffer.from("CGSSessionScreenIsLocked\0")), 0x0800_0100);
  return { cf, cg, lockedKey };
}

function readNative(native: ReturnType<typeof openNative>): NativeFacts {
  const cg = native.cg.symbols;
  // HID system state counts hardware input only; 10 is key down, 12 flags changed, ~0 any input.
  const keyIdleSeconds = Math.min(
    cg.CGEventSourceSecondsSinceLastEventType(1, 10),
    cg.CGEventSourceSecondsSinceLastEventType(1, 12),
  );
  const inputIdleSeconds = cg.CGEventSourceSecondsSinceLastEventType(1, 0xffff_ffff);
  const displays = new Uint32Array(32);
  const count = new Uint32Array(1);
  cg.CGGetOnlineDisplayList(32, ptr(displays), ptr(count));
  const online = [...displays.subarray(0, count[0]!)];
  let locked = false;
  const session = cg.CGSessionCopyCurrentDictionary();
  if (session !== null) {
    const value = native.cf.symbols.CFDictionaryGetValue(session, native.lockedKey);
    locked = value !== null && native.cf.symbols.CFBooleanGetValue(value);
    native.cf.symbols.CFRelease(session);
  }
  return {
    displaysAwake: online.filter((id) => !cg.CGDisplayIsAsleep(id)).length,
    displaysOnline: online.length,
    inputIdleSeconds,
    keyIdleSeconds,
    locked,
  };
}

if (import.meta.main) {
  const native = openNative();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", () => {
    process.stdout.write(`${JSON.stringify(readNative(native))}\n`);
  });
  lines.on("close", () => process.exit(0));
}
