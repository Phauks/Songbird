# Releasing and updating Songbird

Trevor (2026-12-03): install once, then update from inside the app. Nothing installs without the host choosing it, unless "Install updates by itself" is on, and then only when Songbird closes. Every release builds Windows, Mac and Linux (Trevor chose "Build all three").

## What each person installs

| System | File on the release | Portable? | How it updates |
| --- | --- | --- | --- |
| Windows | `Songbird_X.Y.Z_x64-setup.exe` | No. Tauri makes no portable Windows build, and its updater works only through the NSIS or MSI installer (https://v2.tauri.app/plugin/updater/). The NSIS installer installs for the current user only, needs no admin rights, and goes into the user's AppData folder (https://v2.tauri.app/distribute/windows-installer/). | The Update button downloads the new installer, which runs with a small progress bar and reopens Songbird. |
| Mac | `Songbird_X.Y.Z_aarch64.dmg` (Apple silicon) or `_x64.dmg` (Intel) | Yes: the app can live in any folder. | The Update button replaces the app in place. |
| Linux and Steam Deck | `Songbird_X.Y.Z_amd64.AppImage` | Yes: one file. An AppImage "bundles all dependencies" (https://v2.tauri.app/distribute/appimage/); make it runnable and open it. | The Update button replaces the AppImage file. |

A truly portable Windows folder would need an updater of our own, because Tauri's only installs through an installer (our own reading of the updater docs above). We would build that only if it's needed.

### Mac: first open

Releases are ad-hoc signed (`signingIdentity: "-"`, https://v2.tauri.app/distribute/sign/macos/), not notarized, because Apple's free developer tier can't notarize (https://dev.to/tomtomdu73/ship-your-tauri-v2-app-like-a-pro-code-signing-for-macos-and-windows-part-12-3o9n). Tauri's guide says apps downloaded on Apple silicon must be signed, and without notarization macOS warns on first open. Open it the first time with right-click › Open, or run `xattr -dr com.apple.quarantine /Applications/Songbird.app`. Updates after that come through the app.

### Steam Deck

The AppImage runs in Desktop Mode. To open it from Game Mode, add it in Desktop Mode with Steam › Add a Game › Add a Non-Steam Game, which also gives it Steam Input (community guide: https://gist.github.com/denilsonsa/0d8c8be1731cb9edc0dde99303b3abd2). Game Mode is untested. A Steam Community thread reports that Tauri and Electron apps don't work there (https://steamcommunity.com/app/1675200/discussions/1/3416557114747120335/), and WebKitGTK, which Tauri uses on Linux, has known rendering problems on some systems (https://v2.tauri.app/develop/debug/linux-graphics/).

## What updates and how

1. **The app**, together with the room server and our Rust helpers (`songbird-processor`, `songbird-lyrics`), which are bundled next to it (`src-tauri/tauri.release.conf.json`). The room server finds them there first (`box/prep-setup.ts`).
On first run the app fetches yt-dlp, Deno, audio.cpp and the models into its data folder's `tools/` and `models/` (`box/tools.ts`, `processor/src/tools.rs`), each checked against a SHA-256 pinned in `processor/engine.toml` (yt-dlp against its release's `SHA2-256SUMS`). Song prep waits until they are there. On Linux the programs take about 350 MB unpacked (measured on 2026-12-04), plus the models.

2. **The song downloader, yt-dlp**, separately and more often, because YouTube changes break older versions. yt-dlp's README calls its nightly channel "the recommended channel for regular users" and says the latest stable is "often 'stale' and prone to external breakage" (https://github.com/yt-dlp/yt-dlp). Its YouTube challenge solver is bundled inside the standalone program (https://github.com/yt-dlp/yt-dlp/wiki/EJS), so updating yt-dlp updates the solver too.
   It updates when the host presses "Update downloader", and by itself after a song fails to download in a way a newer yt-dlp fixes, at most once every 30 minutes, unless the host turns that off (`src/lib/core/updates/downloader.ts`, setting in `tool-settings.json`). The failed songs are then tried again.
3. **Deno, audio.cpp and the models** are pinned (`processor/engine.toml`) and only change with app updates: a new pin is fetched on the next start.

How the app updates (`src-tauri/src/updates.rs`, Tauri's updater plugin):

- `update_check` reads `latest.json` from the newest published GitHub Release. GitHub's `/releases/latest/` skips drafts and pre-releases (`scripts/release.ts`).
- `update_install` is the Update button. It downloads, checks the signature, stops the room server cleanly, installs, and restarts. The admin screen only offers it between songs.
- `update_prepare` is "Install updates by itself". It downloads in the background and installs when Songbird closes, without reopening it.

The admin Updates card follows the approved mockup (`songbird/screens/updates/admin-updates.png` in the project files).

## One-time setup (Trevor)

Tauri's updater only installs signed updates, and signing "cannot be disabled" (https://v2.tauri.app/plugin/updater/). The private key must never be in the repository.

1. On your own computer, with Node installed, run:
   `npx @tauri-apps/cli signer generate -w ~/.tauri/songbird.key`
   Choose a password. This makes `songbird.key` (private) and `songbird.key.pub` (public). Keep a backup of both and the password: if they are lost, installed copies can no longer update.
2. On GitHub, open the repository's Settings › Secrets and variables › Actions:
   - **Secrets** tab: add `TAURI_SIGNING_PRIVATE_KEY` with the contents of `songbird.key`, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` with the password.
   - **Variables** tab: add `TAURI_UPDATER_PUBKEY` with the contents of `songbird.key.pub`. The public key is not secret and is built into the app.

A tagged release stops with "Releases need the updater key" until all three are set.

## Making a release

1. `bun run release:version 0.2.0` sets the version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `Cargo.lock` and `src/lib/core/updates/version.ts`. Merge that through a pull request. (Asking Claude in the project to "set the version to 0.2.0" does the same.)
2. When you are ready, release it from GitHub (Trevor, 2026-12-04):
   - Open the repository's **Actions** tab, pick **Release** on the left, and press **Run workflow**.
   - Leave **Use workflow from** on `main` and the version box empty (it uses the version on main), then press the green **Run workflow**.
   - Or from a terminal: tag main and push the tag, `git tag v0.2.0 && git push origin v0.2.0`. Both do the same.
3. `.github/workflows/release.yml` checks the version and the signing key, tags main (from the button), makes a draft release with notes generated from the merged pull requests, builds the four apps on GitHub's runners (`tauri-apps/tauri-action`, https://v2.tauri.app/distribute/pipelines/github/), uploads them with their signatures and `latest.json`, and publishes the release only once every build has passed. It takes about 15 to 30 minutes (the test builds for PR #36 took 16 minutes on 2026-12-04; signing and uploading add a little).

If a version was already released, the button stops and says so: set a new version first. If a build fails part way, **Re-run failed jobs** on that run finishes the same release; nothing is published until every build has passed.

Pull requests that change packaging run the same builds unsigned, publish nothing, and keep the files as workflow artifacts.
