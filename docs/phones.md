# Songbird on guests' phones as an app

Trevor, 2026-12-03: "allow non-host to be PWA", and 2026-12-04: "make guest page a PWA". Guests can keep Songbird on their home screen as a web app (a PWA); since Songbird moved to the browser, the host and the Soundstage are the same installed app. He picked option A from the [proposal](https://claude.ai/artifact/UjUhCURQH7oqgBwmgL6B5y): install from a fixed address on his own domain. Every guest now joins through the Songbird relay (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go through the durable object"), so that address is the relay's: songbird.trevorgoldsmith.dev ([design](https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz)).

## Why the relay's address

- Installing and service workers need a secure context: https, or the computer's own localhost ([web.dev install criteria](https://web.dev/articles/install-criteria), [MDN secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts)). The relay is https.
- A home screen icon belongs to one address, and so does what the phone remembers, such as the guest's name ([MDN same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)). The relay's address is the same every night and for every room, so an icon added once keeps working.
- The icon opens `/?app` (the manifest's `start_url`): the browser that started the current room goes to the host page, a guest with the room cookie to the room, and anyone else to the page that asks for the room code, since each room has a new code. Phones join a room at `/join/<CODE>` (Trevor, 2026-12-04). A home screen app on an iPhone has its own cookies, so it asks for the code the first time.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| The rule | `src/lib/core/joining/install.ts` | `installOffer` decides what a device shows; `pageAnswer` what the service worker does with a page. |
| Version | `relay/src/index.ts` | `/api/version` answers `install: true`, since every page comes from the relay's https address. |
| Manifest and icons | `webManifest()` and `PHONE_ICONS` in `src/lib/brand/mark.ts`, written by `bun run icons` | Name, colours, `display: standalone`, start at the phone page; 192 and 512 px icons, a maskable 512 px one and a 180 px iPhone icon ([maskable icons](https://web.dev/articles/maskable-icon)). |
| On the relay | `relay/src/home-screen.ts`, `relay/src/page.ts` | The relay answers `/manifest.webmanifest` and `/icons/*.png` itself, for every phone, room or not. Browsers fetch a manifest without cookies unless the page asks for them ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/manifest)), and the relay finds a phone's room by cookie, so a manifest passed on to the laptop never arrived and Chrome had nothing to install (checked 2026-12-04: Chrome's `Page.getAppManifest` read no manifest through the relay before PR #95, and "Songbird" after). The room-code page links them too, and carries an `x-relay-page` header (`RELAY_PAGE_HEADER`) that a laptop cannot send. |
| Service worker | `src/service-worker/index.ts`, rule `pageAnswer` in `src/lib/core/joining/install.ts` | Registered by the page when `/api/version` says it may install (`src/lib/client/install.svelte.ts`). Pages come from the network first, so app updates reach phones as before; the saved page is used when the network fails or the answer is not OK. A page the relay made (`x-relay-page`) is shown as it is and never saved, so after the night's room closes the icon still reaches the box for tonight's code. Built files come from the cache. Nothing under `/api` is ever stored. |
| Phone screens | `src/lib/ui/InstallCard.svelte`, `src/lib/ui/RoomClosed.svelte` | Approved mockups 1 to 3 (2026-12-03): the "Keep Songbird on your home screen" card, the iPhone steps, and "Songbird isn't on right now" when the room cannot be reached. |
| Guest page on every width | `src/routes/+page.svelte`, `src/lib/ui/GuestMenu.svelte`, `src/lib/ui/GuestRoom.svelte` | Guest page mockup, Trevor 2026-12-05 ("guest page should look better reflective of device it is on", https://claude.ai/artifact/KjP2LEM2YGUWZ7FzkzVCNK). Under 600px: one column, cheers at the foot. From 600px: the Room column beside the songs (Now singing with cheers, Your songs, the mic and photo cards, Up next). From 900px, where the host screen's side menu shows: the same side menu parts (`kit/SideRail.svelte`, `kit/RailPlace.svelte`) in place of the logo bar and tabs. The join card sits in the middle of the screen. |
| Host screen | `src/lib/ui/RoomMenu.svelte`, `src/lib/ui/RoomPanel.svelte` | The room menu in the top bar holds the join link, QR code and guests (approved room menu mockup, Trevor 2026-12-04). The earlier "Phones can install Songbird" note under the join address went with the old join card, since every room is on the https relay. |

## Browsers

- Chrome and other Chromium browsers fire `beforeinstallprompt`; the card holds it and opens Chrome's install box when the guest presses "Add to home screen". Safari and Firefox do not have it ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent), [caniuse](https://caniuse.com/mdn-api_window_beforeinstallprompt_event)), so iPhones get Share steps and other browsers get no card.
- iOS 26 Safari keeps Share in the ⋯ menu in its default compact layout ([MacRumors](https://www.macrumors.com/guide/ios-26-safari-features/)), and opens every site added to the home screen as a web app unless the guest turns that off ([WebKit](https://webkit.org/?p=16993)).
- A home screen app on an iPhone keeps its own storage, apart from Safari ([WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)), so the guest types their name once more; the steps sheet says so.

## Offline

A device is a remote for a room on the relay, so there is nothing to do offline (our own analysis). Opening the icon:

| Situation | What the guest sees |
| --- | --- |
| The room is open | The room, as in the browser. |
| The room has closed, or the device has no room yet | The relay's room-code page: type the room code from the Soundstage, or scan its QR code. |
| The phone has no connection, or Cloudflare answers with an error page | The saved page: "Songbird isn't on right now" after 4 seconds without a connection, trying again at most 10 seconds apart. |

Checked 2026-12-04 in Chromium with a Pixel 7 profile against a local relay (`wrangler dev`) and the desktop room server it then used: installable with no errors, service worker on.

## Testing

In `relay/`, `bun run build` at the top of the repository and then `bunx wrangler dev --port 8787`, then open `http://127.0.0.1:8787/`, start a room, and open `http://127.0.0.1:8787/join/<CODE>` in another browser. Chrome treats 127.0.0.1 as secure, so it installs.
