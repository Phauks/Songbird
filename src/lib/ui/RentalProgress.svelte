<script lang="ts">
	// The rented GPU's console, from the approved mockup "Rented GPU start-up progress"
	// (https://claude.ai/artifact/Tv72Mk5FCAb2ssiUDKwRu9; Trevor, 2026-12-04: "a console you can
	// scroll ... would be cleaner", built on his OK at 23:37 UTC): while machines start, a short
	// summary of the one closest to ready; then a console of what happened, each line timed from
	// the start. It keeps going while the machine works (Trevor, 2026-12-05: "keep the console open
	// to show the activity it is doing while working"), folded until something goes wrong. Every
	// action sits in one row under it, Copy included (Trevor, 2026-12-05: "unify its buttons").
	// The room keeps the events (src/lib/core/prep/rental-log.ts); the words are in
	// src/lib/client/gpu-words.ts. Download saves every line the room keeps, as words and as data
	// with each machine's hardware and each song's timings (Trevor, 2026-12-05: "I want to be able
	// to export it for our analysis", "a snapshot of the hardware of the device").
	import type { Snippet } from 'svelte';
	import Copy from '@lucide/svelte/icons/copy';
	import Check from '@lucide/svelte/icons/check';
	import Download from '@lucide/svelte/icons/download';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import GpuMachineRows from '#lib/ui/GpuMachineRows.svelte';
	import { badEvent, leading, machineRows, startClock, START_STAGES, type RentalEvent, type RentalStatus } from '#lib/core/prep/rental-log.ts';
	import type { RentedGpuStatus } from '#lib/core/prep/rented-gpu.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { rentalEventWords, stageWords, uptimeWords } from '#lib/client/gpu-words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		rental,
		receivedAt,
		mode,
		onlyCountries,
		hostKey,
		working = null,
		busy = false,
		onreplace,
		actions
	}: {
		rental: RentalStatus;
		/** For Download, which asks the room for every line it keeps. */
		hostKey: string;
		/** This device's clock when the status came, to keep the elapsed time ticking between updates. */
		receivedAt: number;
		/** `starting`: the summary and an open, live console; `working`: the machine is at work and
		 * the console is live but folded; `stopped`: the console of the last run, open. */
		mode: 'starting' | 'working' | 'stopped';
		onlyCountries: boolean;
		/** The machine at work, for the Machines list; only while one is. */
		working?: RentedGpuStatus['machine'] | null;
		busy?: boolean;
		/** Replace on one machine's row; without it the list is not shown. */
		onreplace?: (machine: string) => void;
		/** The card's buttons for this state; Copy follows them in the same row. */
		actions?: Snippet;
	} = $props();

	/** Each machine keeps one color in the console, in the order they were rented. */
	const COLORS = ['var(--pink)', 'var(--info)', 'var(--gold)', 'var(--good-text)', 'var(--rose)', 'var(--pink-soft)'];

	let now = $state(Date.now());
	$effect(() => {
		const tick = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(tick);
	});
	/** The room's clock now: its time at the last update, plus the time since on this device. */
	const roomNow = $derived(rental.now + (now - receivedAt));
	/** The start: its search, or the oldest line kept when that has scrolled away. */
	const since = $derived(Math.min(rental.since, rental.events[0]?.at ?? rental.since));
	const live = $derived(mode !== 'stopped');

	const lead = $derived(leading(rental.machines));
	const progress = $derived(lead ? ((lead.index - 1 + (lead.stage === 'bundle' && lead.percent !== undefined ? lead.percent / 100 : 0)) / (START_STAGES.length - 1)) * 100 : 0);

	const colorOf = $derived.by(() => {
		const order = new Map<string, string>();
		for (const event of rental.events) if ('machine' in event && event.machine && !order.has(event.machine)) order.set(event.machine, COLORS[order.size % COLORS.length]!);
		return order;
	});

	const rows = $derived(onreplace ? machineRows(rental, mode === 'working' ? working : null) : []);

	const lines = $derived(
		rental.events.map((event, i) => ({
			key: `${event.at}-${i}`,
			time: `+${startClock(event.at - since)}`,
			gpu: 'gpu' in event && 'machine' in event ? (event.gpu ?? null) : null,
			color: 'machine' in event && event.machine ? colorOf.get(event.machine) : undefined,
			text: rentalEventWords(event, onlyCountries),
			bad: badEvent(event)
		}))
	);

	// Open while starting and after a stop; folded while the machine works, until a line says
	// something went wrong.
	// svelte-ignore state_referenced_locally
	let open = $state(mode !== 'working');
	// svelte-ignore state_referenced_locally
	let badSeen = lines.filter((line) => line.bad).length;
	$effect(() => {
		const bad = lines.filter((line) => line.bad).length;
		if (bad > badSeen) open = true;
		badSeen = bad;
	});
	$effect(() => {
		if (mode !== 'working') open = true;
	});

	/** Every line the room keeps, as words and as data; the lines on screen when the room does not answer. */
	async function download() {
		let events: RentalEvent[] = rental.events;
		try {
			const response = await fetch('/api/gpu/console', { headers: { 'x-songbird-key': hostKey } });
			if (response.ok) events = ((await response.json()) as { events: RentalEvent[] }).events;
		} catch {
			// The lines on screen.
		}
		const file = {
			kind: 'songbird-gpu-console',
			exportedAt: new Date().toISOString(),
			lines: events.map((event) => ({
				time: new Date(event.at).toISOString(),
				...('gpu' in event && event.gpu ? { gpu: event.gpu } : {}),
				text: rentalEventWords(event, onlyCountries),
				event
			}))
		};
		const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
		link.download = `songbird-gpu-console-${stamp}.json`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
	}

	let copied = $state(false);
	async function copy() {
		const text = lines.map((line) => `${line.time}  ${line.gpu ? `${line.gpu}: ` : ''}${line.text}`).join('\n');
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}
</script>

