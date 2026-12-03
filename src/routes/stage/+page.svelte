<script lang="ts">
	// TV stage, built from the approved Stage mockup (2026-12-03). The design is a 1600 by 900
	// canvas, scaled to fit whatever screen the window is on.
	import { onDestroy, onMount } from 'svelte';
	import { formatDuration, formatWait, hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import { secondsUntil, singerNames } from '#lib/core/queue.ts';
	import Bird from '@lucide/svelte/icons/bird';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import FactStrip from '#lib/ui/FactStrip.svelte';
	import { libraryFacts, SongFacts, type LibraryFact } from '#lib/client/facts.svelte.ts';
	import { FACT_KIND_LABELS, factAt, stripShowing, visibleFacts } from '#lib/core/facts.ts';
	import { prepLine, songEndSeconds } from '#lib/core/prep.ts';
	import { positionOf, StemPlayer } from '#lib/client/stem-player.ts';
	import Volume2 from '@lucide/svelte/icons/volume-2';

	let room = $state<RoomConnection | null>(null);
	let missingKey = $state(false);
	let scale = $state(1);
	let ended = '';

	function fit() {
		scale = Math.min(innerWidth / 1600, innerHeight / 900);
	}

	onMount(() => {
		fit();
		const key = hostKey();
		if (!key) {
			missingKey = true;
			return;
		}
		room = new RoomConnection('stage', { hostKey: key });
		room.connect();
		const connection = room;
		player = new StemPlayer(() => connection.serverNow());
		soundBlocked = player.blocked;
		player.context.onstatechange = () => (soundBlocked = player?.blocked ?? false);
	});
	onDestroy(() => {
		room?.close();
		player?.close();
	});

	const live = $derived(room?.state ?? null);
	const entry = $derived(live?.nowPlaying ?? null);
	const upNext = $derived(live?.queue.slice(0, 3) ?? []);
	const more = $derived(Math.max(0, (live?.queue.length ?? 0) - 3));
	const joinUrl = $derived(live?.join.remote ?? live?.join.local ?? '');
	const elapsed = $derived(room?.elapsed ?? 0);
	// Song audio: the four stems of the song on stage, played in sync with the room's clock.
	let player = $state<StemPlayer | null>(null);
	let soundBlocked = $state(false);
	let audioError = $state<string | null>(null);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);
	const held = $derived(!!live?.playback?.held);
	const songEnd = $derived(entry ? songEndSeconds(entry, prep) : 0);
	const progress = $derived(entry ? Math.min(100, (elapsed / songEnd) * 100) : 0);
	$effect(() => {
		const audio = prep?.playable ? prep.audio : undefined;
		if (!player) return;
		audioError = null;
		if (!audio) return player.unload();
		player.load(audio).catch((error) => (audioError = `Couldn't play the song: ${error instanceof Error ? error.message : error}`));
	});
	$effect(() => {
		// Runs on every clock tick too, so drift from the room's clock gets corrected.
		void room?.now;
		player?.follow(positionOf(live?.playback ?? null));
	});
	$effect(() => {
		if (live) player?.setMix(live.mix);
	});

	// Song facts (approved mockup 2026-12-03): a strip while someone sings, a card while the next
	// singer gets ready, and a facts channel from the library when nobody is queued.
	const nowFacts = new SongFacts();
	const nextFacts = new SongFacts();
	let library = $state<LibraryFact[]>([]);
	let idleSince = $state(0);
	const factSettings = $derived(live?.facts ?? null);
	const hidden = $derived(live?.hiddenFacts ?? []);
	const nextEntry = $derived(!entry ? (live?.queue[0] ?? null) : null);
	$effect(() => void nowFacts.load(entry?.song.id ?? null));
	$effect(() => void nextFacts.load(nextEntry?.song.id ?? null));
	const nowList = $derived(visibleFacts(nowFacts.facts, hidden));
	const stripFact = $derived(
		factSettings && entry && stripShowing(factSettings, elapsed) ? factAt(nowList, elapsed, factSettings.interval) : null
	);
	const stripIndex = $derived(factSettings ? Math.floor(elapsed / factSettings.interval) : 0);
	const betweenFacts = $derived(factSettings?.betweenSongs ? visibleFacts(nextFacts.facts, hidden).slice(0, 3) : []);
	const idle = $derived(!!live && !entry && live.queue.length === 0 && !!factSettings?.idleChannel);
	$effect(() => {
		if (!idle) {
			library = [];
			return;
		}
		idleSince = Date.now();
		let stopped = false;
		const load = () => libraryFacts(30).then((items) => !stopped && (library = items));
		void load();
		// New songs get saved through the night, so the channel picks them up now and then.
		const timer = setInterval(load, 15 * 60_000);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	});
	const idleSeconds = $derived(((room?.now ?? idleSince) - idleSince) / 1000);
	const idleItem = $derived(idle && factSettings ? factAt(library, idleSeconds, factSettings.interval) : null);
	const idleIndex = $derived(factSettings ? Math.floor(idleSeconds / factSettings.interval) : 0);

	// When the song's time is up, the stage moves on by itself, once per song.
	$effect(() => {
		if (!entry || !live?.playback || live.playback.pausedAt !== null) return;
		if (elapsed >= songEnd && ended !== entry.id) {
			ended = entry.id;
			room?.send({ type: 'next' });
		}
	});
