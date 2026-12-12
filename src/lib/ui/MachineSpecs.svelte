<script lang="ts">
	// A rented machine's download and upload speed, cores and memory, as its listing gives them
	// (approved mockup https://claude.ai/artifact/TgyPuXHuDHn9c4neemf9KN; Trevor, 2026-12-12:
	// "showcase ... the upload/download speeds of the devices, cpu count, ram count"). On each row
	// of the console's Machines list and in the top bar GPU details.
	import type { MachineHardware } from '#lib/core/prep/rental-log.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import { ArrowDown, ArrowUp, Cpu, MemoryStick } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Snippet } from 'svelte';

	let { hardware, children }: { hardware: MachineHardware; children?: Snippet } = $props();

	const number = (value: number) => formatDecimal(value, Number.isInteger(value) ? 0 : 1);
</script>

<div class="specs">
	{#if hardware.downMbps > 0}
		<span title={m.gpu_hw_down({ mbps: number(hardware.downMbps) })}>
			<ArrowDown size={16} aria-hidden="true" /><span aria-hidden="true">{m.gpu_hw_mbps({ mbps: number(hardware.downMbps) })}</span>
			<span class="visually-hidden">{m.gpu_hw_down({ mbps: number(hardware.downMbps) })}</span>
		</span>
	{/if}
	{#if hardware.upMbps > 0}
		<span title={m.gpu_hw_up({ mbps: number(hardware.upMbps) })}>
			<ArrowUp size={16} aria-hidden="true" /><span aria-hidden="true">{m.gpu_hw_mbps({ mbps: number(hardware.upMbps) })}</span>
			<span class="visually-hidden">{m.gpu_hw_up({ mbps: number(hardware.upMbps) })}</span>
		</span>
	{/if}
	{#if hardware.cores}
		<span><Cpu size={16} aria-hidden="true" />{m.gpu_hw_cores({ count: hardware.cores, cores: number(hardware.cores) })}</span>
	{/if}
	{#if hardware.ramGb}
		<span title={m.gpu_hw_ram_label({ gb: number(hardware.ramGb) })}>
			<MemoryStick size={16} aria-hidden="true" /><span aria-hidden="true">{m.gpu_hw_ram({ gb: number(hardware.ramGb) })}</span>
			<span class="visually-hidden">{m.gpu_hw_ram_label({ gb: number(hardware.ramGb) })}</span>
		</span>
	{/if}
	{@render children?.()}
</div>

<style>
	.specs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		font-size: var(--text-note);
		color: var(--text-soft);
		font-variant-numeric: tabular-nums;
	}
	.specs > :global(span) {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}
	.specs :global(svg) {
		flex: none;
		color: var(--faint);
	}
</style>
