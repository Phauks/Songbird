<script lang="ts">
	// A guest's phone as their scoring mic, from the approved PhoneMic and PhoneCalibrate boards
	// (2026-12-03): turn it on, a quick delay check against beeps from the TV (or tapping along),
	// then the singer's own pitch against the tune. Pitch is worked out here; only numbers are sent.
	import { everyFrame } from '#lib/client/frame-loop.ts';
	import { onDestroy, onMount } from 'svelte';
	import { checkDelay, MicInput, streamPitch } from '#lib/client/mic-input.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { barsLayout, laneRange, meterReading, pitchY, type LaneView } from '#lib/core/singing/lane.ts';
	import type { LivePitchFrame } from '#lib/core/singing/live-pitch.ts';
	import { notePitch } from '#lib/core/singing/melody.ts';
	import { melodyFile } from '#lib/client/song-file.svelte.ts';
	import type { DelayCheckMessage } from '#lib/core/singing/mic-protocol.ts';
	import { songSecondsAt } from '#lib/core/room/queue.ts';
	import { phoneMicId } from '#lib/core/room/room.ts';
	import { noteAt, STRICTNESS } from '#lib/core/singing/scoring.ts';
	import Check from '@lucide/svelte/icons/check';
	import Mic from '@lucide/svelte/icons/mic';
	import { m } from '#lib/paraglide/messages.js';
	import { meterWords } from '#lib/client/words.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { room, name, onclose }: { room: RoomConnection; name: string; onclose: () => void } = $props();

	type Step = 'starting' | 'check' | 'taps' | 'singing';
	let step = $state<Step>('starting');
	let error = $state<string | null>(null);
	let heard = $state<boolean[]>([false, false, false, false]);
	let checking = $state(false);
	let levels = $state<number[]>(Array(24).fill(0));
	let sung = $state<number | null>(null);
	// The song's melody, for this phone's small lane (asked again as the song's prep moves on).
	const melodyLoad = melodyFile();
	const melody = $derived(melodyLoad.value);
	let input: MicInput | null = null;
	let stopStream: (() => void) | null = null;
	let wakeLock: { release(): Promise<void> } | null = null;
	let serverNow = $state(Date.now());

	const live = $derived(room.state);
	const mic = $derived(live?.mics.find((x) => room.options.deviceId && x.id === phoneMicId(room.options.deviceId)) ?? null);
	const micId = $derived(mic?.id ?? null);
	const entry = $derived(live?.nowPlaying ?? null);
	const myScore = $derived(micId ? room.live?.mics[micId]?.score : undefined);

	// Ask the room for a phone mic, then open this phone's mic once the room has made it.
	onMount(() => room.send({ type: 'micOn' }));
	$effect(() => {
		if (step !== 'starting' || !micId || input) return;
		void open(micId);
	});

	/** The panel has closed: a mic that opens after this (a late permission answer) is closed at once. */
	let closed = false;

	async function open(id: string) {
		const opening = new MicInput({ micId: id, onLevel: (level) => (levels = [...levels.slice(1), level]) });
		input = opening;
		try {
			const stopping = await streamPitch(opening, room, (frames: LivePitchFrame[]) => {
				const last = frames[frames.length - 1];
				sung = last && last.midi !== null && last.clarity >= 0.5 ? last.midi : null;
			});
			if (closed || input !== opening) {
				stopping();
				opening.stop();
				return;
			}
			stopStream = stopping;
			room.syncClock();
			step = mic?.delay != null ? 'singing' : 'check';
			try {
				const lock = (await (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen')) ?? null;
				if (closed) void lock?.release().catch(() => {});
				else wakeLock = lock;
			} catch {
				// Keeping the screen awake is a nicety; the mic still works without it.
			}
		} catch (cause) {
			if (closed) return;
			error =
				cause instanceof DOMException && cause.name === 'NotAllowedError'
					? m.phonemic_blocked()
					: m.phonemic_failed();
			stop();
		}
	}

	async function runCheck() {
		if (!input) return;
		checking = true;
		heard = [false, false, false, false];
		const count = await checkDelay(input, room, (n) => (heard = heard.map((_, i) => i < n)));
		checking = false;
		if (count >= 3) step = 'singing';
	}

	// Tap along: the room still plans the beeps, the singer taps on each one.
	let taps: number[] = [];
	let tapPlan: DelayCheckMessage | null = null;
	let stopTaps: (() => void) | null = null;
	function startTaps() {
		if (!micId) return;
		step = 'taps';
		taps = [];
		heard = [false, false, false, false];
		stopTaps?.();
		stopTaps = room.onDelayCheck((check) => {
			if (check.micId !== micId) return;
			tapPlan = check;
			const last = check.plan.times[check.plan.times.length - 1] * 1000;
			setTimeout(finishTaps, Math.max(0, last - room.serverNow()) + 1200);
		});
		room.send({ type: 'checkDelay', micId });
	}
	function tap() {
		taps.push(room.serverNow() / 1000);
		heard = heard.map((_, i) => i < taps.length);
	}
	function finishTaps() {
		stopTaps?.();
		stopTaps = null;
		if (!tapPlan || !micId) return;
		room.send({ type: 'delayHeard', micId, heard: taps, taps: true, micLatency: input?.reportedLatency });
		tapPlan = null;
		step = 'singing';
	}

	function stop() {
		stopStream?.();
		input?.stop();
		input = null;
		stopStream = null;
		stopTaps?.();
		void wakeLock?.release().catch(() => {});
		wakeLock = null;
	}

	function turnOff() {
		stop();
		room.send({ type: 'micOff' });
		onclose();
	}
	onDestroy(() => {
		closed = true;
		stop();
	});

	$effect(() => melodyLoad.follow(entry?.song, entry ? room.prep[entry.song.id]?.step : undefined, entry ? room.prep[entry.song.id]?.source?.ref : undefined));
	$effect(() => {
		if (step !== 'singing') return;
		return everyFrame(() => (serverNow = room.serverNow()));
	});

	/**
	 * The song where this singer hears it: the room's time less this phone's measured delay, at the
	 * room's tempo and with any skipped parts (queue.ts songSecondsAt).
	 */
	const t = $derived(live?.playback && entry ? songSecondsAt(live, serverNow - (mic?.delay ?? 0) * 1000) : null);
	const view: LaneView = { before: 1.5, after: 2.5 };
	const range = $derived(melody ? laneRange(melody, live?.mix.key ?? 0) : null);
	const notes = $derived(melody && range && t !== null ? barsLayout(melody, t, range, room.live?.mics[micId ?? '']?.shares, live?.mix.key ?? 0, view) : []);
	const target = $derived.by(() => {
		if (!melody || t === null) return null;
		const i = noteAt(melody.notes, t);
		return i >= 0 ? notePitch(melody, melody.notes[i], live?.mix.key ?? 0) : null;
	});
	const reading = $derived(
		sung !== null && target !== null && live ? meterReading(sung, target, live.scoring.octaveFree, STRICTNESS[live.scoring.strictness]) : null
	);
	const dotY = $derived(range && sung !== null ? pitchY(target !== null && live?.scoring.octaveFree ? sung + 12 * Math.round((target - sung) / 12) : sung, range) : null);
	const levelWord = $derived.by(() => {
		const peak = Math.max(...levels.slice(-8));
		return peak > 0.85 ? m.phonemic_too_loud() : peak > 0.08 ? m.phonemic_good() : m.phonemic_quiet();
	});
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div class="cover">
	<div class="sheet" role="dialog" aria-label={m.phonemic_dialog()}>
		{#if room.error}<p class="alert" role="alert">{room.error}</p>{/if}
		{#if error}
			<section class="card">
				<h1>{m.phonemic_off()}</h1>
				<p class="muted">{error}</p>
				<button class="btn primary" onclick={onclose}>{m.phonemic_back()}</button>
			</section>
		{:else if step === 'starting'}
			<p class="muted" role="status">{m.phonemic_opening()}</p>
		{:else if step === 'check' || step === 'taps'}
			<div class="col">
				<h1>{m.phonemic_check_title()}</h1>
				{#if step === 'check'}
					<p class="muted">{m.phonemic_check_intro()}</p>
				{:else}
					<p class="muted">{m.phonemic_taps_intro()}</p>
				{/if}
				<section class="beeps" aria-label={m.phonemic_beeps_heard()}>
					{#each heard as on, i (i)}<div class="beep" class:on>{#if on}<Check size={26} strokeWidth={3} aria-hidden="true" />{/if}</div>{/each}
				</section>
				<p class="center"><strong>{m.phonemic_heard_count({ heard: heard.filter(Boolean).length })}</strong></p>
				{#if mic?.delay != null}
					<section class="card">
						<span class="eyebrow">{m.phonemic_last_result()}</span>
						<span
							><ParaglideMessage message={m.phonemic_delay_result} inputs={{ ms: Math.round(mic.delay * 1000) }}
								>{#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}</ParaglideMessage
							></span
						>
					</section>
				{/if}
				<div class="grow"></div>
				{#if step === 'check'}
					<button class="btn primary big" disabled={checking} onclick={runCheck}>{checking ? m.phonemic_listening() : m.phonemic_play_beeps()}</button>
					{#if mic?.delay != null}<button class="btn primary big" onclick={() => (step = 'singing')}>{m.phonemic_start_singing()}</button>{/if}
					<button class="btn ghost" onclick={startTaps}>{m.phonemic_tap_instead()}</button>
				{:else}
					<button class="btn primary tapper" onclick={tap}>{m.phonemic_tap_each()}</button>
				{/if}
				<button class="btn ghost" onclick={turnOff}>{m.phonemic_stop()}</button>
			</div>
		{:else}
			<div class="col">
				<section class="singing">
					<span class="eyebrow pink">{entry ? m.phonemic_you_are_singing() : m.phonemic_ready()}</span>
					<strong class="title" dir="auto">{entry?.song.title ?? m.phonemic_waiting_song()}</strong>
					<span class="muted mic"><Mic size={16} color="var(--good)" aria-hidden="true" />{m.phonemic_whose_mic({ name })}</span>
				</section>

				<section class="pitch" aria-label={m.phonemic_your_pitch()}>
					<span class="now-tag">{m.phonemic_now()}</span>
					{#each notes as n (n.index)}
						<div class="note" class:hit={n.look === 'hit'} class:miss={n.look === 'miss' || n.look === 'past'} style="left:{n.x * 100}%;width:{n.w * 100}%;top:{n.y * 100}%"></div>
					{/each}
					<div class="playhead" style:left="{(view.before / (view.before + view.after)) * 100}%"></div>
					{#if dotY !== null}<div class="dot-y" style:left="{(view.before / (view.before + view.after)) * 100}%" style:transform="translateY({dotY * 100}%)"><div class="dot"></div></div>{/if}
					<div class="foot">
						<span class:good={reading?.inTune}>{reading ? meterWords(reading.word) : (!entry ? m.phonemic_notes_when_song() : melody ? m.phonemic_sing_along() : m.phonemic_notes_when_prepared())}</span>
						{#if myScore}<span class="muted">{m.phonemic_score({ score: formatDecimal(myScore.total, 1) })}</span>{/if}
					</div>
				</section>

				<section class="level" aria-label={m.phonemic_level_label()}>
					<span>{m.phonemic_level()}</span>
					<div class="bars">{#each levels as l, i (i)}<div style:height="{Math.max(8, l * 100)}%" class:loud={l > 0.85}></div>{/each}</div>
					<span>{levelWord}</span>
				</section>

				<p class="muted small">{m.phonemic_hold_tip()}</p>

				<div class="row">
					<button class="btn ghost" onclick={() => (step = 'check')}>{m.phonemic_check_again()}</button>
					<button class="btn" onclick={turnOff}>{m.phonemic_stop()}</button>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	/* The whole screen under 640px; from 640px a box in the middle over the dimmed page (Trevor, 2026-12-07). */
	.cover {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: flex;
		background: var(--bg);
	}
	.sheet {
		flex: 1;
		overflow-y: auto;
		padding: 20px 18px 24px;
		background: var(--bg);
		display: flex;
		flex-direction: column;
	}
	@media (min-width: 640px) {
		.cover {
			padding: 24px;
			background: var(--scrim);
		}
		.sheet {
			flex: 0 1 560px;
			margin: auto;
			max-height: 100%;
			padding: 22px 24px 24px;
			border: 1px solid var(--border-strong);
			border-radius: 22px;
			background: var(--surface);
		}
	}
	.alert {
		margin: 0 auto 12px;
		max-width: 32rem;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--warn-bg);
		color: var(--gold);
	}
	.col {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 16px;
		max-width: 32rem;
		width: 100%;
		margin: 0 auto;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 30px;
		line-height: 1.1;
	}
	.muted {
		color: var(--muted);
		line-height: 1.5;
		margin: 0;
	}
	.small {
		font-size: 14px;
	}
	.center {
		text-align: center;
		margin: 0;
		font-size: 18px;
	}
	.grow {
		flex: 1;
	}
	.eyebrow {
		font-size: 13px;
		letter-spacing: 0.14em;
		color: var(--muted);
		font-weight: 700;
	}
	.eyebrow.pink {
		color: var(--pink);
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 16px;
		border-radius: 16px;
		background: var(--surface-2);
		border: 1px solid var(--border);
	}
	.beeps {
		display: flex;
		justify-content: center;
		gap: 16px;
		padding: 20px 0;
	}
	.beep {
		width: 58px;
		height: 58px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		border: 2px solid var(--border-strong);
		color: var(--bg);
	}
	.beep.on {
		background: var(--good);
		border-color: var(--good);
	}
	.big {
		min-height: 52px;
		font-size: 17px;
	}
	.tapper {
		min-height: 160px;
		font-size: 22px;
	}
	.singing {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 16px;
		border-radius: 18px;
		background: var(--hero);
		border: 1px solid var(--border-strong);
	}
	.title {
		font-family: var(--font-display);
		font-size: 24px;
	}
	.mic {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 15px;
	}
	.pitch {
		position: relative;
		flex: 1;
		min-height: 260px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--border);
		overflow: hidden;
	}
	.now-tag {
		position: absolute;
		left: 14px;
		top: 12px;
		font-size: 14px;
		color: var(--muted);
	}
	.note {
		position: absolute;
		height: 18px;
		margin-top: -9px;
		border-radius: 9px;
		background: rgba(255, 255, 255, 0.85);
	}
	.note.hit {
		background: var(--blue);
	}
	.note.miss {
		background: rgba(201, 188, 227, 0.3);
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--pink);
	}
	.dot {
		position: absolute;
		width: 30px;
		height: 30px;
		margin: -15px 0 0 -14px;
		border-radius: 50%;
		background: var(--blue);
		box-shadow: 0 0 20px var(--blue);
	}
	/* The sung pitch's dot moves up and down by a transform, which needs no new layout
	   (kit/Fill.svelte). Its box is the lane's height, so a share of it is a share of the lane. */
	.dot-y {
		position: absolute;
		top: 0;
		width: 0;
		height: 100%;
		transition: transform 0.06s linear;
	}
	.foot {
		position: absolute;
		left: 14px;
		right: 14px;
		bottom: 14px;
		display: flex;
		justify-content: space-between;
		font-size: 15px;
	}
	.foot .good {
		color: var(--good);
		font-weight: 700;
	}
	.level {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 14px;
		color: var(--muted);
	}
	.bars {
		flex: 1;
		display: flex;
		gap: 3px;
		align-items: flex-end;
		height: 22px;
	}
	.bars div {
		flex: 1;
		border-radius: 2px;
		background: var(--good);
	}
	.bars div.loud {
		background: var(--gold);
	}
	.row {
		display: flex;
		gap: 10px;
	}
	.row .btn {
		flex: 1;
		min-height: 48px;
	}
</style>
