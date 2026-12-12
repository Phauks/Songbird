<script lang="ts">
	// The Machines list in the Rented GPU card, above the console (approved mockup, Trevor
	// 2026-12-12: "looks good.", https://claude.ai/artifact/TgyPuXHuDHn9c4neemf9KN). One row a
	// machine, in its console colour: its card, place and step, its speeds, cores, memory and
	// price, and Replace (Trevor, 2026-12-12: "individually punt a gpu"). Which rows show is
	// src/lib/core/prep/rental-log.ts machineRows; the room does the replacing (POST /api/gpu/replace).
	import type { MachineRow } from '#lib/core/prep/rental-log.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { stageWords } from '#lib/client/gpu-words.ts';
	import MachineSpecs from '#lib/ui/MachineSpecs.svelte';
	import { RefreshCw } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		rows,
		colorOf,
		busy,
		onreplace
	}: {
		rows: MachineRow[];
		/** Each machine's colour in the console, by id. */
		colorOf: ReadonlyMap<string, string>;
		busy: boolean;
		onreplace: (machine: string) => void;
	} = $props();

	function stepWords(row: MachineRow): string {
		if (row.state === 'working') return m.gpu_state_ready();
		if (row.state === 'gone') return m.gpu_machine_gone();
		return row.stage && row.index ? m.gpu_rental_step({ index: row.index, step: stageWords(row.stage, row.percent) }) : m.gpu_state_starting();
	}
</script>

{#if rows.length}
	<div class="list">
		<span class="label">{m.gpu_machines()}</span>
		<ul>
			{#each rows as row (row.id)}
				{@const name = row.place ? m.gpu_machine({ gpu: row.gpu, place: row.place }) : row.gpu}
				<li class:gone={row.state === 'gone'} style:--c={colorOf.get(row.id) ?? 'var(--pink)'}>
					<div class="top">
						<b>{row.gpu}</b>
						{#if row.place}<span class="place">{row.place}</span>{/if}
						<span class="pill {row.state}">{stepWords(row)}</span>
					</div>
					{#if row.hardware}
						<MachineSpecs hardware={row.hardware}>
							<span class="price">{m.gpu_machine_price({ price: formatDollars(row.dollarsPerHour, 3) })}</span>
						</MachineSpecs>
					{:else}
						<span class="price">{m.gpu_machine_price({ price: formatDollars(row.dollarsPerHour, 3) })}</span>
					{/if}
					{#if row.state !== 'gone'}
						<button class="btn replace" disabled={busy} aria-label={m.gpu_machine_replace_label({ machine: name })} onclick={() => onreplace(row.id)}>
							<RefreshCw size={18} aria-hidden="true" /><span class="word">{m.gpu_machine_replace()}</span>
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	.list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--muted);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 6px 12px;
		padding: 12px;
		border-radius: var(--radius);
		border-inline-start: 4px solid var(--c);
		background: var(--surface-2);
	}
	li.gone {
		opacity: 0.5;
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		min-width: 0;
	}
	.top b {
		color: var(--c);
	}
	.place {
		font-size: var(--text-note);
		color: var(--muted);
	}
	.pill {
		padding: 2px 9px;
		border-radius: var(--radius-pill);
		font-size: var(--text-small);
		font-weight: 700;
		background: var(--surface-3);
		color: var(--muted);
	}
	.pill.starting {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.pill.working {
		background: var(--good-bg);
		color: var(--good);
	}
	.price {
		font-size: var(--text-note);
		color: var(--muted);
	}
	li > :global(:not(.replace)) {
		grid-column: 1;
	}
	.replace {
		grid-column: 2;
		grid-row: 1 / span 2;
		border-radius: var(--radius-pill);
		font-weight: 700;
	}
	/* Narrow screens: the button keeps its icon and its 44px target. */
	@media (max-width: 599px) {
		.replace {
			width: var(--tap);
			padding: 0;
			justify-content: center;
		}
		.replace .word {
			display: none;
		}
	}
</style>