<div class="rental">
	{#if mode === 'starting'}
		<div class="summary">
			<div class="head">
				<span class="dot"></span>
				<span class="title">{m.gpu_starting()}</span>
				<span class="clock">{startClock(roomNow - since)}</span>
			</div>
			{#if lead}
				<p class="lead">{m.gpu_rental_closest({ machine: m.gpu_machine({ gpu: lead.gpu, place: lead.place }) })}</p>
			{/if}
			<div class="bar" role="progressbar" aria-label={m.gpu_rental_progress()} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
				<i style:width="{progress}%"></i>
			</div>
			<div class="facts">
				{#if lead}<span>{m.gpu_rental_step({ index: lead.index, step: stageWords(lead.stage, lead.percent) })}</span>{/if}
				{#if rental.usualSeconds !== null}<span>{m.gpu_rental_usual({ time: uptimeWords(Math.max(60_000, rental.usualSeconds * 1000)) })}</span>{/if}
				<span>{m.gpu_rental_count({ count: rental.machines.length })}</span>
				<span>{m.gpu_rental_cost({ cost: formatDollars(rental.cost, 3) })}</span>
			</div>
		</div>
	{/if}

	{#if onreplace}<GpuMachineRows {rows} {colorOf} {busy} {onreplace} />{/if}

	<Fold title={m.gpu_console()} summary={live ? m.gpu_console_live() : ''} bind:open>
		<!-- column-reverse keeps the newest line in view as lines arrive. -->
		<div class="console" role="log" aria-label={m.gpu_console()}>
			<ol>
				{#each lines as line (line.key)}
					<li class:bad={line.bad}>
						<span class="time">{line.time}</span>
						<span>{#if line.gpu}<strong style:color={line.color}>{line.gpu}</strong> {/if}{line.text}</span>
					</li>
				{/each}
			</ol>
		</div>
	</Fold>

	<div class="actions">
		{@render actions?.()}
		<button class="btn" onclick={copy}>
			{#if copied}<Check size={18} aria-hidden="true" />{m.gpu_console_copied()}{:else}<Copy size={18} aria-hidden="true" />{m.gpu_console_copy()}{/if}
		</button>
		<button class="btn" onclick={download}>
			<Download size={18} aria-hidden="true" />{m.gpu_console_download()}
		</button>
	</div>
</div>

<style>
	.rental {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.summary {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 700;
	}
	.title {
		flex: 1;
	}
	.dot {
		width: 0.6rem;
		height: 0.6rem;
		border-radius: 50%;
		background: var(--gold);
	}
	.clock,
	.time {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.lead {
		margin: 0;
	}
	.bar {
		height: 0.6rem;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		background: var(--accent);
		transition: width 0.4s;
	}
	@media (prefers-reduced-motion: reduce) {
		.bar i {
			transition: none;
		}
	}
	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.console {
		display: flex;
		flex-direction: column-reverse;
		height: 16rem;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg-stage);
	}
	.console ol {
		margin: 0;
		padding: 0.75rem 0.9rem;
		list-style: none;
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.35rem 0.75rem;
		font-family: var(--font-mono);
		font-size: var(--text-small);
		line-height: 1.45;
		color: var(--text-soft);
	}
	.console li {
		display: contents;
	}
	.console .time {
		color: var(--faint);
	}
	.console strong {
		margin-inline-end: 1ch;
	}
	.console li.bad span:last-child {
		color: var(--bad-text);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
