# Full song on a song page

Every song page can play the whole original recording, with no song prep, in YouTube's own player (Trevor, 2026-12-05: "can we actually just listen to the song without processing?"; "guests and hosts"). The approved mockup is https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-full-song.

## What people see

- A **Full song** button sits last in the song page's row of buttons, so its arrival moves nothing else. On narrow screens it is an icon the size of the heart. It shows only once the room has found a video (`FullSongButton.svelte`).
- Pressing it turns the song art into YouTube's player, in the same place (`FullSongPlayer.svelte`): 480 px wide on wide screens, the full width on narrow ones, always 16:9 and never under 200 px. Pressing it again brings the art back.
- Only one thing plays at a time: opening the player stops a preview, and starting a preview closes the player (`src/lib/client/full-song.svelte.ts`).
- While a preview or the Full song plays on a screen that also plays the room's song, the room's song drops to a fifth of its level on that screen and comes back when it stops (Trevor's pick, 2026-12-18; `listenDuck` in `src/lib/core/songs/preview.ts`). A Full song counts as stopped once YouTube's player says it is paused or ended.
- It plays on this device only. YouTube streams the video straight to the device; nothing passes through the room, the relay or the rented GPU, so it costs nothing.

## Finding the video, with no API key

Trevor, 2026-12-05: "I would prefer A if no ads and no api". `POST /api/full-song` with `{song}` answers `{video}` (`relay/src/full-song.ts`, rules in `src/lib/core/songs/full-song.ts`). The room asks, in order, and stops at the first video YouTube lets other sites play:

1. **Song prep's match.** A song already prepared in this room uses the upload prep picked.
2. **MusicBrainz.** Its YouTube links for the recordings with the song's ISRC (`/ws/2/isrc/<ISRC>?inc=url-rels`, open data, no key). On 2026-12-05, 2 of 6 popular songs we tried had one (our own check).
3. **A YouTube search**: the relay's own (`YouTubeSearch`, `relay/src/youtube-search.ts`), then the rented machine's while one is already running for songs; it never rents one. Results are ranked by song prep's own rules in video mode, so the music video comes before the still-picture Topic upload.

Each video is checked with YouTube's oEmbed (`https://www.youtube.com/oembed?url=…`, no key): 200 means it can play on another site, 401 that it is private or its owner turned embedding off ([oEmbed spec](https://oembed.com), section 2.3.4; [restrict embedding](https://support.google.com/youtube/answer/6301625)), 404 that it does not exist. The room keeps each answer in its own storage: a video for the room's life, no video for 10 minutes (a machine may start meanwhile; our own choice). A room makes at most 10 new lookups a minute (`FULL_SONG_LOOKUPS_PER_MINUTE`, our own number); past that it answers 429, keeps nothing, and the song page asks again on its next visit. Kept answers are not counted.

Ruled out on 2026-12-05: song.link's keyless API now answers 401 `PUBLIC_API_ACCESS_DEPRECATED` (our own check); Wikidata lists only about 4,400 songs with a YouTube video ID (our own query); the YouTube Data API needs a key.

Changed on 2026-12-10: reading YouTube's search from the relay was ruled out here on 2026-12-05 as against YouTube's terms, which forbid access "using any automated means (such as robots, botnets or scrapers)" without permission (https://www.youtube.com/static?template=terms). Trevor asked for it on 2026-12-10 ("interested in youtube's own search, how does yt-dlp do it?"). Shown this note, he confirmed the choice the same day (decision card, "Keep YouTube's own search"). It is the same kind of access the rented machine's yt-dlp makes (Trevor's call, 2026-12-03); what is new is that the requests come from the relay.

## YouTube's rules

From the [Required Minimum Functionality](https://developers.google.com/youtube/terms/required-minimum-functionality) and the [developer policies guide](https://developers.google.com/youtube/terms/developer-policies-guide):

- The player is at least 200 by 200 px, and nothing is drawn over it or its controls.
- It does not play on in the background: the page pauses it when Songbird is hidden (the IFrame API's `pauseVideo` message).
- Ads are YouTube's to show; an embed cannot turn them off. A viewer signed in to YouTube Premium in the same browser should see none ([Premium benefits](https://support.google.com/youtube/answer/6308116); our inference, since the page does not mention embeds).
- The player sends the page's address as its referrer (`strict-origin-when-cross-origin`); YouTube's player shows "Error 153" without one (our own check, 2026-12-05).

## Known limits

- A video that oEmbed allows can still say "Video unavailable" where its owner blocks a country or network. From a cloud test machine on 2026-12-05, two label uploads did, while other videos played (our own check). The player then shows YouTube's own message with its "Watch on YouTube" link.
