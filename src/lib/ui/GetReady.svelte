<script lang="ts">
	// The countdown before a song, with who sings on which mic (approved StageReady board, 2026-12-03).
	import { sameSinger, singersOf, type Mic, type QueueEntry } from '#lib/core/room/queue.ts';
	import { micName, micStatus, SLOT_COLORS } from '#lib/ui/mics.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { entry, mics, seconds }: { entry: QueueEntry; mics: Mic[]; seconds: number } = $props();

	const rows = $derived(
		singersOf(entry).map((name, i) => {
			const mic = mics.find((x) => x.singer !== null && sameSinger(x.singer, name));
			return { name, color: SLOT_COLORS[i % SLOT_COLORS.length], mic: mic ? (mic.kind === 'phone' ? m.mic_own_phone() : micName(mic)) : m.mic_none(), status: micStatus(mic) };
		})
	);
</script>

<section class="ready" aria-label={m.getready_title()}>
	<span class="label">{m.getready_countdown({ seconds: Math.max(1, Math.ceil(seconds)) })}</span>
	<h1 dir="auto">{entry.song.title}</h1>
	<span class="artist" dir="auto">{entry.song.artist}</span>
	{#if !rows.length}<strong class="open">{m.stage_anyone_can_sing()}</strong>{/if}
	<div class="singers">
		{#each rows as row (row.name)}
			<div class="singer">
				<span class="dot" style:background={row.color}></span>
				<strong dir="auto">{row.name}</strong>
				<span class="mic">{row.mic}</span>
				<span class="status" style:color={row.status.color}>{row.status.text}</span>
			</div>
		{/each}
	</div>
	<p>{rows.length ? m.getready_wrong_singer() : m.getready_take_on_phone()}</p>
</section>

<style>
	/* A song with no singer yet (approved mockup 2026-12-04). */
	.open {
		color: var(--gold);
		font-size: 40px;
	}
	.ready {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 12px;
	}
	.label {
		text-transform: uppercase;
		font-size: 20px;
		letter-spacing: 0.16em;
		color: var(--pink);
		font-weight: 700;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 72px;
		line-height: 1.05;
	}
	.artist {
		font-size: 26px;
		color: var(--muted);
	}
	.singers {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		margin-top: 20px;
	}
	.singer {
		display: grid;
		grid-template-columns: 18px auto;
		column-gap: 12px;
		row-gap: 4px;
		align-items: center;
		min-width: 300px;
		padding: 18px 22px;
		border-radius: 20px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	.dot {
		width: 16px;
		height: 16px;
		border-radius: 50%;
	}
	.singer strong {
		font-family: var(--font-display);
		font-size: 30px;
	}
	.mic,
	.status {
		grid-column: 2;
		font-size: 18px;
	}
	.mic {
		color: var(--muted);
	}
	p {
		margin: 16px 0 0;
		font-size: 20px;
		color: var(--faint);
	}
</style>
