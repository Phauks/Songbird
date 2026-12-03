# Errors, help and crash recovery

Trevor, 2026-12-03: "We should have unified error reporting and help for the crash recovery and pre-fetch."

## One error model

Every failure anywhere in Songbird becomes a `Problem` (`src/lib/core/problems.ts`): a code, a time, and optionally the song it is about, a subject to fill into the words, the raw tool output (`detail`) and an attempt count.

The code decides everything people see, through `describe(code)`:

| Field | Meaning |
| --- | --- |
| `title` | One line, what happened, in plain words. |
| `fix` | What to do about it. |
| `severity` | `error` (will not happen until someone acts), `warning` (works, but worse), `info` (Songbird fixed it by itself). |
| `retry` | `auto` (Songbird tries again at 5 s, 15 s, 45 s, then every 2 min, six tries), `button` (host presses Try again) or `none`. |
| `audiences` | Which screens show it: admin always; the stage and phones only when it concerns them. |
| `help` | The help page that explains it (`src/lib/core/help.ts`). |
| `publicTitle` | Gentler words for the TV and phones. |

So the admin screen, the TV and phones word a problem the same way, and the wording lives in one tested file. The style follows Nielsen Norman Group's error-message guidelines: plain words, precise, constructive, no blame (https://www.nngroup.com/articles/error-message-guidelines/).

Tool output never leaves the host: `forAudience` strips `detail` before anything goes to the stage or phones.

`classifyToolFailure(tool, exitCode, output)` turns yt-dlp, processor, lyrics and cloudflared failures into codes, using the tools' own messages (tests in `problems.test.ts`). The YouTube bot check ("Sign in to confirm you're not a bot") is `youtube-blocked`; HTTP 403, "Requested format is not available" and a missing JavaScript runtime mean yt-dlp needs updating (https://github.com/yt-dlp/yt-dlp/wiki/FAQ, https://github.com/yt-dlp/yt-dlp/releases).

Song prep (the "Play queued songs end to end" work, `box/prep.ts`) reports its failures as Problems with the song's id, so the admin queue badge, the help link and the log all agree. Lyrics and melody failures are warnings: the song still plays.

## The local log and diagnostics

- `box/log.ts` writes JSON lines to `<data>/logs/songbird.log`, rotating at 2 MB and keeping three files. Every Problem goes through `log.problem`.
- Secrets are removed before a line is written: the host key, `key=` in addresses, the `x-songbird-key` header, cookies and tokens (`redact` in `src/lib/core/diagnostics.ts`).
- `GET /api/diagnostics` (host key needed; add `?names=1` to include singers' names) returns one JSON file: app and protocol versions, system, tool versions, a room summary without names, current problems and the last 500 log lines. It is made only when the host asks and stays on the computer until they share it.
- No telemetry: nothing is sent anywhere.

## Crash recovery

- **The room** is saved after every change, atomically (`box/room-file.ts`): write `room.json.tmp`, flush, keep the old file as `room.prev.json`, rename into place. A crash mid-save leaves the old or new room readable (POSIX rename replaces the target in one step: https://pubs.opengroup.org/onlinepubs/9699919799/functions/rename.html). An unreadable `room.json` is kept as `room.damaged-<time>.json` and the backup is used.
- **Unclean exits** are detected with `running.json`, written at start and removed on a clean stop. After an unclean exit, the queue, singers, mics and settings come back as they were, and the song on stage comes back paused at its start (`resumeAfterCrash`), so nobody is dropped mid-verse.
- **The desktop app** (`src-tauri/src/lib.rs`) watches the room server, because Tauri starts sidecars but does not restart them. If it stops on its own, the app starts it again after 1 s, 2 s, 4 s and so on up to 30 s, and points the windows at it when it prints `SONGBIRD_READY`. The host key is made once per app run, so it survives a restart. On a normal quit the app writes `quit` to the server's input, so the server marks a clean exit.
- **Song prep** rebuilds its work from the saved room on start, so prefetch carries on after a restart.

## Help

`src/lib/core/help.ts` holds short pages for the common problems: a song will not download (YouTube or yt-dlp), songs take long to get ready, a mic is not heard, guests cannot join, Songbird restarted, out of space. Steps that Songbird can do itself carry an action (update the downloader, retry failed songs, export diagnostics, test mics, restart the tunnel, clear old songs), which the admin screen shows as buttons.

## Still to build

- Admin Problems panel and Help page, the stage and phone messages (mockups first).
- Sending problems to screens: admin gets everything, the stage and phones only their own, without `detail`.
- Updating yt-dlp from Help (the standalone release updates itself with `yt-dlp -U`, https://github.com/yt-dlp/yt-dlp#update).
- Restarting cloudflared when it stops while "Let guests join from anywhere" is on, and telling the host the address changed.
