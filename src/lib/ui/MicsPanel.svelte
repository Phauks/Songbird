<script lang="ts">
	// Admin's "Who sings into what" card (approved WhoSings board, 2026-12-03): everyone singing or
	// on a mic, their mic, its delay, and whether it is heard.
	import { sameSinger, singersOf, type RoomState } from '#lib/core/room/queue.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { livePitch, micStatus, micTitle, SLOT_COLORS } from '#lib/ui/mics.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	/** Everyone on a mic or singing now. */
	const micRows = $derived.by(() => {
		if (!live) return [];
		const singing = live.nowPlaying ? singersOf(live.nowPlaying) : [];
		const names = [...singing];
		for (const mic of live.mics) if (mic.singer && !names.some((name) => sameSinger(name, mic.singer!))) names.push(mic.singer);
		return names.map((name, index) => {
			const mic = live.mics.find((item) => item.singer !== null && sameSinger(item.singer, name));
			const pitch = mic ? livePitch(room?.live, live.nowPlaying?.id, mic.id) : undefined;
			return { name, mic, color: SLOT_COLORS[index % SLOT_COLORS.length], status: micStatus(mic, pitch) };
		});
	});
</script>

<section class="card mics" aria-labelledby="mics-title">
	<CardTitle id="mics-title">{m.admin_mics_title()}</CardTitle>
	<p class="note">{m.admin_mics_note()}</p>
	<ul class="microws">
		{#each micRows as row (row.name)}
			<li>
				<span class="dot" style:background={row.color} aria-hidden="true"></span>
				<strong dir="auto">{row.name}</strong>
				<span class="micdesc">{row.mic ? (row.mic.delay !== null ? m.admin_mic_with_delay({ mic: micTitle(row.mic), ms: Math.round(row.mic.delay * 1000) }) : micTitle(row.mic)) : m.mic_none()}</span>
				<span class="micstatus" style:color={row.status.color}>{row.status.text}</span>
			</li>
		{:else}
			<li class="empty">{m.admin_mics_none()}</li>
		{/each}
	</ul>
</section>

<style>
	.mics {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.microws {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.microws li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem;
		padding: 0.7rem 0.85rem;
		border-radius: 0.9rem;
		background: var(--surface-3);
	}
	.microws strong {
		flex: 1 1 5rem;
	}
	.micdesc {
		flex: 1 1 9rem;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.micstatus {
		font-weight: 700;
		font-size: 0.9rem;
	}
	.microws li.empty {
		background: none;
		color: var(--muted);
	}
	.dot {
		width: 0.75rem;
		height: 0.75rem;
		border-radius: 50%;
		flex: none;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
