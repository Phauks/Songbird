# Errors, help and crash recovery

Trevor, 2026-12-03: "We should have unified error reporting and help for the crash recovery and pre-fetch."

## One error model

Every failure anywhere in Songbird becomes a `Problem` (`src/lib/core/errors/problems.ts`): a code, a time, and optionally the song it is about, a subject to fill into the words, the raw tool output (`detail`) and an attempt count.

The code decides everything people see, through `describe(code)`:

| Field | Meaning |
| --- | --- |
| `title` | One line, what happened, in plain words. |
| `fix` | What to do about it. |
| `severity` | `error` (will not happen until someone acts), `warning` (works, but worse), `info` (Songbird fixed it by itself). |
| `retry` | `auto` (Songbird tries again at 5 s, 15 s, 45 s, then every 2 min, six tries), `button` (host presses Try again) or `none`. |
| `audiences` | Which screens show it: admin always; the stage and phones only when it concerns them. |
| `help` | The help page that explains it (`src/lib/core/errors/help.ts`). |
| `publicTitle` | Gentler words for the TV and phones. |

So the admin screen, the TV and phones word a problem the same way, and the wording lives in one tested file. The style follows Nielsen Norman Group's error-message guidelines: plain words, precise, constructive, no blame (https://www.nngroup.com/articles/error-message-guidelines/).

Tool output never leaves the host: `forAudience` strips `detail` before anything goes to the stage or phones.

`classifyToolFailure(tool, exitCode, output)` turns yt-dlp, processor and lyrics failures into codes, using the tools' own messages (tests in `problems.test.ts`). The YouTube bot check ("Sign in to confirm you're not a bot") is `youtube-blocked`; HTTP 403, "Requested format is not available" and a missing JavaScript runtime mean yt-dlp needs updating (https://github.com/yt-dlp/yt-dlp/wiki/FAQ, https://github.com/yt-dlp/yt-dlp/releases).

Song prep (the "Play queued songs end to end" work, `box/prep.ts`) reports its failures as Problems with the song's id, so the admin queue badge, the help link and the log all agree. Lyrics and melody failures are warnings: the song still plays.

## The room's log and diagnostics