</script>

<svelte:head><title>Songbird stage</title></svelte:head>
<svelte:window onresize={fit} />

{#if missingKey}
	<main class="locked">
		<h1>Stage</h1>
		<p>Open the stage from the Songbird app on the host's computer.</p>
	</main>
{:else}
	<div class="viewport">
		<div class="canvas" style:transform="translate(-50%, -50%) scale({scale})">
			<header>
				<div class="brand">
					<!-- Lucide's bird until the logo thread delivers the Songbird logo. -->
					<Bird size={34} color="#ff6fae" aria-hidden="true" />
					<span>Songbird</span>
				</div>
				<div class="meta">
					<span>{room?.connected ? `${room.listeners} ${room.listeners === 1 ? 'phone' : 'phones'} connected` : 'Connecting…'}</span>
					{#if live}<span class="code">ROOM {live.code}</span>{/if}
				</div>
			</header>

			<div class="grid">
				<main>
					{#if entry}
						<section class="now">
							<SongArt song={entry.song} size={168} radius={22} glow />
							<div>
								<span class="label">{held ? 'GETTING THIS SONG READY' : live?.playback?.pausedAt != null ? 'PAUSED' : 'NOW SINGING'}</span>
								<h1>{entry.song.title}</h1>
								<span class="artist">{entry.song.artist}</span>
								<span class="singer"><span class="dot"></span>{singerNames(entry)}</span>
							</div>
						</section>

						{#if held}
							<section class="preparing" aria-label="Getting the song ready">
								{#if prep?.step === 'failed'}
									<span class="line">This song couldn't be got ready. The host can skip to the next one.</span>
								{:else}
									<div class="bar"><div style:width="{Math.round((prep?.progress ?? 0) * 100)}%"></div></div>
									<span class="line">{prepLine(prep)}</span>
									<span class="hint">The song starts on its own as soon as it's ready.</span>
								{/if}
							</section>
						{:else if live?.display.notesLane}
							<section class="lane" aria-label="Upcoming notes">
								<div class="playhead"></div>
								<span>Notes appear here once the song has been prepared</span>
							</section>
						{/if}

						<section class="lyrics" aria-label="Lyrics">
							<p class="waiting">Lyrics appear here once the song has been prepared</p>
						</section>

						{#if stripFact}<FactStrip fact={stripFact} index={stripIndex} count={nowList.length} />{/if}

						<div class="progress">
							<span>{formatDuration(elapsed)}</span>
							<div class="bar"><div style:width="{progress}%"></div></div>
							<span>{formatDuration(songEnd)}</span>
						</div>
					{:else if idleItem}
						<section class="channel" aria-label="Facts channel">
							<span class="badge">FACTS CHANNEL</span>
							<div class="channel-body">
								<SongArt song={idleItem.song} size={300} radius={28} glow />
								<div>
									<strong>{idleItem.song.title}</strong>
									<span class="artist">{idleItem.song.artist}</span>
									{#key idleItem.fact.id}<p>{idleItem.fact.text}</p>{/key}
									<span class="via">via {idleItem.fact.sourceName} · nobody's singing yet, scan the code to pick the first song</span>
								</div>
							</div>
							<span class="visually-hidden">Fact {(idleIndex % library.length) + 1} of {library.length}</span>
						</section>
					{:else}
						<section class="idle">
							<span class="label">{live?.queue.length ? 'GET READY' : 'NOBODY IN THE QUEUE YET'}</span>
							<h1>{live?.queue.length ? `${singerNames(live.queue[0])}, you're up next` : 'Scan the code to pick a song'}</h1>
							{#if live?.queue.length}<span class="artist">{live.queue[0].song.title} · {live.queue[0].song.artist}</span>{/if}
							{#if betweenFacts.length}
								<div class="cards" aria-label="Song facts">
									{#each betweenFacts as fact (fact.id)}
										<article>
											<span class="kind">{FACT_KIND_LABELS[fact.kind]}</span>
											<p>{fact.text}</p>
											<span class="via">via {fact.sourceName}</span>
										</article>
									{/each}
								</div>
							{/if}
						</section>
					{/if}
				</main>

				<aside>
					<section class="next">
						<h2>Up next</h2>
						{#each upNext as item, index (item.id)}
							<div class="item" class:first={index === 0}>
								<SongArt song={item.song} size={52} radius={12} />
								<div>
									<strong>{item.song.title}</strong>
									<span>{singerNames(item)} · {index === 0 && entry ? 'in ' : ''}{live ? formatWait(secondsUntil(live, item.id, room?.now) ?? 0) : ''}</span>
								</div>
							</div>
						{:else}
							<p class="empty">Nobody yet. Be the first.</p>
						{/each}
						{#if more}<span class="more">and {more} more</span>{/if}
					</section>

					{#if joinUrl && live}
						<section class="join">
							<Qr text={joinUrl} size={112} label="QR code to join room {live.code}" />
							<div>
								<strong>Scan to sing</strong>
								<span>or open</span>
								<span class="addr">{joinUrl.replace(/^https?:\/\//, '')}</span>
							</div>
						</section>
					{/if}
				</aside>
			</div>

			{#if soundBlocked && entry}
				<button class="sound" onclick={() => player?.resume()}><Volume2 size={28} aria-hidden="true" />Turn on sound</button>
			{/if}
			{#if audioError}<p class="audio-error" role="alert">{audioError}</p>{/if}

			{#each room?.reactions ?? [] as cheer (cheer.id)}
				<div class="float" style:left="{cheer.left}%" style:color={CHEERS[cheer.reaction].color} aria-hidden="true">
					<CheerIcon reaction={cheer.reaction} size={54} />
					<span>{cheer.from}</span>
				</div>
			{/each}
		</div>
	</div>
{/if}

<style>
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	.viewport {
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: var(--bg-stage);
	}
	.canvas {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 1600px;
		height: 900px;
		padding: 36px 40px;
		background: radial-gradient(ellipse at 30% 0%, #2a1650 0%, #0f0a1c 60%);
		display: flex;
		flex-direction: column;
		gap: 24px;
		overflow: hidden;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 12px;
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 28px;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 20px;
		font-size: 20px;
		color: var(--muted);
	}
	.code {
		padding: 8px 16px;
		border-radius: 999px;
		background: var(--surface-3);
		color: var(--text);
		font-family: var(--font-display);
		font-weight: 700;
		letter-spacing: 0.12em;
	}
	.grid {
		flex: 1;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 400px;
		gap: 36px;
		min-height: 0;
	}
	main {
		display: flex;
		flex-direction: column;
		gap: 24px;
		min-width: 0;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 28px;
	}
	.now > div,
	.idle {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.label {
		font-size: 18px;
		letter-spacing: 0.16em;
		color: var(--pink);
		font-weight: 700;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 56px;
		line-height: 1.05;
		letter-spacing: -0.02em;
	}
	.artist {
		font-size: 24px;
		color: var(--muted);
	}
	.singer {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		margin-top: 6px;
		font-size: 22px;
		font-weight: 700;
	}
	.dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--blue);
	}
	.lane {
		position: relative;
		height: 150px;
		border-radius: 18px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--border);
		display: grid;
		place-items: center;
		color: var(--faint);
		font-size: 18px;
	}
	.playhead {
		position: absolute;
		left: 22%;
		top: 0;
		bottom: 0;
		width: 2px;
		background: #ff6fae;
	}
	.lyrics {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		text-align: center;
	}
	.lyrics .waiting {
		margin: 0;
		font-size: 30px;
		color: var(--faint);
	}
	.idle {
		flex: 1;
		justify-content: center;
	}
	.idle h1 {
		font-size: 72px;
	}
	.cards {
		margin-top: 24px;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 20px;
	}
	.cards article {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 20px;
		border-radius: 20px;
		background: rgba(29, 18, 48, 0.9);
		border: 1px solid var(--border);
	}
	.kind {
		font-size: 15px;
		letter-spacing: 0.16em;
		color: var(--gold);
		font-weight: 700;
	}
	.cards p {
		margin: 0;
		font-size: 22px;
		line-height: 1.3;
	}
	.via {
		margin-top: auto;
		font-size: 17px;
		color: var(--muted);
	}
	.channel {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 28px;
	}
	.badge {
		align-self: flex-start;
		padding: 6px 14px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
		font-size: 18px;
		letter-spacing: 0.12em;
	}
	.channel-body {
		display: flex;
		align-items: center;
		gap: 48px;
	}
	.channel-body > div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.channel strong {
		font-family: var(--font-display);
		font-size: 40px;
	}
	.channel p {
		margin: 10px 0 0;
		font-family: var(--font-display);
		font-size: 40px;
		font-weight: 500;
		line-height: 1.2;
		animation: fade 0.8s ease-out;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	.preparing {
		display: flex;
		flex-direction: column;
		gap: 16px;
		max-width: 900px;
		padding: 24px 0;
	}
	.preparing .bar {
		flex: none;
		height: 12px;
		border-radius: 6px;
	}
	.preparing .bar div {
		height: 12px;
		border-radius: 6px;
		background: var(--blue);
	}
	.preparing .line {
		font-size: 30px;
		color: var(--text-soft);
	}
	.preparing .hint {
		font-size: 24px;
		color: var(--muted);
	}
	.sound {
		position: absolute;
		right: 40px;
		bottom: 36px;
		display: inline-flex;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 0 28px;
		border-radius: 16px;
		border: 2px solid var(--accent);
		background: var(--accent-soft);
		font-size: 24px;
	}
	.audio-error {
		position: absolute;
		left: 40px;
		bottom: 36px;
		margin: 0;
		font-size: 22px;
		color: var(--danger);
	}
	.progress {
		display: flex;
		align-items: center;
		gap: 16px;
		font-size: 18px;
		color: var(--muted);
	}
	.bar {
		flex: 1;
		height: 6px;
		border-radius: 3px;
		background: var(--surface-3);
	}
	.bar div {
		height: 6px;
		border-radius: 3px;
		background: linear-gradient(90deg, #ff4f9a, #7c5cff);
		transition: width 0.25s linear;
	}
	aside {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-height: 0;
	}
	.next {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 22px;
		border-radius: 22px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	h2 {
		margin: 0 0 4px;
		font-family: var(--font-display);
		font-size: 24px;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px;
		border-radius: 14px;
	}
	.item.first {
		background: var(--surface-3);
	}
	.item div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.item strong {
		font-size: 20px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.item span,
	.empty {
		font-size: 17px;
		color: var(--muted);
	}
	.more {
		font-size: 17px;
		color: var(--faint);
		padding-left: 12px;
	}
	.join {
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 20px;
		border-radius: 22px;
		background: var(--text);
		color: var(--surface);
	}
	.join div {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.join strong {
		font-family: var(--font-display);
		font-size: 22px;
	}
	.join span {
		font-size: 17px;
	}
	.join .addr {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 20px;
		word-break: break-all;
	}
	.float {
		position: absolute;
		bottom: 120px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		animation: rise 3.5s ease-out forwards;
		pointer-events: none;
	}
	.float span {
		font-size: 16px;
		color: var(--muted);
	}
	@keyframes rise {
		from {
			transform: translateY(0) scale(0.8);
			opacity: 0;
		}
		15% {
			opacity: 1;
			transform: translateY(-40px) scale(1);
		}
		to {
			transform: translateY(-420px) scale(1.05);
			opacity: 0;
		}
	}
</style>
