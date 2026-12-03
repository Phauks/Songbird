<script lang="ts">
	// Host view, built from the approved Admin mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import type { DisplaySettings, MixSettings } from '#lib/core/queue.ts';
	import { sameSinger, secondsUntil, singerNames, singersOf, type QueueEntry } from '#lib/core/queue.ts';
	import { formatDuration, formatWait, hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import { ChevronUp, GripVertical, X } from '#lib/ui/icons.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import { delayText, micStatus, micTitle, SLOT_COLORS } from '#lib/ui/mics.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import type { Strictness } from '#lib/core/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/live-score.ts';

	/** Every notes lane style from the approved mockups stays a choice (Trevor, 2026-12-03). */
	const LANE_STYLE_NAMES: [DisplaySettings['laneStyle'], string][] = [
		['bars', 'Scrolling bars'],
		['phrase', 'One line at a time'],
		['words', 'Words on the melody'],
		['ribbon', "The singer's real line"],
		['meter', 'Lyrics first, small meter']
	];
	const STRICTNESS_CHOICES: [Strictness, string, string][] = [
		['party', 'Party', 'within a semitone'],
		['normal', 'Normal', 'within half a semitone'],
		['strict', 'Strict', 'within a quarter']
	];
	/** The parts of the score beside pitch, each of which the host can leave out. */
	const SCORE_PARTS: ['timing' | 'steadiness' | 'bonus', string, string][] = [
		['timing', 'Timing', 'Coming in on time'],
		['steadiness', 'Steadiness', 'Holding long notes steady'],
		['bonus', 'Bonus points', 'Vibrato and long notes held']
	];

	let room = $state<RoomConnection | null>(null);
	let key = $state('');
	let missingKey = $state(false);
	/** Inside the desktop app the stage has its own window already. */
	let inApp = $state(false);
	let showJoin = $state(false);
	let remoteBusy = $state(false);
	let remoteError = $state<string | null>(null);

	onMount(() => {
		inApp = '__TAURI_INTERNALS__' in window;
		key = hostKey();
		if (!key) {
			missingKey = true;
			return;
		}
		room = new RoomConnection('admin', { hostKey: key });
		room.connect();
	});
	onDestroy(() => room?.close());

	const live = $derived(room?.state ?? null);
	const playback = $derived(live?.playback ?? null);
	const paused = $derived(!!playback && playback.pausedAt !== null);
	const joinUrl = $derived(live?.join.remote ?? live?.join.local ?? (typeof location === 'undefined' ? '' : location.origin));

	const MIX: { key: keyof MixSettings; label: string; min: number; max: number }[] = [
		{ key: 'vocals', label: 'Original vocals', min: 0, max: 100 },
		{ key: 'drums', label: 'Drums', min: 0, max: 100 },
		{ key: 'bass', label: 'Bass', min: 0, max: 100 },
		{ key: 'other', label: 'Other instruments', min: 0, max: 100 },
		{ key: 'mic1', label: 'Mic 1 volume', min: 0, max: 100 },
		{ key: 'mic2', label: 'Mic 2 volume', min: 0, max: 100 },
		{ key: 'key', label: 'Key', min: -6, max: 6 }
	];

	/** The entry whose singers are being changed, if any. */
	let editing = $state<string | null>(null);

	function saveSingers(entry: QueueEntry, singer: string, partners: string[]) {
		room?.send({ type: 'setSingers', entryId: entry.id, singer, partners });
	}

	/** Everyone on a mic or singing now, for "Who sings into what". */
	const micRows = $derived.by(() => {
		if (!live) return [];
		const singing = live.nowPlaying ? singersOf(live.nowPlaying) : [];
		const names = [...singing];
		for (const mic of live.mics) if (mic.singer && !names.some((name) => sameSinger(name, mic.singer!))) names.push(mic.singer);
		return names.map((name, index) => {
			const mic = live.mics.find((item) => item.singer !== null && sameSinger(item.singer, name));
			return { name, mic, color: SLOT_COLORS[index % SLOT_COLORS.length], status: micStatus(mic) };
		});
	});

	/** Everyone who has sung or queued tonight, for the mic menus. */
	const knownSingers = $derived.by(() => {
		if (!live) return [];
		const entries = [...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue, ...live.history];
		const names = new Map<string, string>();
		for (const entry of entries) for (const name of singersOf(entry)) names.set(name.toLowerCase(), name);
		for (const mic of live.mics) if (mic.singer) names.set(mic.singer.toLowerCase(), mic.singer);
		return [...names.values()];
	});

	function mixLabel(name: keyof MixSettings, value: number): string {
		if (name === 'key') return value > 0 ? `+${value}` : String(value);
		return value === 0 ? 'Off' : `${value}%`;
	}

	let mixTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingMix: Partial<MixSettings> = {};
	function setMix(name: keyof MixSettings, value: number) {
		pendingMix = { ...pendingMix, [name]: value };
		clearTimeout(mixTimer);
		// A slider fires many times a second; send the last value after a short pause.
		mixTimer = setTimeout(() => {
			room?.send({ type: 'mix', mix: pendingMix });
			pendingMix = {};
		}, 120);
	}

	function setDisplay(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}

	function setScoring(scoring: Partial<ScoringSettings>) {
		room?.send({ type: 'scoring', scoring });
	}

	async function setRemote(on: boolean) {
		remoteBusy = true;
		remoteError = null;
		try {
			const response = await fetch('/api/remote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': key },
				body: JSON.stringify({ on })
			});
			const body = (await response.json()) as { error?: string };
			if (!response.ok) remoteError = body.error ?? 'That did not work.';
		} catch {
			remoteError = 'Could not reach the room server.';
		} finally {
			remoteBusy = false;
		}
	}
