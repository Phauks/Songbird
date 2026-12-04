/**
 * Song prep against a stand-in for the rented GPU worker: songs are found, sent, saved and
 * finished, and a refused, stuck or unwanted machine is swapped. Run with `bun test box`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_PREP_SETTINGS,
  type SongPrep as PrepStatus,
} from "../src/lib/core/prep/prep.ts";
import {
  jobIdFor,
  STALL_MS,
  type JobSpec,
  type WorkerBoard,
  type WorkerJob,
} from "../src/lib/core/prep/gpu-jobs.ts";
import type { StemPackage } from "../src/lib/core/prep/separation.ts";
import type { Song } from "../src/lib/core/songs/songs.ts";
import type { WorkerClient } from "./gpu-link.ts";
import { SongPrep, type GpuWorkers, type WorkerRoute } from "./prep.ts";

const song: Song = {
  id: "deezer:1",
  title: "Dancing Queen",
  artist: "ABBA",
  duration: 231,
  colors: ["#000", "#fff"],
};
const VIDEO = "abcdefghijk";

const pkg: StemPackage = {
  input_sha256: "a".repeat(64),
  model: "htdemucs",
  model_tag: "htdemucs",
  input_rate: 44100,
  input_frames: 441000,
  rate: 44100,
  frames: 441000,
  seconds: 10,
  start_offset_seconds: 0,
  stems: { vocals: "vocals.opus", other: "other.opus" },
  length_fix_frames: {},
  backend: "vulkan",
  seconds_taken: 5,
};

const FILES: Record<string, string> = {
  "package.json": JSON.stringify(pkg),
  "vocals.opus": "OPUS vocals",
  "other.opus": "OPUS other",
  "lyrics.json": '{"lines":[]}',
  "video.mp4": "MP4 video",
};

/** How a job moves on each status poll: the n-th poll since it was sent. */
type Script = (n: number, spec: JobSpec) => Partial<WorkerJob>;

const finishes: Script = (n) =>
  n < 1
    ? { phase: "downloading", progress: 0.5 }
    : n < 2
      ? {
          phase: "finishing",
          playable: true,
          files: pick("package.json", "vocals.opus", "other.opus"),
          pending: ["lyrics"],
        }
      : {
          phase: "done",
          playable: true,
          files: pick(
            "package.json",
            "vocals.opus",
            "other.opus",
            "lyrics.json",
          ),
          warnings: ["no-beats"],
          seconds: 10,
        };

function pick(...names: string[]): Record<string, number> {
  return Object.fromEntries(names.map((name) => [name, FILES[name].length]));
}

/** One rented machine's worker, in memory. */
class FakeWorker {
  readonly submitted: JobSpec[] = [];
  readonly removed: string[] = [];
  readonly #jobs = new Map<string, { spec: JobSpec; polls: number }>();
  #version = 0;
  constructor(
    readonly name: string,
    readonly script: Script,
  ) {}

  readonly searches: boolean[] = [];
  async search(title: string, artist: string, video = false) {
    this.searches.push(video);
    if (video)
      return {
        found: [
          {
            id: VIDEO,
            title: `${artist} - ${title} (Official Music Video)`,
            channel: artist,
            duration: 240,
          },
        ],
      };
    return {
      found: [
        { id: VIDEO, title, channel: `${artist} - Topic`, duration: 231 },
      ],
    };
  }

