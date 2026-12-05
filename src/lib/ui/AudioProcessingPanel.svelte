<script lang="ts">
	// Admin's "Audio processing" section, drawn as plumbing (approved mockup page "Audio processing
	// as plumbing", Trevor 2026-12-05: "more like looking at plumbing";
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). The song comes in at the top, Remove the
	// vocals splits it into one colored pipe per part, and each step taps the pipes it works on,
	// with its switch beside it. A step that is off goes grey and dashed; with vocal removal off
	// every pipe below it does. Which step taps which part is in src/lib/core/prep/flow.ts. Each
	// step can still be switched off (Trevor, 2026-12-03). Settings live on the room
	// (/api/prep/settings).
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import { AudioWaveform, Check, Download, Gauge, Music, Sparkles, Split } from '#lib/ui/icons.ts';
	import Drum from '@lucide/svelte/icons/drum';
	import LetterText from '@lucide/svelte/icons/letter-text';
	import { DEFAULT_PREP_SETTINGS, type PrepSettings } from '#lib/core/prep/prep.ts';
	import { FLOW_PARTS, FLOW_STEPS, flowState, vocalsSplitAfter, type FlowPart, type FlowStepId } from '#lib/core/prep/flow.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Component } from 'svelte';

	let { hostKey }: { hostKey: string } = $props();

	const WORDS: Record<FlowStepId, { title: () => string; on: () => string; off?: () => string; icon: Component }> = {
		backing: { title: m.audioproc_backing, on: m.audioproc_backing_on, off: m.audioproc_backing_off, icon: Split },
		melody: { title: m.audioproc_melody, on: m.audioproc_melody_on, off: m.audioproc_melody_off, icon: Music },
		lyrics: { title: m.audioproc_lyrics, on: m.audioproc_lyrics_on, off: m.audioproc_lyrics_off, icon: LetterText },
		visuals: { title: m.audioproc_visuals, on: m.audioproc_visuals_on, off: m.audioproc_visuals_off, icon: Sparkles },
		beats: { title: m.audioproc_beats, on: m.audioproc_beats_on, off: m.audioproc_beats_off, icon: Drum },
		loudness: { title: m.audioproc_loudness, on: m.audioproc_loudness_note, icon: Gauge }
	};
	const PART_NAMES: Record<FlowPart, () => string> = {
		vocals: m.admin_mix_vocals,
		drums: m.admin_mix_drums,
		bass: m.admin_mix_bass,
		guitar: m.admin_mix_guitar,
		piano: m.admin_mix_piano,
		other: m.admin_mix_other_short
	};

	let settings = $state<PrepSettings>({ ...DEFAULT_PREP_SETTINGS });
	let error = $state<string | null>(null);
	let busy = $state(false);

	$effect(() => {
		void load();
	});

	async function load() {
		try {
			const response = await fetch('/api/prep/settings');
			if (response.ok) settings = { ...DEFAULT_PREP_SETTINGS, ...((await response.json()) as Partial<PrepSettings>) };
		} catch {
			error = m.common_server_unreachable();
		}
	}

	async function toggle(key: keyof PrepSettings) {
		const before = settings;
		settings = { ...settings, [key]: !settings[key] };
		busy = true;
		error = null;
		try {
			const response = await fetch('/api/prep/settings', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ [key]: settings[key] })
			});
			if (!response.ok) throw new Error(String(response.status));
			settings = { ...DEFAULT_PREP_SETTINGS, ...((await response.json()) as Partial<PrepSettings>) };
		} catch {
			settings = before;
			error = m.common_did_not_work();
		} finally {
			busy = false;
		}
	}

	// ---- The pipes. Wide, they stand apart with each part named; narrow (a phone), they run close
	// together down the left edge and a legend names them.
	let width = $state(0);
	const wide = $derived(width >= 600);
	const geometry = $derived(wide ? { gap: 40, pipe: 6, pad: 22, jump: 9, joint: 12 } : { gap: 6, pipe: 3, pad: 10, jump: 3, joint: 5 });
	const pipesWidth = $derived(geometry.pad * 2 + geometry.gap * (FLOW_PARTS.length - 1));
	const x = (index: number) => geometry.pad + index * geometry.gap;
	const flowing = $derived(settings.separation);

	/** The pieces of a tap line from its first pipe to the step's box, with arches over pipes it does not take from. */
	function tapPieces(taps: readonly FlowPart[]): { lines: { from: number; to: number | null }[]; arches: number[]; joints: number[] } {
		const first = FLOW_PARTS.indexOf(taps[0]);
		const lines: { from: number; to: number | null }[] = [];
		const arches: number[] = [];
		const joints: number[] = [];
		let from = x(first);
		for (let index = first; index < FLOW_PARTS.length; index++) {
			if (taps.includes(FLOW_PARTS[index])) {
				joints.push(x(index));
				continue;
			}
			lines.push({ from, to: x(index) - geometry.jump });
			arches.push(x(index));
			from = x(index) + geometry.jump;
		}
		lines.push({ from, to: null });
		return { lines, arches, joints };
	}
