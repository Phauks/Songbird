# Songbird on guests' phones as an app

Trevor, 2026-12-03: "allow non-host to be PWA". Only the host's laptop runs the desktop app; guests' phones can keep Songbird on their home screen as a web app (a PWA) instead. He picked option A from the [proposal](https://claude.ai/artifact/UjUhCURQH7oqgBwmgL6B5y): install from a fixed address on his own domain. That is now the Songbird relay's address (songbird.trevorgoldsmith.dev, [design](https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz)), or a named tunnel's. Until one of them is on, nothing on this page shows to guests.

## Why it needs a fixed https address

- Installing and service workers need a secure context: https, or the computer's own localhost ([web.dev install criteria](https://web.dev/articles/install-criteria), [MDN secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts)). The Wi-Fi address (`http://192.168.x.x:8080`) is plain http.
- A home screen icon belongs to one address, and so does what the phone remembers, such as the guest's name ([MDN same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)). A Quick Tunnel gets a new address every start ([Cloudflare](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)), so its icon would be dead the next night.
- The relay (`RelayAccess` in `box/relay-access.ts`) and the named tunnel (`NamedTunnel` in `box/remote-access.ts`) each have one https address, so an icon added once works every night. On the relay the icon opens `/` (the manifest's `start_url`): with tonight's room cookie that is the room, otherwise the page that asks for the room code, since each night has a new code. A home screen app on an iPhone has its own cookies, so it asks for the code the first time.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| The rule | `src/lib/core/joining/install.ts` | `onFixedAddress` says whether a request came in on the named tunnel's hostname (by Host or X-Forwarded-Host, or through the tunnel while the named one is open, since cloudflared can rewrite Host) or on the relay's (by the X-Forwarded-Host the relay sets; `installable` in `box/join-access.ts`). `installOffer` decides what the phone shows. |
| Open at start | `tunnelWantedAtStart` in `src/lib/core/errors/recovery.ts` | With a named tunnel set up, the room server opens it when it starts, so icons find the room. The host can still turn it off for the night. |
| Room server | `box/server.ts` | `/api/version` answers `install: true` only on the fixed address. `/manifest.webmanifest` and `/service-worker.js` are 404 everywhere else, so browsers never offer an icon for an address that will not work tomorrow. `room.join.fixed` tells the admin screen. |
| Manifest and icons | `webManifest()` and `PHONE_ICONS` in `src/lib/brand/mark.ts`, written by `bun run icons` | Name, colours, `display: standalone`, start at the phone page; 192 and 512 px icons, a maskable 512 px one and a 180 px iPhone icon ([maskable icons](https://web.dev/articles/maskable-icon)). |
| Service worker | `src/service-worker/index.ts` | Registered by the phone page only on the fixed address (`src/lib/client/install.svelte.ts`). Pages come from the network first, so app updates reach phones as before; the saved page is used when the network fails or the answer is not OK. Built files come from the cache. Nothing under `/api` is ever stored. |
| Phone screens | `src/lib/ui/InstallCard.svelte`, `src/lib/ui/RoomClosed.svelte` | Approved mockups 1 to 3 (2026-12-03): the "Keep Songbird on your home screen" card, the iPhone steps, and "Songbird isn't on right now" when the room cannot be reached. |
| Admin | `src/lib/ui/InstallNote.svelte`, help page `fixed-address` (`src/lib/core/errors/help.ts`, words in `messages/en.json`) | Approved mockup 4: under the join address, "Phones can install Songbird" or "Address changes each night" with a link to the setup steps. |

## Browsers

- Chrome and other Chromium browsers fire `beforeinstallprompt`; the card holds it and opens Chrome's install box when the guest presses "Add to home screen". Safari and Firefox do not have it ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent), [caniuse](https://caniuse.com/mdn-api_window_beforeinstallprompt_event)), so iPhones get Share steps and other browsers get no card.
- iOS 26 Safari keeps Share in the ⋯ menu in its default compact layout ([MacRumors](https://www.macrumors.com/guide/ios-26-safari-features/)), and opens every site added to the home screen as a web app unless the guest turns that off ([WebKit](https://webkit.org/?p=16993)).
- A home screen app on an iPhone keeps its own storage, apart from Safari ([WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)), so the guest types their name once more; the steps sheet says so.

## Offline

A phone is a remote for a room on the host's laptop, so there is nothing to do offline (our own analysis). When the icon is opened while the room is off, the saved page shows "Songbird isn't on right now" after 4 seconds without a connection and keeps trying, at most 10 seconds apart.

## Testing without a domain

Chrome treats `*.localhost` as secure and sends it to this computer, so `SONGBIRD_TUNNEL_HOSTNAME=sing.localhost SONGBIRD_TUNNEL_TOKEN=<any 32+ letters> bun run box` and then `http://sing.localhost:8080` behaves like the fixed address (the tunnel itself fails to open, which does not matter for the phone page).

## Not done yet

- The host sets the domain and token by writing `remote-access.json` in the data folder. A settings screen for it needs a mockup first.
- Option C from the proposal (https on the home Wi-Fi with a Let's Encrypt certificate) is a possible later addition.