  async submit(spec: JobSpec) {
    this.submitted.push(spec);
    if (!this.#jobs.has(spec.id)) this.#jobs.set(spec.id, { spec, polls: 0 });
    return {};
  }

  async jobs(): Promise<WorkerBoard> {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const jobs: WorkerJob[] = [];
    for (const [id, entry] of this.#jobs) {
      jobs.push({
        id,
        youtube: entry.spec.youtube,
        priority: entry.spec.priority ?? 0,
        phase: "queued",
        progress: null,
        playable: false,
        files: {},
        pending: [],
        warnings: [],
        failed: {},
        error: null,
        seconds: null,
        source: null,
        timings: {},
        ...this.script(entry.polls, entry.spec),
      });
      entry.polls++;
    }
    return {
      version: ++this.#version,
      songsAtOnce: 3,
      downloadsAtOnce: 2,
      jobs,
    };
  }

  async remove(id: string) {
    this.removed.push(id);
    this.#jobs.delete(id);
  }

  failVideo = false;
  async download(_id: string, name: string, out: string) {
    if (name === "video.mp4" && this.failVideo)
      throw new Error("the link dropped");
    writeFileSync(out, FILES[name]);
  }
}

/** The rented GPU: hands out one machine at a time and rents a fresh one on `replace`. */
class FakeGpu implements GpuWorkers {
  readonly replaced: { machine: string; why: string }[] = [];
  readonly done: number[] = [];
  current: FakeWorker | null;
  #next = 2;
  constructor(
    readonly scripts: Script[],
    readonly none = false,
  ) {
    this.current = new FakeWorker("m1", scripts[0]);
  }
  async worker(): Promise<WorkerRoute> {
    if (this.none || !this.current) return { place: "none", why: "no key" };
    return {
      place: "rented",
      client: this.current as unknown as WorkerClient,
      machine: this.current.name,
    };
  }
  busy(): void {}
  songDone(seconds: number): void {
    this.done.push(seconds);
  }
  async replace(machine: string, why: string): Promise<void> {
    this.replaced.push({ machine, why });
    const script =
      this.scripts[Math.min(this.#next - 1, this.scripts.length - 1)];
    this.current = new FakeWorker(`m${this.#next++}`, script);
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function setup(gpu: FakeGpu, now?: () => number, videoMode = false) {
  const root = mkdtempSync(join(tmpdir(), "songbird-prep-"));
  dirs.push(root);
  const failed: { code: string; detail: string }[] = [];
  const playable: string[] = [];
  const options = {
    dataDir: join(root, "data"),
    stemsDir: join(root, "stems"),
    downloadsDir: join(root, "downloads"),
    gpu,
    settings: () => DEFAULT_PREP_SETTINGS,
    videoMode: () => videoMode,
    downloadUrl: (path: string) => `/downloads/${path}`,
    onChange: () => undefined,
    onFailed: (_song: Song, code: string, detail: string) =>
      failed.push({ code, detail }),
    onPlayable: (id: string) => playable.push(id),
    pollSeconds: 0,
    retryMs: 5,
    now,
  };
  return { prep: new SongPrep(options), options, failed, playable, root };
}

async function until(
  check: () => boolean,
  what: string,
  ms = 3000,
): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const step = (prep: SongPrep): PrepStatus["step"] | undefined =>
  prep.status(song.id)?.step;

describe("song prep on the rented GPU", () => {
  test("finds the song, sends it, saves its files and makes it ready", async () => {
    const gpu = new FakeGpu([finishes]);
    const { prep, options, playable } = setup(gpu);
    prep.want([song]);
    await until(() => step(prep) === "ready", "the song to be ready");

    const worker = gpu.current!;
    expect(worker.submitted[0]).toMatchObject({
      id: jobIdFor(song.id),
      youtube: VIDEO,
      priority: 0,
      kbps: 128,
    });
    expect(worker.removed).toEqual([jobIdFor(song.id)]);
    const dir = join(options.stemsDir, pkg.input_sha256, pkg.model);
    for (const file of [
      "package.json",
      "vocals.opus",
      "other.opus",
      "lyrics.json",
    ])
      expect(existsSync(join(dir, file))).toBe(true);
    const status = prep.status(song.id)!;
    expect(status.playable).toBe(true);
    expect(status.warnings).toEqual(["no-beats"]);
    expect(status.source).toMatchObject({
      sourceId: "youtube",
      ref: VIDEO,
      kind: "official-audio",
    });
    expect(playable).toEqual([song.id]);
    expect(gpu.done).toEqual([10]);
    expect(prep.working).toEqual([]);

    // The next night, the package on disk makes the song ready without the worker.
    const again = new SongPrep({
      ...options,
      gpu: new FakeGpu([finishes], true),
    });
    expect(again.isPrepared(song.id)).toBe(true);
    again.want([song]);
    expect(again.status(song.id)?.step).toBe("ready");
  });

  test("fails every song when no machine can be had", async () => {
    const { prep, failed } = setup(new FakeGpu([finishes], true));
    prep.want([song]);
    await until(() => step(prep) === "failed", "the song to fail");
    expect(prep.status(song.id)?.problem).toBe("separator-missing");
    expect(failed[0].detail).toContain("no key");
  });

  test("tries one fresh machine when YouTube refuses a song, then gives up", async () => {
    const refused: Script = () => ({
      phase: "failed",
      error: "Download failed: Sign in to confirm you’re not a bot",
    });
    const gpu = new FakeGpu([refused, refused]);
    const { prep, failed } = setup(gpu);
    prep.want([song]);
    await until(() => step(prep) === "failed", "the song to fail");
    expect(gpu.replaced).toHaveLength(1);
    expect(gpu.replaced[0]).toMatchObject({
      machine: "m1",
      why: "YouTube refused a song",
    });
    expect(gpu.current!.submitted).toHaveLength(1);
    expect(failed[0].code).toBe("youtube-blocked");
  });

  test("the second machine gets the song when YouTube refused the first", async () => {
    const refused: Script = () => ({
      phase: "failed",
      error: "Download failed: HTTP Error 429: Too Many Requests",
    });
    const gpu = new FakeGpu([refused, finishes]);
    const { prep } = setup(gpu);
    prep.want([song]);
    await until(() => step(prep) === "ready", "the song to be ready");
    expect(gpu.replaced.map((r) => r.machine)).toEqual(["m1"]);
  });

  test("swaps a machine whose song stops moving", async () => {
    let clock = 1_000_000;
    const stuck: Script = () => ({ phase: "separating" });
    const gpu = new FakeGpu([stuck, finishes]);
    const { prep } = setup(gpu, () => clock);
    prep.want([song]);
    await until(() => step(prep) === "separating", "separating");
    clock += STALL_MS + 1;
    await until(
      () => step(prep) === "ready",
      "the song to be ready on a fresh machine",
    );
    expect(gpu.replaced[0].why).toContain("no progress");
  });

  test("the host can ask for another machine while a song is not loading", async () => {
    const slow: Script = () => ({ phase: "downloading", progress: 0.1 });
    const gpu = new FakeGpu([slow, finishes]);
    const { prep } = setup(gpu);
    expect(await prep.swapMachine()).toBe(false);
    prep.want([song]);
    await until(() => step(prep) === "downloading", "downloading");
    expect(prep.working).toEqual([song.id]);
    expect(await prep.swapMachine()).toBe(true);
    expect(gpu.replaced[0]).toMatchObject({
      machine: "m1",
      why: "the host asked for another machine",
    });
    await until(
      () => step(prep) === "ready",
      "the song to be ready on a fresh machine",
    );
  });

  test("refuses a package that names a file outside the song folder", async () => {
    const evil = { ...pkg, stems: { vocals: "../../escape.opus" } };
    const original = FILES["package.json"];
    FILES["package.json"] = JSON.stringify(evil);
    try {
      const gpu = new FakeGpu([finishes]);
      const { prep, root } = setup(gpu);
      prep.want([song]);
      await until(
        () => step(prep) === "failed",
        "the bad package to be refused",
      );
      expect(gpu.replaced).toEqual([]);
      expect(gpu.current!.removed).toEqual([jobIdFor(song.id)]);
      expect(existsSync(join(root, "escape.opus"))).toBe(false);
      expect(prep.isPlayable(song.id)).toBe(false);
    } finally {
      FILES["package.json"] = original;
    }
  });
});

test("the saved pointer names the song and its package", async () => {
  const gpu = new FakeGpu([finishes]);
  const { prep, options } = setup(gpu);
  prep.want([song]);
  await until(() => step(prep) === "ready", "the song to be ready");
  const { songFolder } = await import("./facts.ts");
  const pointer = JSON.parse(
    readFileSync(
      join(options.dataDir, "songs", songFolder(song.id), "package.json"),
      "utf8",
    ),
  );
  expect(pointer).toMatchObject({
    songId: song.id,
    sha256: pkg.input_sha256,
    model: pkg.model,
    seconds: 10,
  });
});

describe("video mode", () => {
  const withVideo: Script = (n) =>
    n < 1
      ? {
          phase: "finishing",
          playable: true,
          files: pick("package.json", "vocals.opus", "other.opus"),
          pending: ["video"],
        }
      : {
          phase: "done",
          playable: true,
          files: pick("package.json", "vocals.opus", "other.opus", "video.mp4"),
          seconds: 10,
        };

  test("asks for the music video, saves it with the downloads, and the stage gets its address", async () => {
    const gpu = new FakeGpu([withVideo]);
    const { prep, options } = setup(gpu, undefined, true);
    prep.want([song]);
    await until(() => step(prep) === "ready", "the song to be ready");
    const worker = gpu.current!;
    await until(
      () => !!prep.status(song.id)?.audio?.video && worker.removed.length > 0,
      "the video to be saved",
    );
    expect(worker.searches).toEqual([true]);
    expect(worker.submitted[0].video).toBe(720);
    const path = join(options.downloadsDir, `${VIDEO}.video.mp4`);
    expect(readFileSync(path, "utf8")).toBe("MP4 video");
    expect(prep.status(song.id)?.audio?.video).toBe(`/downloads/${path}`);
    expect(prep.status(song.id)?.source?.kind).toBe("music-video");
    expect(worker.removed).toEqual([jobIdFor(song.id)]);

    // The next night the saved video comes back with the song.
    const again = new SongPrep({
      ...options,
      gpu: new FakeGpu([finishes], true),
    });
    again.want([song]);
    expect(again.status(song.id)?.audio?.video).toBe(`/downloads/${path}`);
  });

  test("a video that cannot be saved leaves the song ready, with a warning", async () => {
    const gpu = new FakeGpu([withVideo]);
    gpu.current!.failVideo = true;
    const { prep } = setup(gpu, undefined, true);
    prep.want([song]);
    await until(() => step(prep) === "ready", "the song to be ready");
    expect(prep.isPlayable(song.id)).toBe(true);
    // The video is saved on the side, so its warning comes once the job is finished.
    await until(
      () => !!prep.status(song.id)?.warnings?.includes("no-video"),
      "the no-video warning",
    );
    expect(prep.status(song.id)?.audio?.video).toBeUndefined();
  });

  test("without video mode no video is asked for", async () => {
    const gpu = new FakeGpu([finishes]);
    const { prep } = setup(gpu);
    prep.want([song]);
    await until(() => step(prep) === "ready", "the song to be ready");
    expect(gpu.current!.searches).toEqual([false]);
    expect(gpu.current!.submitted[0].video).toBeUndefined();
  });
});

describe("byte ranges for the music video", () => {
  test("reads the forms a video element sends, and refuses the rest", async () => {
    const { byteRange } = await import("./song-data.ts");
    expect(byteRange("bytes=0-", 1000)).toEqual({ start: 0, end: 999 });
    expect(byteRange("bytes=100-199", 1000)).toEqual({ start: 100, end: 199 });
    expect(byteRange("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange("bytes=-200", 1000)).toEqual({ start: 800, end: 999 });
    expect(byteRange("bytes=1000-", 1000)).toBeNull();
    expect(byteRange("bytes=5-2", 1000)).toBeNull();
    expect(byteRange("bytes=-", 1000)).toBeNull();
    expect(byteRange("bytes=0-1,5-9", 1000)).toBeNull();
    expect(byteRange("items=0-1", 1000)).toBeNull();
  });
});
