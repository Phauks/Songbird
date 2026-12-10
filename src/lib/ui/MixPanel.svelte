<script lang="ts">
	// Admin's mixer card, laid out like an audio desk (approved mixer mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): Master and the song faders on one scale,
	// with the song presets as short tiles beside them (above them on narrow screens). In Mixer it
	// sits under the player, with the lyrics, the output wave and Key and tempo beside it, and the
	// faders are as tall as the screen allows, so every song control fits one laptop screen (approved
	// Mixer mockup, Trevor 2026-12-06: "on my laptop, i could see all controls", then "combine presets
	// into sliders area, recover space so all sliders can be seen without scroll"). The mics have
	// their own place (MicsCard.svelte).
	// Only the faders change levels; the number under a fader mutes it. Trevor wants full control
	// of every stem, the vocals included.
	// While Games holds the Lead at 0 (core/party/locks.ts), its fader is locked: faded, with an
	// outline handle at the host's own level, a gold lock in place of the level that says so and
	// opens Games, and one line under the faders (approved Mixer mockup, Trevor 2026-12-10,
	// https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4). Before, the fader sprang back to 0.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatList, formatPercent } from '#lib/client/language.svelte.ts';
	import { mixSender } from '#lib/client/mix-sender.ts';
	import { mixLocks } from '#lib/core/party/locks.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import Lock from '@lucide/svelte/icons/lock';
	import { Gamepad } from '#lib/ui/icons.ts';
	import { STEMS, isMuted, muteChange } from '#lib/core/sound/mixer.ts';
	import { partName, partShortName } from '#lib/ui/mix-names.ts';
	import { Ban } from '#lib/ui/icons.ts';
	import { masterMeter, missingParts, songParts } from '#lib/core/sound/meters.ts';
	import type { PartMeters } from '#lib/client/part-meters.svelte.ts';
	import Fader from '#lib/ui/kit/Fader.svelte';
	import FaderScale from '#lib/ui/kit/FaderScale.svelte';
	import { MAX_LEVEL } from '#lib/core/sound/levels.ts';
	import MuteLevel from '#lib/ui/kit/MuteLevel.svelte';
	import SongPresets from '#lib/ui/SongPresets.svelte';
	import { MASTER } from '#lib/core/sound/master.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		meters
	}: {
		room: RoomConnection | null;
		live: RoomState | null;
		/** Each part's meter, shared with the output wave (MixerPlace.svelte). */
		meters: PartMeters;
	} = $props();

	/** As tall as the screen allows (--fader-h below), so the whole mixer fits a laptop screen. */
	const FADER_HEIGHT = 'var(--fader-h)';

	// The parts the song on stage really has (its stems): a fader for a part it lacks is empty, and
	// each part has a meter of the sound playing now (Trevor picked "A: meter beside each fader",
	// 2026-12-05). Every song is prepared with backing vocals split out, so every part has a fader.
	const parts = $derived(live?.nowPlaying ? songParts(room?.prep[live.nowPlaying.song.id]?.audio?.stems) : null);
	const shown = STEMS;
	const missing = $derived(missingParts(shown, parts));
	function send(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}
	const setMix = mixSender(() => room);

	function toggleMute(channel: string) {
		if (live) send(muteChange(live.mix, channel));
	}

	/** What Games holds while songs are scored: the Lead at 0, the tempo at 1.00x. */
	const locks = $derived(live ? mixLocks(live) : { vocals: false, tempo: false });
	const heldLevel = $derived(formatPercent(0));
	const heldTempo = $derived(m.admin_tempo_value({ rate: formatDecimal(1, 2) }));
	const lead = $derived(partName('vocals'));
	const lockNote = $derived(
		locks.vocals && locks.tempo
			? m.mix_lock_both_note({ part: lead, level: heldLevel, tempo: heldTempo })
			: locks.vocals
				? m.mix_lock_lead_note({ part: lead, level: heldLevel })
				: locks.tempo
					? m.mix_lock_tempo_note({ tempo: heldTempo })
					: ''
	);
</script>

