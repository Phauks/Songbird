<script lang="ts">
	// While the song on stage waits for its stems (src/lib/core/prep/prep.ts holdForPrep): progress, or
	// gentle words if it could not be made ready. The host sees why on the admin screen.
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import { prepLine } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { prep }: { prep: SongPrep | undefined } = $props();
</script>

<section class="preparing" aria-label={m.stage_getting_ready()}>
	{#if prep?.step === 'failed'}
		<span class="line">{m.stage_prep_failed()}</span>
	{:else}
		<div class="bar"><div style:width="{Math.round((prep?.progress ?? 0) * 100)}%"></div></div>
		<span class="line">{prepLine(prep)}</span>
		<span class="hint">{m.stage_prep_hint()}</span>
	{/if}
</section>

<style>
	.preparing {
		display: flex;
		flex-direction: column;
		gap: 16px;
		max-width: 900px;
		padding: 24px 0;
	}
	.bar {
		flex: none;
		height: 12px;
		border-radius: 6px;
		background: var(--surface-3);
	}
	.bar div {
		height: 12px;
		border-radius: 6px;
		background: var(--blue);
		transition: width 0.25s linear;
	}
	.line {
		font-size: 30px;
		color: var(--text-soft);
	}
	.hint {
		font-size: 24px;
		color: var(--muted);
	}
</style>
