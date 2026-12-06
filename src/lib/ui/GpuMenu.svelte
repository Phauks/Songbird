<script lang="ts">
	// The rented GPU's button in the host screen's top bar and its details (approved mockup,
	// Trevor 2026-12-05, "looks good": https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD, boards
	// ChipStates, Main and HostPhone). Trevor (2026-12-05): "We need to better show on both second
	// screen and primary screen status of GPU." One state at a time (src/lib/core/prep/gpu-button.ts),
	// in words for screen readers; colors change only when the state changes, and nothing blinks.
	// The details open under the button on wide screens and as a panel at the bottom on narrow
	// ones, as RoomMenu.svelte does. Signing in has no details: the button opens Rented GPU.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { gpuFeed } from '#lib/client/gpu-status.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { stageWords, uptimeWords } from '#lib/client/gpu-words.ts';
	import { gpuCauseWords } from '#lib/client/alert-words.ts';
	import { formatDecimal, formatDollars } from '#lib/client/language.svelte.ts';
	import { prepLine } from '#lib/client/words.ts';
	import { gpuButton, speedVs3060, type GpuButtonState } from '#lib/core/prep/gpu-button.ts';
	import { leading } from '#lib/core/prep/rental-log.ts';
	import { preparing } from '#lib/core/prep/prep-track.ts';
	import PrepTrack from '#lib/ui/PrepTrack.svelte';
	import { ChevronDown, ChevronUp, CircleAlert, Cpu, ExternalLink, RotateCw, Terminal, CircleStop, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, hostKey }: { room: RoomConnection | null; hostKey: string } = $props();

	/** Songs listed with their bars in the details; the rest are counted. */
	const SHOWN_SONGS = 3;

	let root = $state<HTMLElement | null>(null);
	let open = $state(false);
	let busy = $state(false);
	const panelId = $props.id();

	$effect(() => gpuFeed.follow(hostKey));

	const status = $derived(gpuFeed.status);
	/** The room's clock, kept ticking between the GPU's updates. */
	const roomNow = $derived(room?.now ?? Date.now());
	const queue = $derived(room?.state?.queue ?? []);
	const preps = $derived(queue.map((entry) => room?.prep[entry.song.id]));
	const button = $derived(status ? gpuButton(status, preps, roomNow) : null);
	/** Songs still to be made ready, in queue order. */
	const pending = $derived(
		queue.flatMap((entry) => {
			const prep = room?.prep[entry.song.id];
			return prep && prep.step !== 'ready' && prep.step !== 'failed' ? [{ entry, prep }] : [];
		})
	);
	const onGpu = $derived(pending.filter(({ prep }) => preparing(prep) && !prep.detail?.inLine).slice(0, SHOWN_SONGS));
	const inLine = $derived(pending.length - onGpu.length);

	/** The start-up's clock: both times are the room's clock. */
	const startClock = $derived.by(() => {
		const rental = status?.rental;
		if (!rental) return '';
		const seconds = Math.max(0, Math.floor((roomNow - rental.since) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	});
	const lead = $derived(status?.rental ? leading(status.rental.machines) : null);
	const machine = $derived(status?.machine);
	const speed = $derived(speedVs3060(machine?.gpu ?? lead?.gpu));
	const provider = $derived(status?.providers[0]);

	const STATE_WORDS: Record<GpuButtonState, () => string> = {
		'sign-in': m.gpu_button_sign_in,
		off: m.gpu_state_off,
		starting: m.gpu_state_starting,
		switching: m.gpu_state_switching,
		working: m.gpu_state_working,
		ready: m.gpu_state_ready,
		problem: m.gpu_state_problem
	};

	/**
	 * The button's words: wide and narrow (on narrow screens only the number or the clock). The
	 * start-up clock is its own part, in a box of fixed width, so the button never changes size as
	 * it ticks (Trevor, 2026-12-05: "gpu button constantly reflows as timer changes").
	 */
	const words = $derived.by(() => {
		if (!button) return { wide: '', narrow: '' };
		switch (button.state) {
			case 'sign-in':
				return { wide: m.gpu_button_sign_in(), narrow: '' };
			case 'off':
				return { wide: m.gpu_button_off(), narrow: '' };
			case 'starting':
				return { wide: m.gpu_button_starting(), narrow: '' };
			case 'switching':
				return { wide: m.gpu_button_switching(), narrow: '' };
			case 'working':
				return { wide: m.gpu_button_working({ count: button.songs }), narrow: String(button.songs) };
			case 'ready':
				return { wide: m.gpu_button_ready(), narrow: '' };
			case 'problem':
				return { wide: m.gpu_button_problem(), narrow: '' };
		}
	});

	function press() {
		if (button?.state === 'sign-in') void hostPlace.reveal('rentedGpu');
		else {
			open = !open;
			// The details show the credit left: read it again now.
			if (open) void gpuFeed.refresh(true);
		}
	}

	function activity() {
		open = false;
		void hostPlace.reveal('rentedGpu');
	}

	async function post(path: string) {
		if (!hostKey || busy) return;
		busy = true;
		try {
			const response = await fetch(path, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: '{}'
			});
			gpuFeed.accept(await response.json().catch(() => null));
		} catch {
			// The next status shows what happened.
		} finally {
			busy = false;
			void gpuFeed.refresh();
		}
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && open) open = false;
	}}
