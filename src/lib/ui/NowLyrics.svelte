<script lang="ts">
	// The lyrics of the song on stage, beside the player and the mixer in Mixer (approved Mixer
	// mockup, Trevor 2026-12-06: "I like the design"): the whole song scrolls and follows the line
	// being sung (HostLyrics.svelte), with who sings each line for duets and groups. Always
	// there, also during the countdown and with nothing on stage, so nothing moves when a song's
	// lyrics come (Trevor, 2027-01-02: "lyrics box should also appear in mixer, so we don't get
	// reflow when it appears").
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { lyricsFile } from '#lib/client/song-file.svelte.ts';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { partsFor } from '#lib/core/lyrics/parts.ts';
	import { singersOf } from '#lib/core/room/queue.ts';
	import { palette } from '#lib/core/stage/look.ts';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import { entryTags } from '#lib/ui/parts-format.ts';
	import HostLyrics from '#lib/ui/HostLyrics.svelte';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const entry = $derived(live?.nowPlaying ?? null);
	const time = $derived(room?.songTime ?? 0);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);

	const lyrics = lyricsFile();
	$effect(() => lyrics.follow(entry?.song, prep?.step, prep?.source?.ref));
	// Who sings each line, beside the lyrics (approved mockup "Singers on every line", 2026-12-05).
	const songParts = new SongPartsFetch();
	$effect(() => songParts.follow(entry?.song.id, live?.partsRev ?? 0, prep?.step));
	const lineTagsOf = $derived.by(() => {
		if (!entry || !songParts.lines.length || entry.battle?.format === 'side') return undefined;
		const names = singersOf(entry);
		const colors = (live?.display && palette(live.display).singers) || SLOT_COLORS;
		const guests = names.map((name, i) => ({ name, color: colors[i % colors.length] }));
		const song = partsFor(songParts.lines, songParts.saved, names.length);
		return (lines: readonly { index: number; words: number }[]) => entryTags(song, guests, entry.cast, colors, lines);
	});
</script>

<!-- A new card for each song, so it follows the song again after the host scrolled the last one. -->
{#key entry?.id}
	<HostLyrics lyrics={lyrics.value} {time} onseek={(to) => room?.send({ type: 'seek', to })} tagsOf={lineTagsOf} />
{/key}
