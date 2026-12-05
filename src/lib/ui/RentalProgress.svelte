<script lang="ts">
	// The rented GPU's start-up, from the approved mockup "Rented GPU start-up progress"
	// (https://claude.ai/artifact/Tv72Mk5FCAb2ssiUDKwRu9; Trevor, 2026-12-04: "a console you can
	// scroll ... would be cleaner", built on his OK at 23:37 UTC): a short summary of the machine
	// closest to ready, then a console of what happened, newest at the bottom. The room keeps the
	// events (src/lib/core/prep/rental-log.ts); the words are in src/lib/client/gpu-words.ts.
	import Copy from '@lucide/svelte/icons/copy';
	import Check from '@lucide/svelte/icons/check';
	import CircleStop from '@lucide/svelte/icons/circle-stop';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { leading, startClock, START_STAGES, type RentalStatus } from '#lib/core/prep/rental-log.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { rentalEventWords, stageWords, uptimeWords } from '#lib/client/gpu-words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		rental,
		receivedAt,
		starting,
		onlyCountries,
		busy,
		onretry,
		onstop
	}: {
		rental: RentalStatus;
		/** This device's clock when the status came, to keep the elapsed time ticking between updates. */
		receivedAt: number;
		/** Machines are starting; otherwise only the console of the last start is shown. */
		starting: boolean;
		onlyCountries: boolean;
		busy: boolean;
		onretry: () => void;
		onstop: () => void;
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
	const since = $derived(rental.events[0]?.at ?? rental.since);

	const lead = $derived(leading(rental.machines));
	const progress = $derived(lead ? ((lead.index - 1 + (lead.stage === 'bundle' && lead.percent !== undefined ? lead.percent / 100 : 0)) / (START_STAGES.length - 1)) * 100 : 0);

	const colorOf = $derived.by(() => {
		const order = new Map<string, string>();
		for (const event of rental.events) if ('machine' in event && !order.has(event.machine)) order.set(event.machine, COLORS[order.size % COLORS.length]!);
		return order;
	});

	const lines = $derived(
		rental.events.map((event, i) => ({
			key: `${event.at}-${i}`,
			time: startClock(event.at - since),
			gpu: 'machine' in event ? event.gpu : null,
			color: 'machine' in event ? colorOf.get(event.machine) : undefined,
			text: rentalEventWords(event, onlyCountries),
			bad: event.code === 'dropped' || event.code === 'rent-failed' || event.code === 'none-found'
		}))
	);

	let copied = $state(false);
	async function copy() {
		const text = lines.map((line) => `${line.time}  ${line.gpu ? `${line.gpu} · ` : ''}${line.text}`).join('\n');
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
	{#if starting}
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

	<div class="console-head">
		<span class="label" id="gpu-console">{m.gpu_console()}</span>
		{#if starting}<span class="live"><i></i>{m.gpu_console_live()}</span>{/if}
		<button class="btn" onclick={copy}>
			{#if copied}<Check size={16} aria-hidden="true" />{m.gpu_console_copied()}{:else}<Copy size={16} aria-hidden="true" />{m.gpu_console_copy()}{/if}
		</button>
	</div>
	<!-- column-reverse keeps the newest line in view as lines arrive. -->
	<div class="console" role="log" aria-labelledby="gpu-console">
		<ol>
			{#each lines as line (line.key)}
				<li class:bad={line.bad}>
					<span class="time">{line.time}</span>
					<span>{#if line.gpu}<strong style:color={line.color}>{line.gpu}</strong> {/if}{line.text}</span>
				</li>
			{/each}
		</ol>
	</div>
	<p class="note">{m.gpu_console_note()}</p>

	{#if starting}
		<div class="actions">
			<button class="btn" disabled={busy} onclick={onretry}><RefreshCw size={18} aria-hidden="true" />{m.gpu_try_other()}</button>
			<button class="btn" disabled={busy} onclick={onstop}><CircleStop size={18} aria-hidden="true" />{m.common_cancel()}</button>
		</div>
	{/if}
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
	.console-head {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-top: 0.25rem;
	}
	.label {
		flex: 1;
		font-family: var(--font-display);
		font-weight: 700;
	}
	.live {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.live i {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--good);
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
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