/>

{#if button && hostKey}
	<div class="gpumenu" bind:this={root}>
		<button
			class="chip {button.state}"
			aria-expanded={button.state === 'sign-in' ? undefined : open}
			aria-controls={button.state === 'sign-in' ? undefined : panelId}
			aria-haspopup={button.state === 'sign-in' ? undefined : 'dialog'}
			aria-label={m.gpu_button_label({ state: words.wide })}
			onclick={press}
		>
			{#if button.state === 'switching'}
				<RotateCw size={18} aria-hidden="true" />
			{:else if button.state === 'problem'}
				<CircleAlert size={18} aria-hidden="true" />
			{:else}
				<Cpu size={18} aria-hidden="true" />
			{/if}
			<span class="wide" aria-hidden="true">{words.wide}</span>
			{#if button.state === 'starting'}<span class="clock" aria-hidden="true">{startClock}</span>{/if}
			{#if words.narrow}<span class="narrow" aria-hidden="true">{words.narrow}</span>{/if}
			{#if button.lowCredit !== null}<span class="credit" aria-hidden="true">{formatDollars(button.lowCredit)}</span>{/if}
			{#if button.state === 'starting' || button.state === 'switching'}
				<span class="fill" style:width="{button.startShare * 100}%" aria-hidden="true"></span>
			{/if}
			{#if button.state !== 'sign-in'}
				{#if open}<ChevronUp size={16} aria-hidden="true" />{:else}<ChevronDown size={16} aria-hidden="true" />{/if}
			{/if}
		</button>
		{#if button.lowCredit !== null}<span class="sr">{m.gpu_details_credit_low()}</span>{/if}

		{#if open && status}
			<div class="scrim" aria-hidden="true"></div>
			<div class="panel" id={panelId} role="dialog" aria-label={m.gpu_title()}>
				<button class="btn ghost icon shut" aria-label={m.common_close()} onclick={() => (open = false)}><X size={20} aria-hidden="true" /></button>
				<div class="head">
					<Cpu size={22} aria-hidden="true" />
					<div class="name">
						<b>{machine?.gpu ?? lead?.gpu ?? m.gpu_title()}</b>
						{#if machine?.place ?? lead?.place}
							<span>{[machine?.place ?? lead?.place, speed === null ? null : m.gpu_details_speed({ times: formatDecimal(speed, 1) })].filter(Boolean).join(' · ')}</span>
						{/if}
					</div>
					<span class="pill {button.state}">{STATE_WORDS[button.state]()}</span>
				</div>

				{#if machine || status.account?.balance !== undefined}
					<div class="facts">
						{#if machine}
							<div><span>{m.gpu_details_on_for()}</span><b>{uptimeWords(roomNow - machine.startedAt)}</b></div>
							<div><span>{m.gpu_details_per_hour()}</span><b>{formatDollars(machine.dollarsPerHour)}</b></div>
						{/if}
						{#if status.account?.balance !== undefined}
							<div class:low={button.lowCredit !== null}>
								<span>{button.lowCredit === null ? m.gpu_details_credit() : m.gpu_details_credit_low()}</span><b>{formatDollars(status.account.balance)}</b>
							</div>
						{/if}
					</div>
				{/if}

				{#if button.lowCredit !== null && provider?.creditPage}
					<a class="btn addcredit" href={provider.creditPage} target="_blank" rel="noopener noreferrer">
						<ExternalLink size={16} aria-hidden="true" />{m.gpu_details_add_credit()}
					</a>
				{/if}

				{#if (button.state === 'starting' || button.state === 'switching') && lead}
					<p class="line">{stageWords(lead.stage, lead.percent)}</p>
				{/if}

				{#if button.state === 'problem' && status.problem}
					<p class="line problem">{gpuCauseWords(status.problem.code)}</p>
					<button class="btn" onclick={activity}>{m.gpu_details_open()}</button>
				{/if}

				<div class="songs">
					<span class="label">{m.gpu_details_songs()}</span>
					{#each onGpu as { entry, prep } (entry.id)}
						<div class="song">
							<div class="row"><b dir="auto">{entry.song.title}</b><span>{prepLine(prep, roomNow)}</span></div>
							<PrepTrack {prep} title={entry.song.title} />
						</div>
					{:else}
						{#if !inLine}<span class="none">{m.gpu_details_no_songs()}</span>{/if}
					{/each}
					{#if inLine > 0}<span class="none">{m.gpu_details_in_line({ count: inLine })}</span>{/if}
				</div>

				<div class="actions">
					{#if button.state === 'working' || button.state === 'starting' || button.state === 'ready'}
						<button class="btn swap" disabled={busy} onclick={() => post('/api/prep/swap')}><RotateCw size={16} aria-hidden="true" />{m.gpu_details_switch()}</button>
					{/if}
					<button class="btn" onclick={activity}><Terminal size={16} aria-hidden="true" />{m.gpu_details_activity()}</button>
					{#if status.phase === 'starting' || status.phase === 'ready'}
						<button class="btn" disabled={busy} onclick={() => post('/api/gpu/stop')}><CircleStop size={16} aria-hidden="true" />{m.gpu_details_stop()}</button>
					{/if}
				</div>
			</div>
		{/if}
	</div>
{/if}

<style>
	.gpumenu {
		position: relative;
		display: flex;
	}
	.chip {
		position: relative;
		overflow: hidden;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 0 14px;
		border: 2px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--muted);
		font: inherit;
		font-weight: 700;
		white-space: nowrap;
		cursor: pointer;
	}
	.chip.sign-in,
	.chip.off {
		color: var(--muted);
	}
	.chip.starting,
	.chip.switching {
		background: var(--warn-bg);
		border-color: var(--gold);
		color: var(--gold);
	}
	.chip.working {
		background: var(--info-bg);
		border-color: var(--blue);
		color: var(--info);
	}
	.chip.ready {
		background: var(--good-bg);
		border-color: var(--good);
		color: var(--good);
	}
	.chip.problem {
		background: var(--bad-bg);
		border-color: var(--danger);
		color: var(--bad-text);
	}
	.chip[aria-expanded='true'] {
		box-shadow: 0 0 0 2px var(--accent);
	}
	.narrow {
		display: none;
	}
	/* Numbers keep one width: "m:ss" up to "10:00" fits a fixed box, and counts use even digits. */
	.chip {
		font-variant-numeric: tabular-nums;
	}
	.clock {
		display: inline-block;
		width: 5ch;
		text-align: end;
	}
	.narrow {
		min-width: 2ch;
		text-align: center;
	}
	.credit {
		padding: 2px 8px;
		border-radius: var(--radius-pill);
		background: var(--warn-bg);
		color: var(--gold);
		font-size: var(--text-small);
	}
	.fill {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 3px;
		background: var(--gold);
		transition: width 0.5s linear;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.scrim,
	.shut {
		display: none;
	}
	.panel {
		position: absolute;
		top: calc(100% + 8px);
		inset-inline-end: 0;
		z-index: 30;
		width: min(420px, calc(100vw - 2rem));
		max-height: calc(100dvh - 7rem);
		overflow-y: auto;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-card);
		background: var(--surface);
		box-shadow: 0 18px 48px var(--scrim);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--pink);
	}
	.name {
		flex: 1;
		min-width: 0;
		color: var(--text);
	}
	.name b {
		display: block;
		font-size: 1.05rem;
	}
	.name span {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.pill {
		padding: 4px 10px;
		border-radius: var(--radius-pill);
		font-size: var(--text-small);
		font-weight: 700;
		background: var(--surface-3);
		color: var(--muted);
	}
	.pill.working {
		background: var(--info-bg);
		color: var(--info);
	}
	.pill.ready {
		background: var(--good-bg);
		color: var(--good);
	}
	.pill.starting,
	.pill.switching {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.pill.problem {
		background: var(--bad-bg);
		color: var(--bad-text);
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
		grid-auto-flow: column;
		gap: 8px;
	}
	.facts div {
		padding: 10px;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.facts div.low {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.facts span {
		display: block;
		font-size: var(--text-small);
		color: var(--muted);
	}
	.facts .low span {
		color: var(--gold);
	}
	.addcredit {
		align-self: flex-start;
		border-color: var(--gold);
		background: var(--warn-bg);
		color: var(--gold);
		font-weight: 700;
	}
	.line {
		margin: 0;
		color: var(--muted);
	}
	.line:empty {
		display: none;
	}
	.line.problem {
		color: var(--bad-text);
	}
	.songs {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.label {
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--muted);
	}
	.song {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.row {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.9rem;
	}
	.row b {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row span {
		flex: none;
		color: var(--muted);
	}
	.none {
		font-size: 0.9rem;
		color: var(--muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.actions .btn {
		border-radius: var(--radius-pill);
		font-weight: 700;
	}
	.actions .swap {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	@media (prefers-reduced-motion: reduce) {
		.fill {
			transition: none;
		}
	}
	@media (max-width: 899px) {
		.chip {
			min-height: var(--tap);
			padding: 0 10px;
			gap: 6px;
		}
		.chip .wide {
			display: none;
		}
		.chip .narrow {
			display: inline-block;
		}
		.scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 29;
			background: var(--scrim);
		}
		.panel {
			position: fixed;
			top: auto;
			bottom: 0;
			inset-inline: 0;
			width: auto;
			max-height: 88dvh;
			padding: 16px 16px 24px;
			border-radius: var(--radius-card) var(--radius-card) 0 0;
		}
		.shut {
			display: inline-flex;
			position: absolute;
			top: 12px;
			inset-inline-end: 12px;
			border: none;
		}
		.head {
			padding-inline-end: 44px;
		}
	}
</style>
