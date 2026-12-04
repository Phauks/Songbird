/**
 * Song files on the host's disk: finds what each prepared song left behind and clears it when
 * the rules in src/lib/core/storage.ts say so (end of the night by default, a size limit for a
 * small Songbird Box; Trevor, 2026-12-03). See docs/storage.md.
 *
 * What a song leaves:
 *   DATA_DIR/songs/<song folder>/package.json   pointer to the stems, a few hundred bytes
 *   DATA_DIR/songs/<song folder>/facts.json     song facts, a few KB (never cleared here)
 *   <stems>/<sha256>/<model>/*.wav              the four stems, about 85 MB each for 4 minutes
 *   <stems>/<sha256>/<model>/*.json             melody, lyrics, loudness, visuals, romanization
 *   DATA_DIR/downloads/<video id>.m4a           the downloaded recording, about 4 MB
 *   DATA_DIR/downloads/<video id>.video.mp4     the music video, in video mode
 *
 * Clearing removes the big files. With "keep timings" on, the pointer and the small JSON files
 * stay, and the processor makes the stems again into the same folder when the song is sung
 * again (processor/src/package.rs keeps the JSON files when the recording is the same).
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, join } from "node:path";
import type { StoredSong } from "../src/lib/core/storage.ts";
import { songFolder } from "./facts.ts";
import type { PackagePointer } from "./prep.ts";

export interface StorageOptions {
  dataDir: string;
  stemsDir: string;
  downloadsDir: string;
  /** Song ids the room knows, to name songs whose pointer is older than `songId`. */
  knownSongIds?: () => Iterable<string>;
  /** Last time each song id was sung, from the library. */
  lastSung?: (songId: string) => number | undefined;
  /** Song ids using a download, for songs played without vocal removal (no pointer). */
  downloadUsers?: (ref: string) => string[];
  log?: (message: string, detail?: unknown) => void;
}

/** One group of files, with what clearing it removes. */
export interface SongFiles extends StoredSong {
  /** The song folders whose pointer names this package. */
  folders: string[];
  packageDir: string | null;
  stems: string[];
  downloads: string[];
}

const SHA = /^[0-9a-f]{64}$/;
const MODEL = /^[a-z0-9-]+$/;
const LEFTOVER_MS = 60 * 60 * 1000;