</script>

{#snippet pipes(split: 'none' | 'below' | 'all')}
	{#each FLOW_PARTS as part, index (part)}
		{#if part === 'vocals' && split !== 'none'}
			{#if split === 'below'}<span class="pipe" class:off={!flowing} style:left="{x(index) - geometry.pipe / 2}px" style:width="{geometry.pipe}px" style:bottom="50%" style:--color="var(--part-vocals)"></span>{/if}
			<span class="pipe twin" style:left="{x(index) - geometry.pipe}px" style:width="{geometry.pipe / 2}px" style:top={split === 'below' ? '50%' : '0'} style:--color="var(--part-vocals)"></span>
			<span class="pipe twin" style:left="{x(index) + geometry.pipe / 2}px" style:width="{geometry.pipe / 2}px" style:top={split === 'below' ? '50%' : '0'} style:--color="var(--part-backing)"></span>
		{:else}
			<span class="pipe" class:off={!flowing} style:left="{x(index) - geometry.pipe / 2}px" style:width="{geometry.pipe}px" style:--color="var(--part-{part})"></span>
		{/if}
	{/each}
{/snippet}

<section class="card audio" aria-labelledby="audioproc-title" bind:clientWidth={width}>
	<CardTitle id="audioproc-title" icon={AudioWaveform}>{m.audioproc_title()}</CardTitle>
	<p class="note">{m.audioproc_note()} {m.audioproc_applies()}</p>
	<div class="legend" aria-hidden="true">
		<span><i class="swatch"></i>{m.audioproc_legend_on()}</span>
		<span><i class="swatch off"></i>{m.audioproc_legend_off()}</span>
		<span><i class="valve"></i>{m.audioproc_legend_split()}</span>
	</div>

	<div class="flow" style:--pipes="{pipesWidth}px" style:--pipe="{geometry.pipe}px" style:--joint="{geometry.joint}px">
		<div class="box fixed source">
			<span class="tile"><Download size={18} aria-hidden="true" /></span>
			<span class="words"><strong>{m.audioproc_source()}</strong><span class="note">{m.audioproc_source_note()}</span></span>
		</div>
		<div class="link" aria-hidden="true"><span class="pipe" style:left="{x(0) - geometry.pipe / 2}px" style:width="{geometry.pipe}px" style:--color="var(--part-vocals)"></span></div>

		<div class="box main" class:on={settings.separation}>
			<span class="tile"><Split size={18} aria-hidden="true" /></span>
			<span class="words">
				<strong id="audioproc-separation">{m.audioproc_separation()}</strong>
				<span class="note">{settings.separation ? m.audioproc_separation_on() : m.audioproc_separation_off()}</span>
			</span>
			<Switch checked={settings.separation} labelledby="audioproc-separation" disabled={busy} onclick={() => toggle('separation')} />
		</div>

		<!-- The manifold: the song splits into one pipe per part. -->
		<div class="manifold" class:named={wide} aria-hidden="true">
			<span class="pipe" class:off={!flowing} style:left="{x(0) - geometry.pipe / 2}px" style:width="{geometry.pipe}px" style:top="0" style:bottom="auto" style:height="{geometry.pipe}px" style:--color="var(--part-vocals)"></span>
			<span class="bar" class:off={!flowing} style:left="{x(0) - geometry.pipe / 2}px" style:width="{x(FLOW_PARTS.length - 1) - x(0) + geometry.pipe}px" style:height="{geometry.pipe}px"></span>
			{#each FLOW_PARTS as part, index (part)}
				<span class="pipe" class:off={!flowing} style:left="{x(index) - geometry.pipe / 2}px" style:width="{geometry.pipe}px" style:--color="var(--part-{part})"></span>
				{#if wide}<span class="partname" style:left="{x(index)}px" style:--color="var(--part-{part})">{PART_NAMES[part]()}</span>{/if}
			{/each}
		</div>
		<div class="partlist" class:named={wide}>
			{#if !wide}
				{#each FLOW_PARTS as part (part)}<span style:--color="var(--part-{part})"><i></i>{PART_NAMES[part]()}</span>{/each}
			{/if}
		</div>

		{#each FLOW_STEPS as step (step.id)}
			{@const state = flowState(step, settings)}
			{@const words = WORDS[step.id]}
			{@const tap = tapPieces(step.taps)}
			{@const split = vocalsSplitAfter(step.id, settings) ? (step.splits ? 'below' : 'all') : 'none'}
			<div class="pipes" aria-hidden="true">
				{@render pipes(split)}
				<span class="tap {state}">
					{#each tap.lines as line, index (index)}
						<span class="line" style:left="{line.from}px" style:right={line.to === null ? '0' : null} style:width={line.to === null ? null : `${line.to - line.from}px`}></span>
					{/each}
					{#each tap.arches as at (at)}
						<span class="arch" style:left="{at - geometry.jump}px" style:width="{geometry.jump * 2}px" style:height="{geometry.jump}px"></span>
					{/each}
				</span>
				{#each tap.joints as at (at)}
					{#if step.splits}<span class="valve {state}" style:left="{at}px"></span>
					{:else}<span class="joint {state}" style:left="{at}px"></span>{/if}
				{/each}
			</div>
			<div class="box step {state}" class:narrow={!wide}>
				<span class="tile"><words.icon size={18} aria-hidden="true" /></span>
				<span class="words">
					<strong id="audioproc-{step.id}">{words.title()}</strong>
					{#if state === 'blocked'}<span class="needs">{m.audioproc_needs_separation()}</span>
					{:else}<span class="note">{state === 'off' && words.off ? words.off() : words.on()}</span>{/if}
				</span>
				{#if step.setting}
					{@const key = step.setting}
					<Switch checked={state === 'on'} labelledby="audioproc-{step.id}" disabled={busy || state === 'blocked'} onclick={() => toggle(key)} />
				{/if}
			</div>
		{/each}

		<div class="pipes end" aria-hidden="true">{@render pipes(settings.separation && settings.backing ? 'all' : 'none')}</div>
		<div></div>
		<div class="box ready">
			<Check size={18} aria-hidden="true" />
			<strong>{m.audioproc_ready()}</strong>
		</div>
	</div>

	{#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
	.audio {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.needs {
		color: var(--gold);
		font-size: var(--text-note);
	}
	.error {
		margin: 0;
		color: var(--danger);
		font-size: 0.9rem;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1.1rem;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.legend span {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.swatch {
		width: 1.6rem;
		height: 5px;
		border-radius: 3px;
		background: var(--accent);
	}
	.swatch.off {
		background: repeating-linear-gradient(90deg, var(--pipe-off) 0 4px, transparent 4px 8px);
	}
	.legend .valve {
		position: relative;
		top: auto;
		transform: none;
	}

	/* Two columns: the pipes on the left, each step's box on the right. Rows touch, so the pipes run on. */
	.flow {
		display: grid;
		grid-template-columns: var(--pipes) minmax(0, 1fr);
		align-items: stretch;
	}
	.source,
	.main,
	.ready {
		grid-column: 1 / -1;
		max-width: 28rem;
	}
	.link {
		grid-column: 1 / -1;
		position: relative;
		height: 1rem;
	}
	.manifold {
		position: relative;
		min-height: 1.25rem;
	}
	.manifold.named {
		min-height: 2.4rem;
	}
	.partlist {
		display: flex;
		flex-wrap: wrap;
		align-content: flex-end;
		gap: 0.1rem 0.7rem;
		padding: 0.6rem 0 0.2rem 0.5rem;
		font-size: var(--text-small);
		font-weight: 700;
	}
	.partlist span {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--color);
	}
	.partlist i {
		width: 0.55rem;
		height: 0.55rem;
		border-radius: 50%;
		background: var(--color);
	}
	.partname {
		position: absolute;
		bottom: 0.2rem;
		transform: translateX(-50%);
		padding: 0 0.2rem;
		background: var(--surface);
		color: var(--color);
		font-size: 0.75rem;
		font-weight: 700;
		white-space: nowrap;
		z-index: 2;
	}
	.pipes {
		position: relative;
		min-height: 1rem;
	}
	.pipes.end {
		height: 1.25rem;
	}
	.pipe,
	.bar {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: 3px;
		background: var(--color);
	}
	.bar {
		bottom: auto;
		background: var(--part-vocals);
	}
	.pipe.twin {
		bottom: 0;
	}
	/* Pipes run on from row to row, so only their very ends are round. */
	.pipes .pipe {
		border-radius: 0;
	}
	.pipes.end .pipe {
		border-radius: 0 0 3px 3px;
	}
	.pipe.off,
	.bar.off {
		background: repeating-linear-gradient(180deg, var(--pipe-off) 0 5px, transparent 5px 11px);
	}
	.bar.off {
		background: repeating-linear-gradient(90deg, var(--pipe-off) 0 5px, transparent 5px 11px);
	}

	/* A tap: from the first pipe it takes from to the step's box, jumping over the pipes it doesn't. */
	.tap {
		position: absolute;
		inset: 0;
		z-index: 1;
		--tap: var(--accent);
	}
	.tap.fixed {
		--tap: var(--faint);
	}
	.tap .line {
		position: absolute;
		top: calc(50% - var(--pipe) / 2);
		height: var(--pipe);
		border-radius: 3px;
		background: var(--tap);
	}
	.tap .arch {
		position: absolute;
		bottom: calc(50% - var(--pipe) / 2);
		box-sizing: border-box;
		border: var(--pipe) solid var(--tap);
		border-bottom: none;
		border-radius: 999px 999px 0 0;
	}
	.tap.off .line,
	.tap.blocked .line {
		background: repeating-linear-gradient(90deg, var(--pipe-off) 0 5px, transparent 5px 11px);
	}
	.tap.off .arch,
	.tap.blocked .arch {
		border-color: var(--pipe-off);
		border-style: dashed;
	}
	.joint,
	.valve {
		position: absolute;
		top: 50%;
		width: var(--joint);
		height: var(--joint);
		transform: translate(-50%, -50%);
		box-sizing: border-box;
		border-radius: 50%;
		background: var(--surface);
		border: max(2px, calc(var(--pipe) / 2)) solid var(--accent);
		z-index: 2;
	}
	.joint.fixed {
		border-color: var(--faint);
	}
	.joint.off,
	.joint.blocked {
		border-color: var(--pipe-off);
	}
	/* A valve: the part splits in two here. */
	.valve {
		width: calc(var(--joint) * 1.8);
		height: calc(var(--joint) * 1.8);
		border: none;
		background: var(--accent);
	}
	.valve::after {
		content: '';
		position: absolute;
		inset: 42% 22%;
		border-radius: 2px;
		background: var(--accent-ink);
	}
	.valve.off,
	.valve.blocked {
		background: var(--pipe-off);
	}
	.valve.off::after,
	.valve.blocked::after {
		transform: rotate(90deg);
	}
	.legend .valve {
		width: 1.1rem;
		height: 1.1rem;
	}

	.box {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
		padding: 0.65rem 0.8rem;
		border-radius: var(--radius);
		background: var(--surface-3);
		border: 1px solid var(--border);
	}
	.step {
		margin-block: 0.45rem;
	}
	.box.main.on {
		border-color: var(--accent);
	}
	.box.off,
	.box.blocked {
		opacity: 0.6;
	}
	.box.fixed {
		background: transparent;
		border-style: dashed;
	}
	.box.source {
		background: var(--surface-3);
		border-style: solid;
	}
	.words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.tile {
		flex: none;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: 0.6rem;
		display: grid;
		place-items: center;
		background: var(--accent-soft);
		color: var(--pink);
	}
	/* On a narrow screen the words need the room more than the icon does. */
	.box.narrow .tile {
		display: none;
	}
	.box.ready {
		background: var(--good-bg);
		border-color: transparent;
		color: var(--good-text);
	}
</style>
