# Songbird on guests' phones as an app

Trevor, 2026-12-03: "allow non-host to be PWA", and 2026-12-04: "make guest page a PWA". Only the host's laptop runs the desktop app; guests' phones can keep Songbird on their home screen as a web app (a PWA) instead. He picked option A from the [proposal](https://claude.ai/artifact/UjUhCURQH7oqgBwmgL6B5y): install from a fixed address on his own domain. That is the Songbird relay's address (songbird.trevorgoldsmith.dev, [design](https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz)), or a named tunnel's. With "Let guests join from anywhere" on through the relay, guests can install; on the Wi-Fi address alone they cannot (see "Wi-Fi only rooms" below).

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
| On the relay | `relay/src/home-screen.ts`, `relay/src/page.ts` | The relay answers `/manifest.webmanifest` and `/icons/*.png` itself, for every phone, room or not. Browsers fetch a manifest without cookies unless the page asks for them ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/manifest)), and the relay finds a phone's room by cookie, so a manifest passed on to the laptop never arrived and Chrome had nothing to install (checked 2026-12-04: Chrome's `Page.getAppManifest` read no manifest through the relay before this, and "Songbird" after). The room-code page links them too, and carries an `x-relay-page` header (`RELAY_PAGE_HEADER`) that a laptop cannot send. |
| Service worker | `src/service-worker/index.ts`, rule `pageAnswer` in `src/lib/core/joining/install.ts` | Registered by the phone page only on the fixed address (`src/lib/client/install.svelte.ts`). Pages come from the network first, so app updates reach phones as before; the saved page is used when the network fails or the answer is not OK. A page the relay made (`x-relay-page`) is shown as it is and never saved, so after the night's room closes the icon still reaches the box for tonight's code. Built files come from the cache. Nothing under `/api` is ever stored. |
| Phone screens | `src/lib/ui/InstallCard.svelte`, `src/lib/ui/RoomClosed.svelte` | Approved mockups 1 to 3 (2026-12-03): the "Keep Songbird on your home screen" card, the iPhone steps, and "Songbird isn't on right now" when the room cannot be reached. |
| Admin | `src/lib/ui/InstallNote.svelte`, help page `fixed-address` (`src/lib/core/errors/help.ts`, words in `messages/en.json`) | Approved mockup 4: under the join address, "Phones can install Songbird" or "Address changes each night" with a link to the setup steps. |

## Browsers

- Chrome and other Chromium browsers fire `beforeinstallprompt`; the card holds it and opens Chrome's install box when the guest presses "Add to home screen". Safari and Firefox do not have it ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent), [caniuse](https://caniuse.com/mdn-api_window_beforeinstallprompt_event)), so iPhones get Share steps and other browsers get no card.
- iOS 26 Safari keeps Share in the ⋯ menu in its default compact layout ([MacRumors](https://www.macrumors.com/guide/ios-26-safari-features/)), and opens every site added to the home screen as a web app unless the guest turns that off ([WebKit](https://webkit.org/?p=16993)).
- A home screen app on an iPhone keeps its own storage, apart from Safari ([WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)), so the guest types their name once more; the steps sheet says so.

## Offline

A phone is a remote for a room on the host's laptop, so there is nothing to do offline (our own analysis). Opening the icon:

| Situation | What the guest sees |
| --- | --- |
| Tonight's room is on | The room, as in the browser. |
| On the relay, the laptop is off (the room's code is still tonight's) | The relay's "This room is not on right now" page, which looks again every 10 seconds while the code box is empty and joins by itself once the laptop is back. |
| On the relay, last night's room has closed, or the phone has no room yet | The relay's room-code page: type tonight's code from the TV, or scan its QR code. |
| On a named tunnel, the laptop is off, or the phone has no connection | The saved page: "Songbird isn't on right now" after 4 seconds without a connection, trying again at most 10 seconds apart. |

Checked 2026-12-04 in Chromium with a Pixel 7 profile against a local relay (`wrangler dev`) and room server: installable with no errors, service worker on, the three relay rows above as described.

## Wi-Fi only rooms

A room that only uses the Wi-Fi address (`http://192.168.x.x:8080`, relay off or no internet) cannot offer an install, and nothing in Songbird can change that:

- It is plain http, and installing and service workers need a secure context ([web.dev](https://web.dev/articles/install-criteria), [MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts)). Browsers treat only localhost as secure without https, not a Wi-Fi address.
- The address is the laptop's Wi-Fi address, which the router can change from night to night, and the port can move off 8080 when it is taken (our own analysis), so even a plain bookmark can break.
- A guest can still use the browser's own menu. Only an installable site becomes an app on Android ([web.dev, WebAPKs](https://web.dev/articles/webapks)); for other sites Chrome's "Add to Home screen" makes a shortcut that opens in a Chrome tab (reported by site owners, for example [Discourse](https://meta.discourse.org/t/criteria-to-ensure-discourse-instance-will-work-as-a-chrome-webapp-on-mobile/50112)). Safari's "Add to Home Screen" makes an icon too. Songbird shows no card for these, since they may not work the next night.
- An icon installed from the relay on another night opens the relay's room-code page; on a Wi-Fi only night guests scan the QR code on the TV instead.

The one way to install on the Wi-Fi address would be https there: a certificate for a name on Trevor's domain that points at the laptop's Wi-Fi address (option C in the proposal). That needs the internet and a DNS account when the certificate is made or renewed, so it does not make a Wi-Fi only room installable either (our own analysis). Not built.

## Testing without a domain

Chrome treats `*.localhost` as secure and sends it to this computer, so `SONGBIRD_TUNNEL_HOSTNAME=sing.localhost SONGBIRD_TUNNEL_TOKEN=<any 32+ letters> bun run box` and then `http://sing.localhost:8080` behaves like the fixed address (the tunnel itself fails to open, which does not matter for the phone page).

For the relay: in `relay/`, `bunx wrangler dev --port 8787 --local-upstream 127.0.0.1:8787` (without `--local-upstream` the Worker sees the deployed hostname, so the room server would not count the address as its relay), then `SONGBIRD_RELAY=http://127.0.0.1:8787 bun run box`, turn on "Let guests join from anywhere" and open the code it shows. Chrome treats 127.0.0.1 as secure.

## Not done yet

- The host sets the domain and token by writing `remote-access.json` in the data folder. A settings screen for it needs a mockup first.
- Option C from the proposal (https on the home Wi-Fi with a Let's Encrypt certificate) is a possible later addition.
- The relay keeps an old code "not on" for 12 hours after the laptop was last seen, also after "Make a new code", so an icon with that code waits on "not on right now" until the guest types the new code.