function size(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export class SongStorage {
  readonly #o: StorageOptions;

  constructor(options: StorageOptions) {
    this.#o = options;
  }

  /** Every song's files, grouped by recording. Songs already cleared (no big files) are left out. */
  scan(): SongFiles[] {
    const byFolder = new Map<string, string>();
    for (const id of this.#o.knownSongIds?.() ?? [])
      byFolder.set(songFolder(id), id);

    const groups = new Map<string, SongFiles>();
    const claimedDownloads = new Set<string>();
    const songsDir = join(this.#o.dataDir, "songs");
    for (const folder of list(songsDir)) {
      const file = join(songsDir, folder, "package.json");
      let pointer: PackagePointer & { songId?: string };
      try {
        pointer = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (!SHA.test(pointer.sha256) || !MODEL.test(pointer.model)) continue;
      const songId =
        typeof pointer.songId === "string"
          ? pointer.songId
          : byFolder.get(folder);
      const packageDir = join(this.#o.stemsDir, pointer.sha256, pointer.model);
      const key = `stems/${pointer.sha256}/${pointer.model}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          songIds: [],
          folders: [],
          packageDir,
          stems: this.#stemFiles(packageDir),
          downloads: [],
          bytes: 0,
          lastUsed: 0,
        };
        groups.set(key, group);
      }
      group.folders.push(folder);
      if (songId && !group.songIds.includes(songId)) group.songIds.push(songId);
      group.lastUsed = Math.max(
        group.lastUsed,
        pointer.preparedAt ?? 0,
        (songId && this.#o.lastSung?.(songId)) || 0,
      );
      for (const path of this.#downloadsOf(pointer)) {
        claimedDownloads.add(basename(path));
        if (!group.downloads.includes(path)) group.downloads.push(path);
      }
    }

    // Downloads no pointer names: songs played without vocal removal, or a split that failed.
    const loose = new Map<string, SongFiles>();
    for (const name of list(this.#o.downloadsDir)) {
      if (claimedDownloads.has(name)) continue;
      const path = join(this.#o.downloadsDir, name);
      const ref = name.replace(
        /\.video\.mp4$|\.m4a$|\.part$|\.video\.mp4\.part$|\.m4a\.part$/g,
        "",
      );
      const key = `downloads/${ref}`;
      let group = loose.get(key);
      if (!group) {
        group = {
          key,
          songIds: this.#o.downloadUsers?.(ref) ?? [],
          folders: [],
          packageDir: null,
          stems: [],
          downloads: [],
          bytes: 0,
          lastUsed: 0,
        };
        loose.set(key, group);
      }
      group.downloads.push(path);
      group.lastUsed = Math.max(group.lastUsed, mtime(path));
    }

    const all = [...groups.values(), ...loose.values()];
    for (const group of all)
      group.bytes = [...group.stems, ...group.downloads].reduce(
        (sum, path) => sum + size(path),
        0,
      );
    return all.filter((group) => group.bytes > 0);
  }

  /**
   * Removes a group's big files. With keepTimings off, its package folder and pointers go too,
   * so nothing of the song is left but its facts.
   */
  clear(group: SongFiles, keepTimings: boolean): number {
    let freed = 0;
    const remove = (path: string, options: { recursive?: boolean } = {}) => {
      try {
        rmSync(path, { force: true, ...options });
      } catch (error) {
        this.#o.log?.("could not delete a song file", {
          path,
          error: String(error),
        });
      }
    };
    for (const path of [...group.stems, ...group.downloads]) {
      freed += size(path);
      remove(path);
    }
    if (!keepTimings && group.packageDir) {
      remove(group.packageDir, { recursive: true });
      const shaDir = join(group.packageDir, "..");
      if (list(shaDir).length === 0) remove(shaDir, { recursive: true });
      for (const folder of group.folders)
        remove(join(this.#o.dataDir, "songs", folder, "package.json"));
    }
    this.#o.log?.("cleared song files", {
      key: group.key,
      songs: group.songIds,
      freed,
      keepTimings,
    });
    return freed;
  }

  /**
   * Work the processor or a download left behind when it stopped part way (`.work-*` folders in
   * the stems folder, `.part` downloads), once they are an hour old.
   */
  clearLeftovers(now: number): void {
    for (const name of list(this.#o.stemsDir))
      if (
        name.startsWith(".work-") &&
        now - mtime(join(this.#o.stemsDir, name)) > LEFTOVER_MS
      )
        rmSync(join(this.#o.stemsDir, name), { recursive: true, force: true });
    for (const name of list(this.#o.downloadsDir))
      if (
        name.endsWith(".part") &&
        now - mtime(join(this.#o.downloadsDir, name)) > LEFTOVER_MS
      )
        rmSync(join(this.#o.downloadsDir, name), { force: true });
  }

  #stemFiles(packageDir: string): string[] {
    try {
      const pkg = JSON.parse(
        readFileSync(join(packageDir, "package.json"), "utf8"),
      ) as { stems?: Record<string, string> };
      return Object.values(pkg.stems ?? {})
        .filter((file) => typeof file === "string" && basename(file) === file)
        .map((file) => join(packageDir, file))
        .filter((path) => existsSync(path));
    } catch {
      return [];
    }
  }

  #downloadsOf(pointer: PackagePointer): string[] {
    const out: string[] = [];
    const ref = pointer.source?.ref;
    if (typeof ref === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(ref)) {
      for (const name of [`${ref}.m4a`, `${ref}.video.mp4`]) {
        const path = join(this.#o.downloadsDir, name);
        if (existsSync(path)) out.push(path);
      }
    }
    if (typeof pointer.videoPath === "string") {
      // Only ever a file inside the downloads folder, whatever the pointer says.
      const path = join(this.#o.downloadsDir, basename(pointer.videoPath));
      if (existsSync(path) && !out.includes(path)) out.push(path);
    }
    return out;
  }
}
