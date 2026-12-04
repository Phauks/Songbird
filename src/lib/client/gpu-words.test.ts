import { describe, expect, it } from "vitest";
import {
  DEFAULT_RENTED_GPU_SETTINGS,
  type GpuProblem,
  type StopReason,
} from "#lib/core/prep/rented-gpu.ts";
import { formatDollars } from "./language.svelte.ts";
import {
  gpuProblemWords,
  hoursWords,
  machineWords,
  stopWords,
  uptimeWords,
} from "./gpu-words.ts";

const machine = {
  dollarsPerHour: 0.06,
  downloadDollarsPerGb: 0.01,
  uploadDollarsPerGb: 0.01,
  startedAt: 0,
  songs: 0,
};

describe("rented GPU words", () => {
  it("says how long the machine has been up", () => {
    expect(uptimeWords(5 * 60_000 + 30_000)).toBe("5 min");
    expect(uptimeWords(72 * 60_000)).toBe("1 h 12 min");
    expect(uptimeWords(-1)).toBe("0 min");
  });

  it("names the machine when the rental site said what it is", () => {
    expect(
      machineWords({ ...machine, gpu: "RTX 3060", place: "Quebec, CA" }),
    ).toBe("RTX 3060 in Quebec, CA");
    expect(machineWords({ ...machine, gpu: "RTX 3060" })).toBe("RTX 3060");
    expect(machineWords(machine)).toBeNull();
    expect(machineWords(undefined)).toBeNull();
  });

  it("words every stop reason with the limit that applied", () => {
    const settings = { ...DEFAULT_RENTED_GPU_SETTINGS, maxHours: 1.5 };
    const reasons: StopReason[] = [
      "max-hours",
      "idle",
      "budget",
      "start-timeout",
      "turned-off",
      "host",
      "closing",
      "failed",
      "leftover",
    ];
    for (const reason of reasons)
      expect(stopWords({ reason, at: 0 }, settings)).toMatch(/^Stopped at /);
    expect(stopWords({ reason: "idle", at: 0 }, settings)).toContain(
      "no songs for 20 minutes",
    );
    expect(stopWords({ reason: "max-hours", at: 0 }, settings)).toContain(
      "1.5 h limit",
    );
  });

  it("words every problem, naming the rental site", () => {
    const codes: GpuProblem[] = [
      "no-key",
      "budget",
      "no-offer",
      "no-worker",
      "start-failed",
      "unreachable",
      "keychain",
      "provider",
    ];
    for (const code of codes)
      expect(gpuProblemWords(code, "Vast.ai").length).toBeGreaterThan(10);
    expect(gpuProblemWords("no-key", "Vast.ai")).toBe(
      "Save a Vast.ai key to start.",
    );
  });

  it("writes hours and dollars", () => {
    expect(hoursWords(4)).toBe("4 h");
    expect(hoursWords(0.5)).toBe("0.5 h");
    expect(formatDollars(2)).toBe("$2.00");
    expect(formatDollars(0.056, 3)).toBe("$0.056");
    expect(formatDollars(0.06, 3)).toBe("$0.06");
  });
});
