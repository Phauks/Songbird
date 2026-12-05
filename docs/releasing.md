# Releasing Songbird

Songbird is a web app: every screen is a page from the Songbird relay, so deploying the relay updates every screen (`relay/README.md`, "Deploy"). Nobody installs a file from a release. A release carries one thing: the rented GPU worker bundle for that version.

## What a release carries

**The GPU worker bundle** (`songbird-processor`, `songbird-lyrics`, Deno and audio.cpp, built by `.github/workflows/worker-bundle.yml`) is a release asset that each rented machine fetches and hash-checks when it starts (docs/rented-gpu.md). The relay reads the `.sha256` of its own version's release when it rents (`relay/src/worker-bundle.ts`); until a version has a release, it uses the rolling `worker-dev` prerelease that CI updates on each merge to main (Trevor, 2026-12-04). The machine fetches the newest yt-dlp from yt-dlp's own release at start, so the downloader is always current without the host doing anything. yt-dlp's README calls its nightly channel "the recommended channel for regular users" and says the latest stable is "often 'stale' and prone to external breakage" (https://github.com/yt-dlp/yt-dlp).

The models are pinned (`processor/engine.toml`) and only change with a new bundle.

## Making a release

1. `bun run release:version 0.2.0` sets the version in `package.json` and `src/lib/core/updates/version.ts`. Merge that through a pull request. (Asking Claude in the project to "set the version to 0.2.0" does the same.)
2. When you are ready, release it from GitHub (Trevor, 2026-12-04):
   - Open the repository's **Actions** tab, pick **Release** on the left, and press **Run workflow**.
   - Leave **Use workflow from** on `main` and the version box empty (it uses the version on main), then press the green **Run workflow**.
   - Or from a terminal: tag main and push the tag, `git tag v0.2.0 && git push origin v0.2.0`. Both do the same.
3. `.github/workflows/release.yml` checks the version, tags main (from the button), makes a draft release with notes generated from the merged pull requests, builds and attaches the worker bundle with its `.sha256`, and publishes the release only once the bundle is attached, so a rented machine never sees a half-built release.
4. Deploy the relay from the same main (`relay/README.md`), so the pages and the relay ask for this version's bundle.

If a version was already released, the button stops and says so: set a new version first. If the bundle build fails, **Re-run failed jobs** on that run finishes the same release; nothing is published until the bundle is attached.

Pull requests that change the release workflow or scripts only check the version and publish nothing.