- Each room keeps its own log in its storage on the relay (`relay/src/room-log.ts`): JSON lines from song prep, the rented machines and every Problem, the last 500 only. It is deleted with the room, and Songbird sends no telemetry.
- Secrets are removed before a line is written: the host key, `key=` in addresses, the `x-songbird-key` header, cookies and tokens (`redact` in `src/lib/core/errors/diagnostics.ts`).
- `GET /api/diagnostics` (host key needed; add `?names=1` to include singers' names, `relay/src/help.ts`) returns one JSON file: app and protocol versions, the host's browser and system (read from the request's User-Agent header, `src/lib/core/errors/device-info.ts`), a room summary without names, current problems and the last 500 log lines. It is made only when the host asks and is saved on the host's device until they share it.
- No telemetry: nothing is sent anywhere. Keys, tokens and folder user names are taken out of the file as in a report (below).

## Reporting a problem or an idea

Trevor, 2026-12-04: "add ability to add crash reports/feature requests from within the app, even if that just points to opening a github issue." Approved mockup: https://claude.ai/artifact/Xsk71w5Hp6GHCEvdLbRDuq.

- Help has a "Report a problem or idea" card (Report a problem, Suggest an idea). Problems that come from something stopping (`CRASH_CODES` in `src/lib/core/errors/report.ts`: the room restarting, a helper program stopping, a restored or reset room) carry a Report this crash button, and so does the last step of "Songbird closed or restarted".
- The report panel (`ReportSheet.svelte`) shows what goes in (version and system, problems showing now, the last 40 log lines, each with a tick box) and the whole report before anything leaves. Open on GitHub opens `github.com/Phauks/Songbird/issues/new` in the browser with an issue form from `.github/ISSUE_TEMPLATE` (problem, crash or idea) and its fields filled in by field `id` (https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-githubs-form-schema#keys). Labels come from the forms, since the link's `labels` parameter needs permission to label and answers 404 without it (https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query). Copy text gives the same report for anyone without a GitHub account.
- Songbird sends nothing itself; GitHub makes the issue only when the host presses Create there.
- The relay builds the report (`POST /api/report`, host only, `relay/src/help.ts`) so every word, the host's own too, is scrubbed with the secrets only it holds: the host key, the rented GPU key kept for the host, the room code and join address. `scrub` also hides anything written as a key, token or password, `Bearer` values, JSON web tokens, GitHub tokens, runs of 32 or more hex digits (a Vast.ai key is 64), the user name in home folder paths, email addresses and singers' names. The diagnostics file goes through the same scrub, since it may be attached to a public issue.
- Links stay under 6,000 characters (`ISSUE_URL_LIMIT`): GitHub answers 414 for longer ones without publishing the limit, and our own test on 2026-12-04 got 414 between about 8,050 and 8,550 characters. When the log does not fit, the link carries the newest lines that do, and the panel asks the host to save the diagnostics file and drag it into the issue.
- In the desktop app the link opens through Tauri's opener plugin (`src/lib/client/links.ts`, `src-tauri/capabilities/links.json`: admin window, https only, https://v2.tauri.app/plugin/opener/). The plugin also opens the admin screen's other https links (Releases, a provider's key page) in the browser.

## Crash recovery

- **The room** is saved after every change, atomically (`box/room-file.ts`): write `room.json.tmp`, flush, keep the old file as `room.prev.json`, rename into place. A crash mid-save leaves the old or new room readable (POSIX rename replaces the target in one step: https://pubs.opengroup.org/onlinepubs/9699919799/functions/rename.html). An unreadable `room.json` is kept as `room.damaged-<time>.json` and the backup is used.
- **Unclean exits** are detected with `running.json`, written at start and removed on a clean stop. After an unclean exit, the queue, singers, mics and settings come back as they were, and the song on stage comes back paused at its start (`resumeAfterCrash`), so nobody is dropped mid-verse.
- **The desktop app** (`src-tauri/src/lib.rs`) watches the room server, because Tauri starts sidecars but does not restart them. If it stops on its own, the app starts it again after 1 s, 2 s, 4 s and so on up to 30 s, and points the windows at it when it prints `SONGBIRD_READY`. The host key is made once per app run, so it survives a restart. On a normal quit the app writes `quit` to the server's input, so the server marks a clean exit.
- **Song prep** rebuilds its work from the saved room on start, so prefetch carries on after a restart.

## Help

`src/lib/core/errors/help.ts` holds short pages for the common problems: a song will not download (YouTube or yt-dlp), songs take long to get ready, a mic is not heard, guests cannot join, Songbird restarted, out of space. Steps that Songbird can do itself carry an action (retry failed songs, export diagnostics, test mics, report a crash), which the admin screen shows as buttons (`HELP_ACTIONS`).

## On screen (approved mockups, 2026-12-03)

- The server sends each screen a `problems` message: admin gets every problem, the stage and phones only those meant for them, without `detail` (`forAudience`). Screens subscribe on connect and get updates when the list changes.
- Admin: an alerts button in the top bar (`AlertsMenu`, approved queue row mockup, Trevor 2026-12-04: errors go to the top bar, not inline) lists one alert per problem; a cause shared by every song (`shared` in `problems.ts`, such as no rented GPU machine) is one alert naming how many songs wait (`src/lib/core/errors/alerts.ts`). For `separator-missing` the alert words the rented GPU's own reason (`cause`, a `GpuProblem`) and offers Open Rented GPU. The "needs you" banner (`ProblemsBanner`) and Problems card (`ProblemsPanel`) still show too, until they move onto the alerts. Help opens a panel on the right (`HelpView`) with the topics, Report a problem and diagnostics export.
- TV (`StageNotice`): no error words. "Back in a moment" while the room is unreachable; after a crash the song waits at its start with "Starts when the host presses play".
- Phone: "Reconnecting to the room" after a drop, and the shared search-down wording with Try again.
- Host-only endpoints: `POST /api/problems` (`retry`, `dismiss`, `retry-failed`; in the relay, `retry` on a shared cause retries every song it holds back). `GET /api/diagnostics` and `/api/report` are in `relay/src/help.ts`.
- The room opens on the Songbird relay at start and reconnects by itself when the connection drops (`relayStep`, `afterRelayTry`): waits 5 s, 15 s, 45 s, then every 2 minutes; the host hears about it on the second failure in a row (`relay-failed`), and when the relay gives the room a new code (`relay-changed`).

## Song prep

- A song that cannot be made ready (`box/prep.ts`) reports a problem with its song id and title: the GPU worker's error picks the code (`jobProblem` in `src/lib/core/prep/gpu-jobs.ts`, through `classifyToolFailure`), and that error goes in `detail`. With no rented machine to be had, songs fail as `separator-missing` with the reason from the Rented GPU card. Its prep status carries the same code, so the queue row's "Not ready" badge and the problem agree.
- Try again on the song's problem, "Try N songs again" in Help, and Try again on its prep status all run song prep's `retry` and clear the song's problems (`retrySong` in `box/server.ts`). A song's problems also clear once its stems exist.
- A queue row shows no reason text: `PrepStatus` shows a "Not ready" badge that opens the song's alert, and one Try again. Its "..." menu (`QueueMenu`) holds Try again, Prepare on another machine, Change singers, the moves (`queue-moves.ts`), Add to liked songs and Remove from the queue.
- Missing extras on a ready song (no notes lane, no lyrics, still visuals) are `PrepWarning` codes in its status, not problems: the song still plays.
- While the song on stage has waited over a minute for its stems, the admin gets a `prep-slow` notice (`slowSongOnStage` in `src/lib/core/prep/prep.ts`); it clears once the song can play.

## Still to build

- Clearing old songs from Help (needs the song cache's size limit).