</script>

<svelte:head><title>Songbird host</title></svelte:head>

{#if missingKey}
	<main class="locked">
		<h1>Host screen</h1>
		<p>Open this screen from the Songbird app on the host's computer.</p>
	</main>
{:else}
	<div class="page">
		<div class="wrap">
			<header>
				<div class="title">
					<span class="brand">Songbird</span>
					{#if live}<span class="pill strong">ROOM {live.code}</span>{/if}
					<span class="pill">{room?.connected ? `${room.listeners} ${room.listeners === 1 ? 'phone' : 'phones'} connected` : 'Connecting…'}</span>
				</div>
				<div class="actions">
					{#if !inApp}<a class="btn ghost" href="/stage#key={key}" target="_blank">Open stage</a>{/if}
					<button class="btn ghost" onclick={() => (showJoin = !showJoin)} aria-expanded={showJoin}>
						{showJoin ? 'Hide join code' : 'Show join code'}
					</button>
				</div>
			</header>

			{#if showJoin && live}
				<section class="card joincard" aria-label="Join code">
					<Qr text={joinUrl} size={140} label="QR code to join room {live.code}" />
					<div>
						<strong>Scan to sing</strong>
						<p>or open <span class="addr">{joinUrl}</span></p>
					</div>
				</section>
			{/if}

			<div class="columns">
				<div class="main">
					<section class="card now">
						{#if live?.nowPlaying}
							{@const entry = live.nowPlaying}
							<SongArt song={entry.song} size={84} radius={14} />
							<div class="np">
								<span class="eyebrow">
									{paused ? 'Paused' : 'Now singing'} · {formatDuration(room?.elapsed ?? 0)} of {formatDuration(entry.song.duration)}
								</span>
								<strong>{entry.song.title}</strong>
								<span class="sub">{entry.song.artist} · {singerNames(entry)}</span>
							</div>
							<div class="controls">
								<button class="btn" onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>{paused ? 'Resume' : 'Pause'}</button>
								<button class="btn" onclick={() => room?.send({ type: 'restart' })}>Restart</button>
								<button class="btn primary" onclick={() => room?.send({ type: 'next' })}>
									{live.queue.length ? 'Next singer' : 'End song'}
								</button>
							</div>
						{:else}
							<div class="np">
								<span class="eyebrow">Nobody singing</span>
								<strong>{live?.queue.length ? `${live.queue[0].singer} is up next` : 'The queue is empty'}</strong>
								<span class="sub">{live?.queue.length ? 'Start when they are ready.' : 'Guests add songs from their phones.'}</span>
							</div>
							<div class="controls">
								<button class="btn primary" disabled={!live?.queue.length} onclick={() => room?.send({ type: 'next' })}>Start next song</button>
							</div>
						{/if}
					</section>

					{#if live?.nowPlaying}
						{@const entry = live.nowPlaying}
						<section class="card">
							<WhoSings
								{entry}
								known={knownSingers}
								mics={live.mics}
								onsingers={(singer, partners) => saveSingers(entry, singer, partners)}
								onassign={(micId, singer) => room?.send({ type: 'assignMic', micId, singer })}
								onswap={(a, b) => room?.send({ type: 'swapMics', a, b })}
							/>
						</section>
					{/if}

					<section class="card laptop" aria-labelledby="laptop-title">
						<h2 id="laptop-title">Mics on this laptop</h2>
						{#if live}
							<div class="micgrid">
								{#each live.mics.filter((mic) => mic.kind === 'wired') as mic (mic.id)}
									<div class="miccard">
										<div class="micname"><strong>{mic.label}</strong><span>Audio input {(mic.channel ?? 0) + 1}</span></div>
										<div class="meter" role="img" aria-label="Level meter, shown once mic input is set up">
											{#each { length: 20 } as _, bar (bar)}<span></span>{/each}
										</div>
										<div class="micfoot">
											<span>{delayText(mic)}</span>
											<button class="btn ghost" disabled title="Comes with the mic input work">Check delay</button>
										</div>
									</div>
								{/each}
							</div>
						{/if}
						<p class="note">Phones can join as mics too, from the guest page. Each mic only listens for pitch; nothing is recorded or sent anywhere.</p>
					</section>

					<section class="card queue" aria-labelledby="queue-title">
						<div class="qhead">
							<h2 id="queue-title">Queue</h2>
							<span>Fair rotation on · use the arrows to reorder</span>
						</div>
						{#if live}
							<ol>
								{#each live.queue as entry, index (entry.id)}
									<li>
										<GripVertical size={20} color="var(--faint)" aria-hidden="true" />
										<span class="n">{index + 1}</span>
										<SongArt song={entry.song} size={40} radius={8} />
										<div class="qtext">
											<strong>{entry.song.title}</strong>
											<span>{entry.song.artist} · {singerNames(entry)}{entry.round > 0 ? `, song ${entry.round + 1}` : ''}</span>
										</div>
										<button
											class="btn ghost"
											aria-label="Change who sings {entry.song.title}"
											aria-expanded={editing === entry.id}
											onclick={() => (editing = editing === entry.id ? null : entry.id)}
										>Singers</button>
										<span class="wait">{formatWait(secondsUntil(live, entry.id, room?.now) ?? 0)}</span>
										<button
											class="btn ghost icon"
											aria-label="Move {entry.song.title} up"
											disabled={index === 0}
											onclick={() => room?.send({ type: 'move', entryId: entry.id, toIndex: index - 1 })}
										>
											<ChevronUp size={18} aria-hidden="true" />
										</button>
										<button
											class="btn ghost icon remove"
											aria-label="Remove {entry.song.title}"
											onclick={() => room?.send({ type: 'remove', entryId: entry.id })}
										>
											<X size={18} aria-hidden="true" />
										</button>
										{#if editing === entry.id}
											<div class="editor">
												<WhoSings {entry} known={knownSingers} onsingers={(singer, partners) => saveSingers(entry, singer, partners)} />
											</div>
										{/if}
									</li>
								{:else}
									<li class="empty">No songs yet. Show the join code so guests can add some.</li>
								{/each}
							</ol>
						{/if}
					</section>
				</div>

				<div class="side">
					<section class="card mix" aria-labelledby="mix-title">
						<h2 id="mix-title">Mix</h2>
						<p class="note">Levels are saved now and take effect once song audio is playing.</p>
						{#if live}
							{#each MIX as item (item.key)}
								<label>
									<span>{item.label}</span>
									<input
										type="range"
										min={item.min}
										max={item.max}
										value={live.mix[item.key]}
										oninput={(event) => setMix(item.key, Number(event.currentTarget.value))}
									/>
									<span class="val">{mixLabel(item.key, live.mix[item.key])}</span>
								</label>
							{/each}
						{/if}
					</section>

					<section class="card mics" aria-labelledby="mics-title">
						<h2 id="mics-title">Who sings into what</h2>
						<p class="note">Pitch is worked out on the phone or this laptop; no sound is sent anywhere.</p>
						<ul class="microws">
							{#each micRows as row (row.name)}
								<li>
									<span class="dot" style:background={row.color} aria-hidden="true"></span>
									<strong>{row.name}</strong>
									<span class="micdesc">{row.mic ? `${micTitle(row.mic)}${row.mic.delay !== null ? ` · ${delayText(row.mic).toLowerCase()}` : ''}` : 'No mic'}</span>
									<span class="micstatus" style:color={row.status.color}>{row.status.text}</span>
								</li>
							{:else}
								<li class="empty">Nobody is on a mic yet. Start a song and its singers get the mics.</li>
							{/each}
						</ul>
					</section>

					<section class="card display" aria-labelledby="display-title">
						<h2 id="display-title">TV display</h2>
						{#if live}
							<label class="field">
								<span>Font</span>
								<select value={live.display.font} onchange={(event) => setDisplay({ font: event.currentTarget.value as DisplaySettings['font'] })}>
									<option>Space Grotesk</option>
									<option>Atkinson Hyperlegible</option>
									<option>Lexend</option>
								</select>
							</label>
							<div class="group" role="group" aria-label="Text size">
								{#each [['medium', 'Medium'], ['large', 'Large'], ['huge', 'Huge']] as const as [value, label] (value)}
									<button class="btn ghost" class:selected={live.display.size === value} aria-pressed={live.display.size === value} onclick={() => setDisplay({ size: value })}>{label}</button>
								{/each}
							</div>
							<div class="group" role="group" aria-label="Highlight style">
								{#each [['wipe', 'Colour wipe'], ['word', 'Word by word'], ['ball', 'Bouncing ball']] as const as [value, label] (value)}
									<button class="btn ghost" class:selected={live.display.highlight === value} aria-pressed={live.display.highlight === value} onclick={() => setDisplay({ highlight: value })}>{label}</button>
								{/each}
							</div>
							<label class="check"><input type="checkbox" checked={live.display.notesLane} disabled={!live.scoring.tune} onchange={(event) => setDisplay({ notesLane: event.currentTarget.checked })} /> Show the notes lane</label>
							{#if !live.scoring.tune}
								<span class="note">Needs "Find each song's tune" in Pitch and scoring.</span>
							{:else if live.display.notesLane}
								<label class="field">
									<span>Notes lane style</span>
									<select value={live.display.laneStyle} onchange={(event) => setDisplay({ laneStyle: event.currentTarget.value as DisplaySettings['laneStyle'] })}>
										{#each LANE_STYLE_NAMES as [value, label] (value)}<option {value}>{label}</option>{/each}
									</select>
								</label>
							{/if}
							<label class="check"><input type="checkbox" checked={live.display.video} onchange={(event) => setDisplay({ video: event.currentTarget.checked })} /> Play the music video behind the lyrics</label>
							<span class="note">Songs with no video use the album look.</span>
						{/if}
					</section>

					<section class="card scoring" aria-labelledby="scoring-title">
						<h2 id="scoring-title">Pitch and scoring</h2>
						{#if live}
							<label class="check">
								<input type="checkbox" checked={live.scoring.tune} onchange={(event) => setScoring({ tune: event.currentTarget.checked })} />
								<span>Find each song's tune <span class="note">Reads the notes from the singer's voice in the song. The notes lane and scoring need it.</span></span>
							</label>
							<label class="check">
								<input type="checkbox" checked={live.scoring.enabled} disabled={!live.scoring.tune} onchange={(event) => setScoring({ enabled: event.currentTarget.checked })} />
								<span>Score songs <span class="note">Listen to the mics and show a score on the TV after each song</span></span>
							</label>
							{#if scoringOn(live.scoring)}
								<label class="check">
									<input type="checkbox" checked={live.scoring.phoneMics} onchange={(event) => setScoring({ phoneMics: event.currentTarget.checked })} />
									<span>Let phones be mics <span class="note">Guests can sing into their phone. Pitch is found on the phone.</span></span>
								</label>
								<div class="group" role="group" aria-label="How strict">
									{#each STRICTNESS_CHOICES as [value, label, hint] (value)}
										<button
											class="btn ghost stacked"
											class:selected={live.scoring.strictness === value}
											aria-pressed={live.scoring.strictness === value}
											onclick={() => setScoring({ strictness: value })}>{label}<span class="note">{hint}</span></button
										>
									{/each}
								</div>
								<label class="check">
									<input type="checkbox" checked={live.scoring.octaveFree} onchange={(event) => setScoring({ octaveFree: event.currentTarget.checked })} />
									<span>Count singing an octave off <span class="note">So anyone can sing any song</span></span>
								</label>
								<span class="note">Parts of the score beside pitch:</span>
								{#each SCORE_PARTS as [part, label, hint] (part)}
									<label class="check">
										<input type="checkbox" checked={live.scoring[part]} onchange={(event) => setScoring({ [part]: event.currentTarget.checked })} />
										<span>{label} <span class="note">{hint}</span></span>
									</label>
								{/each}
							{/if}
							<span class="note">Pitch is worked out on each phone or this computer. No sound is sent anywhere. Changes apply from the next song.</span>
						{/if}
					</section>

					{#if live}<FactsPanel {room} {live} hostKey={key} />{/if}

					<section class="card guests" aria-labelledby="guests-title">
						<h2 id="guests-title">Guests joining</h2>
						{#if live}
							<p class="note">On this Wi-Fi: <span class="addr">{live.join.local ?? 'no network found'}</span></p>
							<label class="check">
								<input type="checkbox" checked={!!live.join.remote} disabled={remoteBusy} onchange={(event) => setRemote(event.currentTarget.checked)} />
								Let guests join from anywhere
							</label>
							{#if remoteBusy}<span class="note" role="status">Starting…</span>{/if}
							{#if live.join.remote}<p class="note">From anywhere: <span class="addr">{live.join.remote}</span></p>{/if}
							{#if remoteError}<p class="error" role="alert">{remoteError}</p>{/if}
						{/if}
					</section>
				</div>
			</div>
		</div>
		{#if room?.error}<p class="toast" role="status">{room.error}</p>{/if}
	</div>
{/if}

<style>
	.page {
		min-height: 100vh;
		padding: 1.5rem;
	}
	.wrap {
		max-width: 1280px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.title,
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}
	.actions {
		gap: 0.5rem;
	}
	.brand {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 1.5rem;
	}
	.pill {
		padding: 0.3rem 0.75rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		color: var(--muted);
	}
	.pill.strong {
		border: none;
		background: var(--surface-3);
		color: var(--text);
		font-weight: 700;
		letter-spacing: 0.1em;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.joincard {
		display: flex;
		align-items: center;
		gap: 1.25rem;
	}
	.joincard strong {
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.joincard p {
		margin: 0.3rem 0 0;
		color: var(--muted);
	}
	.addr {
		color: var(--text);
		font-weight: 700;
		word-break: break-all;
	}
	.columns {
		display: flex;
		flex-wrap: wrap;
		gap: 1.25rem;
		align-items: flex-start;
	}
	.main {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.side {
		flex: 1 1 340px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.now {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}
	.np {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.np strong {
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.sub {
		color: var(--muted);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.queue {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.qhead {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
	}
	.qhead span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	ol li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	ol li.empty {
		color: var(--muted);
	}
	.n {
		width: 1.5rem;
		color: var(--faint);
		font-weight: 700;
	}
	.qtext {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.qtext strong,
	.qtext span {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.qtext span,
	.wait {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.remove {
		color: var(--danger);
	}
	.laptop {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.micgrid {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.miccard {
		flex: 1 1 18rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.85rem;
		border-radius: 1rem;
		background: var(--surface-3);
	}
	.micname,
	.micfoot {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	.micname span,
	.micfoot span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.meter {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 20px;
	}
	.meter span {
		flex: 1;
		height: 20%;
		border-radius: 2px;
		background: var(--border-strong);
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
	.editor {
		flex-basis: 100%;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	.mix,
	.mics,
	.display,
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.mix label {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) 3rem;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
	}
	.mix input {
		accent-color: var(--accent);
		width: 100%;
	}
	.val {
		color: var(--muted);
		text-align: right;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		padding: 0 0.75rem;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.btn.stacked {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		text-align: left;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		flex: none;
		accent-color: var(--accent);
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
	.toast {
		position: fixed;
		right: 1.5rem;
		bottom: 1.5rem;
		margin: 0;
		padding: 10px 16px;
		border-radius: 999px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	@media (max-width: 640px) {
		.page {
			padding: 1rem;
		}
		.wait {
			display: none;
		}
	}
</style>
