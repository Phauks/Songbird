# Songbird on guests' phones as an app

Trevor, 2026-12-03: "allow non-host to be PWA", and 2026-12-04: "make guest page a PWA". Only the host's laptop runs the desktop app; guests' phones can keep Songbird on their home screen as a web app (a PWA) instead. He picked option A from the [proposal](https://claude.ai/artifact/UjUhCURQH7oqgBwmgL6B5y): install from a fixed address on his own domain. Every guest now joins through the Songbird relay (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go through the durable object"), so that address is the relay's: songbird.trevorgoldsmith.dev ([design](https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz)).

## Why the relay's address

- Installing and service workers need a secure context: https, or the computer's own localhost ([web.dev install criteria](https://web.dev/articles/install-criteria), [MDN secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts)). The relay is https.
- A home screen icon belongs to one address, and so does what the phone remembers, such as the guest's name ([MDN same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)). The relay's address is the same every night and for every room, so an icon added once keeps working.
- The icon opens `/` (the manifest's `start_url`): with tonight's room cookie that is the room, otherwise the page that asks for the room code, since each night has a new code. Phones join a room at `/join/<CODE>` (Trevor, 2026-12-04). A home screen app on an iPhone has its own cookies, so it asks for the code the first time.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| The rule | `src/lib/core/joining/install.ts` | `onRelay` says whether a request came through the relay, by the X-Forwarded-Host the relay sets on what it passes on (`installable` in `box/join-access.ts`). `relayInstallable` says whether the relay's address is https. `installOffer` decides what the phone shows. |
| Room server | `box/server.ts`, `box/static-files.ts` | `/api/version` answers `install: true` only through the relay. The room server never serves `/manifest.webmanifest`, and serves `/service-worker.js` only through the relay, so a browser on the host computer's own address is never offered an icon. `room.join.installable` tells the admin screen. |
| Manifest and icons | `webManifest()` and `PHONE_ICONS` in `src/lib/brand/mark.ts`, written by `bun run icons` | Name, colours, `display: standalone`, start at the phone page; 192 and 512 px icons, a maskable 512 px one and a 180 px iPhone icon ([maskable icons](https://web.dev/articles/maskable-icon)). |
| On the relay | `relay/src/home-screen.ts`, `relay/src/page.ts` | The relay answers `/manifest.webmanifest` and `/icons/*.png` itself, for every phone, room or not. Browsers fetch a manifest without cookies unless the page asks for them ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/manifest)), and the relay finds a phone's room by cookie, so a manifest passed on to the laptop never arrived and Chrome had nothing to install (checked 2026-12-04: Chrome's `Page.getAppManifest` read no manifest through the relay before PR #95, and "Songbird" after). The room-code page links them too, and carries an `x-relay-page` header (`RELAY_PAGE_HEADER`) that a laptop cannot send. |
| Service worker | `src/service-worker/index.ts`, rule `pageAnswer` in `src/lib/core/joining/install.ts` | Registered by the phone page only when the room server says it may install (`src/lib/client/install.svelte.ts`). Pages come from the network first, so app updates reach phones as before; the saved page is used when the network fails or the answer is not OK. A page the relay made (`x-relay-page`) is shown as it is and never saved, so after the night's room closes the icon still reaches the box for tonight's code. Built files come from the cache. Nothing under `/api` is ever stored. |
| Phone screens | `src/lib/ui/InstallCard.svelte`, `src/lib/ui/RoomClosed.svelte` | Approved mockups 1 to 3 (2026-12-03): the "Keep Songbird on your home screen" card, the iPhone steps, and "Songbird isn't on right now" when the room cannot be reached. |
| Host screen | `src/lib/ui/RoomMenu.svelte`, `src/lib/ui/RoomPanel.svelte` | The room menu in the top bar holds the join link, QR code and guests (approved room menu mockup, Trevor 2026-12-04). The earlier "Phones can install Songbird" note under the join address went with the old join card, since every room is on the https relay. |

## Browsers

- Chrome and other Chromium browsers fire `beforeinstallprompt`; the card holds it and opens Chrome's install box when the guest presses "Add to home screen". Safari and Firefox do not have it ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent), [caniuse](https://caniuse.com/mdn-api_window_beforeinstallprompt_event)), so iPhones get Share steps and other browsers get no card.
- iOS 26 Safari keeps Share in the ⋯ menu in its default compact layout ([MacRumors](https://www.macrumors.com/guide/ios-26-safari-features/)), and opens every site added to the home screen as a web app unless the guest turns that off ([WebKit](https://webkit.org/?p=16993)).
- A home screen app on an iPhone keeps its own storage, apart from Safari ([WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)), so the guest types their name once more; the steps sheet says so.

## Offline

A phone is a remote for a room on the host's laptop, so there is nothing to do offline (our own analysis). Opening the icon:

| Situation | What the guest sees |
| --- | --- |
| Tonight's room is on | The room, as in the browser. |
| The laptop is off (the room's code is still tonight's) | The relay's "This room is not on right now" page, which looks again every 10 seconds while the code box is empty and joins by itself once the laptop is back. |
| Last night's room has closed, or the phone has no room yet | The relay's room-code page: type tonight's code from the TV, or scan its QR code. |
| The phone has no connection, or Cloudflare answers with an error page | The saved page: "Songbird isn't on right now" after 4 seconds without a connection, trying again at most 10 seconds apart. |

Checked 2026-12-04 in Chromium with a Pixel 7 profile against a local relay (`wrangler dev`) and room server: installable with no errors, service worker on, the first three rows as described.

## Testing

In `relay/`, `bunx wrangler dev --port 8787 --local-upstream 127.0.0.1:8787` (without `--local-upstream` the Worker sees the deployed hostname, so the room server would not count the address as its relay), then `SONGBIRD_RELAY=http://127.0.0.1:8787 bun run box` and open `http://127.0.0.1:8787/join/<CODE>` with the code the admin screen shows. Chrome treats 127.0.0.1 as secure, so it installs; the admin's "Phones can install Songbird" note shows only for an https relay.

## Not done yet

- The relay keeps an old code "not on" for 12 hours after the laptop was last seen, also after "Make a new code", so an icon with that code waits on "not on right now" until the guest types the new code.