<section class="card mix" aria-label={m.admin_mix_title()}>
	{#if live}
		<div class="desk">
		<div class="group song" role="group" aria-label={m.mix_song()}>
			<div class="strips" style:--count={shown.length}>
				<span class="name" style:grid-column={2}><span class="dot" aria-hidden="true"></span>{m.mix_master()}</span>
				{#each shown as key, index (key)}
					<span class="name" style:grid-column={index + 4}><span class="dot" style:background="var(--part-{key})" aria-hidden="true"></span><span class="long">{partName(key)}</span><span class="short">{partShortName(key)}</span></span>
				{/each}
				<div class="scale"><FaderScale top="0" height={FADER_HEIGHT} max={MAX_LEVEL} /></div>
				<!-- Master turns the song and the mics up or down together (core/sound/master.ts); a line sets it apart from the parts. -->
				<div class="fader" style:grid-column={2}>
					<Fader
						label={m.mix_master()}
						value={live.mix.master}
						max={MAX_LEVEL}
						height={FADER_HEIGHT}
						dim={isMuted(live.mix, MASTER)}
						meter={masterMeter(meters.levels, live.mix)}
						valueText={(value) => formatPercent(value / 100)}
						oninput={(value) => setMix({ master: value })}
					>
						{#snippet readout(level)}<MuteLevel channel={m.mix_master()} {level} muted={isMuted(live.mix, MASTER)} onclick={() => toggleMute(MASTER)} />{/snippet}
					</Fader>
				</div>
				<span class="split" aria-hidden="true"></span>
				{#each shown as key, index (key)}
					{@const muted = isMuted(live.mix, key)}
					{@const absent = missing.includes(key)}
					{@const locked = key === 'vocals' && locks.vocals && !absent}
					<div class="fader" style:grid-column={index + 4}>
						<Fader
							label={m.mix_level_of({ channel: partName(key) })}
							value={live.mix[key]}
							max={MAX_LEVEL}
							height={FADER_HEIGHT}
							dim={muted && !locked}
							{absent}
							{locked}
							meter={meters.levels[key] ?? null}
							valueText={(value) => formatPercent(value / 100)}
							oninput={(value) => setMix({ [key]: value })}
						>
							{#snippet readout(level)}
								{#if absent}
									<span class="gone" role="img" aria-label={m.mix_part_missing({ channel: partName(key) })}><Ban size={18} aria-hidden="true" /></span>
								{:else if locked}
									<!-- The level that plays, with a lock: it opens the note and the way to Games. -->
									<div class="held">
										<Menu label={m.mix_lock_lead_label({ part: lead, level: heldLevel })} kind="dialog" title={m.mix_lock_title()} tone="warn" align="start" width="260px">
											{#snippet trigger()}<Lock size={15} strokeWidth={2.4} aria-hidden="true" /><span class="held-level">{heldLevel}</span>{/snippet}
											{#snippet children(pick)}
												<div class="lock-note">
													<strong><Lock size={15} strokeWidth={2.4} aria-hidden="true" />{m.mix_lock_title()}</strong>
													<p>{m.mix_lock_lead_text({ part: lead, level: heldLevel, own: formatPercent(level / 100) })}</p>
													<button class="btn" onclick={() => pick(() => hostPlace.go('games'))}><Gamepad size={18} aria-hidden="true" />{m.mix_lock_open_games()}</button>
												</div>
											{/snippet}
										</Menu>
									</div>
								{:else}
									<MuteLevel channel={partName(key)} {level} {muted} onclick={() => toggleMute(key)} />
								{/if}
							{/snippet}
						</Fader>
					</div>
				{/each}
			</div>
			{#if lockNote}
				<p class="hint games">
					<button class="games-tag" onclick={() => hostPlace.go('games')}><Gamepad size={14} aria-hidden="true" />{m.host_place_games()}</button>
					<span>{lockNote}</span>
				</p>
			{/if}
			{#if missing.length}
				<p class="hint"><Ban size={18} aria-hidden="true" />{m.mix_not_in_song({ parts: formatList(missing.map((key) => partName(key))) })}</p>
			{/if}
		</div>
		<SongPresets {room} {live} />
		</div>
	{/if}
</section>

<style>
	.mix {
		/* Mixer sets it from the screen's height (MixerPlace.svelte). */
		--fader-h: 15rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	/* The faders, then the presets under them; where there is room, the presets are a column
	   beside the faders, so they take no height of their own. */
	.mix {
		container: mixdesk / inline-size;
	}
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1rem 1.25rem;
	}
	@container mixdesk (min-width: 35rem) {
		.desk {
			grid-template-columns: minmax(0, 1fr) 9.5rem;
		}
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.song {
		container-type: inline-size;
	}
	/* Seven faders need about 26rem. Narrower, they lose the scale and get slimmer so all of them fit on a
	   phone (approved "Sound with the mixer" mockup, 2026-12-04); only when even that is too wide do
	   they scroll sideways (song parts mockup, 2026-12-04), which leaves room for longer names. */
	.strips {
		display: grid;
		grid-template-columns: 2.25rem minmax(3rem, 1fr) 1px repeat(var(--count), minmax(3rem, 1fr));
		gap: 0.75rem 0.5rem;
		--fader-width: min(60px, 100%);
		align-items: start;
		overflow-x: auto;
		padding-bottom: 0.25rem;
	}
	/* Short names keep the names on one line, so the faders can be taller. */
	@container (max-width: 52rem) {
		.strips .long {
			display: none;
		}
		.strips .short {
			display: inline;
		}
	}
	/* Beside the presets on a laptop, eight faders still fit without scrolling. */
	@container (max-width: 32rem) {
		.strips {
			grid-template-columns: 1.75rem minmax(2.6rem, 1fr) 1px repeat(var(--count), minmax(2.6rem, 1fr));
			gap: 0.75rem 0.3rem;
		}
		.strips .name {
			font-size: 0.8rem;
		}
		.strips :global(.level) {
			font-size: 0.9rem;
		}
	}
	@container (max-width: 26rem) {
		.strips {
			grid-template-columns: 0 minmax(2.3rem, 1fr) 1px repeat(var(--count), minmax(2.3rem, 1fr));
			gap: 0.75rem 0.15rem;
			--fader-width: 2.3rem;
		}
		.scale {
			display: none;
		}
		.strips .name {
			font-size: 0.7rem;
		}
		.strips .long {
			display: none;
		}
		.strips .short {
			display: inline;
		}
		.strips :global(.level) {
			font-size: 0.85rem;
		}
	}
	.name {
		grid-row: 1;
		min-height: 2.5rem;
		display: flex;
		justify-content: center;
		align-items: center;
		text-align: center;
		line-height: 1.2;
		font-weight: 700;
		min-width: 0;
		/* Names wrap only between words, never inside one. */
		overflow-wrap: normal;
		hyphens: manual;
	}
	.short {
		display: none;
	}
	/* The part's color in the output wave, over its name. */
	.strips .name {
		flex-direction: column;
		justify-content: flex-start;
		gap: 0.3rem;
	}
	.dot {
		flex: none;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--radius-pill);
	}
	.scale {
		grid-row: 2;
		grid-column: 1 / -1;
		position: relative;
		align-self: stretch;
		pointer-events: none;
	}
	/* The line between Master and the song's parts. */
	.split {
		grid-row: 1 / span 2;
		grid-column: 3;
		align-self: stretch;
		background: var(--border);
	}
	.fader {
		grid-row: 2;
		min-width: 0;
		display: flex;
		justify-content: center;
	}
	/* In place of the level, under a part the song does not have. */
	.gone {
		width: min(100%, 5.25rem);
		min-height: var(--tap);
		box-sizing: border-box;
		border-radius: var(--radius-pill);
		border: 1px dashed var(--border-strong);
		color: var(--faint);
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.hint {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	/* In place of the level, under a fader that Games holds: a gold lock with the level that plays. */
	.held {
		width: min(100%, 5.25rem);
		display: flex;
		justify-content: center;
	}
	.held :global(.more.pill) {
		width: 100%;
		padding: 0 0.25rem;
		font-family: var(--font-display);
		font-size: 1.1rem;
		font-variant-numeric: tabular-nums;
	}
	/* A slim fader has room for the lock alone. */
	@container (max-width: 30rem) {
		.held-level {
			display: none;
		}
	}
	.lock-note {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.5rem 0.6rem;
		font-family: var(--font-body);
		font-size: 1rem;
		font-weight: 400;
	}
	.lock-note strong {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.lock-note strong :global(svg) {
		color: var(--gold);
	}
	/* A bottom panel names itself at its top. */
	@media (max-width: 640px) {
		.lock-note strong {
			display: none;
		}
	}
	.lock-note p {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.4;
	}
	.lock-note .btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	/* The line under the faders. Its Games tag opens Games: a small gold tag to look at, a full tap target to touch. */
	.hint.games {
		isolation: isolate;
	}
	.games-tag {
		flex: none;
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		min-height: var(--tap);
		margin-block: -0.5rem;
		padding: 0 0.6rem;
		border: 0;
		background: transparent;
		color: var(--gold);
		font: inherit;
		font-size: var(--text-small);
		font-weight: 700;
		cursor: pointer;
	}
	.games-tag::before {
		content: '';
		position: absolute;
		inset: 0.6rem 0;
		border-radius: var(--radius-pill);
		background: var(--warn-bg);
		z-index: -1;
	}
	.games-tag:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: -6px;
		border-radius: var(--radius-pill);
	}
</style>
