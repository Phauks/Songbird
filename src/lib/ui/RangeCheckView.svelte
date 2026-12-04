<script lang="ts">
	// The optional range check, from the approved Range check mockup (Trevor, 2026-12-03). Pitch
	// is found on this phone (mic-input.ts); only the lowest and highest held notes are sent.
	import { onDestroy, onMount } from 'svelte';
	import { MicInput } from '#lib/client/mic-input.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { RangeCheck } from '#lib/core/suggest/range-check.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ChevronLeft } from '#lib/ui/icons.ts';
	import MicIcon from '@lucide/svelte/icons/mic';
	import { noteName } from '#lib/ui/suggest-format.ts';

	let { onclose, ondone }: { onclose: () => void; ondone: (lowest: number, highest: number) => void } = $props();

	let step = $state<1 | 2>(1);
	let lowest = $state<number | null>(null);
	let held = $state<number | null>(null);
	let current = $state<number | null>(null);
	let progress = $state(0);
	let failed = $state(false);
	let check = new RangeCheck();
	const mic = new MicInput({ micId: 'range-check' });

	onMount(async () => {
		try {
			await mic.start((frames) => {
				check.push(frames.map((f) => ({ time: f.time, midi: f.midi })));
				held = step === 1 ? check.lowest : check.highest;
				current = check.current;
				progress = check.progress;
			});
		} catch {
			failed = true;
		}
	});
	onDestroy(() => mic.stop());

	function again() {
		check = new RangeCheck();
		held = null;
		current = null;
		progress = 0;
	}

	function next() {
		if (held === null) return;
		if (step === 1) {
			lowest = held;
			step = 2;
			again();
		} else {
			const low = Math.min(lowest ?? held, held);
			const high = Math.max(lowest ?? held, held);
			ondone(low, high);
		}
	}
</script>

<div class="check">
	<header>
		<button class="btn icon ghost" onclick={onclose} aria-label={m.suggest_back()}><ChevronLeft size={20} aria-hidden="true" /></button>
		<h2>{m.suggest_range_title()}</h2>
		<span class="optional">{m.suggest_range_optional()}</span>
	</header>

	<p class="intro">{m.suggest_range_intro()}</p>
	<div class="steps" role="img" aria-label={m.suggest_range_step({ step })}>
		<span class="on"></span>
		<span class:on={step === 2}></span>
	</div>

	<section class="card">
		<span class="eyebrow">{step === 1 ? m.suggest_range_low_eyebrow() : m.suggest_range_high_eyebrow()}</span>
		<h3>{step === 1 ? m.suggest_range_low_task() : m.suggest_range_high_task()}</h3>
		<div class="note">
			<span class="big">{held !== null ? noteName(held) : current !== null ? noteName(current) : '·'}</span>
			<span class="small">
				{held !== null ? (step === 1 ? m.suggest_range_lowest_so_far() : m.suggest_range_highest_so_far()) : m.suggest_range_hearing()}
			</span>
		</div>
		<div class="meter" role="img" aria-label={m.suggest_range_hold_label({ percent: formatPercent(progress) })}>
			<div style="inline-size: {Math.round(progress * 100)}%"></div>
		</div>
		<span class="small">{m.suggest_range_hold()}</span>
		{#if failed}
			<span class="problem" role="status">{m.suggest_range_mic_failed()}</span>
		{:else}
			<span class="privacy"><MicIcon size={16} aria-hidden="true" />{m.suggest_range_privacy()}</span>
		{/if}
	</section>

	<div class="actions">
		<button class="btn primary" disabled={held === null} onclick={next}>
			{step === 1 ? m.suggest_range_low_next() : m.suggest_range_high_done()}
		</button>
		<div class="two">
			<button class="btn" onclick={again}>{m.common_try_again()}</button>
			<button class="btn" onclick={onclose}>{m.suggest_range_skip()}</button>
		</div>
	</div>
</div>

<style>
	.check {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 20px;
	}
	.optional {
		margin-inline-start: auto;
		font-size: 13px;
		color: var(--muted);
	}
	.intro {
		margin: 0;
		font-size: 15px;
		line-height: 1.4;
	}
	.steps {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 6px;
	}
	.steps span {
		height: 6px;
		border-radius: 3px;
		background: var(--border);
	}
	.steps span.on {
		background: var(--accent);
	}
	.card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		text-align: center;
	}
	.card .eyebrow {
		color: var(--gold);
	}
	h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 22px;
	}
	.note {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
	}
	.big {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 64px;
		line-height: 1;
	}
	.small {
		font-size: 13px;
		color: var(--muted);
	}
	.meter {
		inline-size: 100%;
		height: 12px;
		border-radius: 6px;
		background: var(--bg);
		overflow: hidden;
	}
	.meter div {
		height: 100%;
		border-radius: 6px;
		background: var(--accent);
	}
	.privacy {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: var(--good-text);
	}
	.problem {
		font-size: 13px;
		color: var(--danger);
	}
	.actions {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 14px;
		border-top: 1px solid var(--surface-3);
	}
	.actions .primary {
		min-height: 52px;
		font-size: 16px;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
</style>
