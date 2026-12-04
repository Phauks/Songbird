<script lang="ts">
	// Device check, from the approved mockup (Trevor, 2026-12-04): what this computer has, what
	// Songbird can do on it and how long things take. Opened from Help; covers it and closes with
	// Back or Escape. Every row comes from a check module (src/lib/core/checks/), so a new check
	// shows up here without changes to this file beyond its words (device-check-words.ts).
	import { onMount } from 'svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { runChecks, type CheckArea, type CheckResult, type DeviceCheckStatus, type Verdict } from '#lib/core/checks/device-check.ts';
	import { deviceCheckStatus, exportDeviceCheck, runDeviceChecks, saveScreenResults, stopDeviceChecks } from '#lib/client/device-check.ts';
	import { checkDetail, checkName, checkTime, duration, size, verdictWord } from '#lib/client/device-check-words.ts';
	import { timeOfDay } from '#lib/client/problems.ts';
	import { SCREEN_CHECKS } from './screen-checks.ts';
	import {
		ChevronLeft,
		CircleCheck,
		CircleDashed,
		CircleX,
		Clock,
		Cloud,
		Cpu,
		FileDown,
		Gauge,
		HardDrive,
		Laptop,
		ListChecks,
		LoaderCircle,
		MemoryStick,
		MicVocal,
		Monitor,
		Play,
		Plus,
		Square
	} from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey, onclose }: { hostKey: string; onclose: () => void } = $props();

	const FULL_SONG = 'vocal-removal-full-song';

	let status = $state<DeviceCheckStatus | null>(null);
	let screenResults = $state<CheckResult[]>([]);
	let screenRunning = $state<string | null>(null);
	let screenStop: AbortController | null = null;
	let tab = $state<'all' | CheckArea>('all');
	let message = $state<{ text: string; error: boolean } | null>(null);
	let longStarted = $state<number | null>(null);
	let now = $state(Date.now());

	const running = $derived(!!status?.running || screenRunning !== null);
	const results = $derived(new Map([...(status?.results ?? []), ...screenResults].map((r) => [r.id, r])));
	const hardware = $derived(results.get('hardware'));
	const lastRun = $derived(Math.max(0, ...[...results.values()].map((r) => r.at)));

	/** Every row in the list: the room server's checks, then the screen's own. */
	const rows = $derived([
		...(status?.checks ?? []).filter((c) => c.area !== 'hardware' && c.cost !== 'long'),
		...SCREEN_CHECKS.map(({ id, area, cost }) => ({ id, area, cost }))
	]);
	const shown = $derived(tab === 'all' ? rows : rows.filter((r) => r.area === tab));
	const count = (area: CheckArea) => rows.filter((r) => r.area === area).length;
	const tabs = $derived([
		{ value: 'all' as const, label: m.device_check_tab_all({ count: rows.length }) },
		{ value: 'song-prep' as const, label: m.device_check_tab_song_prep({ count: count('song-prep') }) },
		{ value: 'stage' as const, label: m.device_check_tab_stage({ count: count('stage') }) },
		{ value: 'mics-guests' as const, label: m.device_check_tab_mics_guests({ count: count('mics-guests') }) }
	]);

	const fullSong = $derived(results.get(FULL_SONG));
	const fullSongRunning = $derived(status?.running?.current === FULL_SONG);
	const quickSeparation = $derived(results.get('vocal-removal'));

	onMount(() => {
		void refresh();
		const timer = setInterval(() => {
			now = Date.now();
			if (status?.running) void refresh();
		}, 1000);
		return () => clearInterval(timer);
	});

	async function refresh() {
		const next = await deviceCheckStatus(hostKey);
		if (next) status = next;
		if (!status?.running) longStarted = null;
	}

	function fact(code: string) {
		return hardware?.facts.find((f) => f.code === code)?.value;
	}

	function current(id: string): boolean {
		return status?.running?.current === id || screenRunning === id;
	}

	async function runQuick() {
		message = null;
		// The screen's own checks go first: run beside the computer's, they would slow each other.
		screenStop = new AbortController();
		screenRunning = SCREEN_CHECKS[0]?.id ?? null;
		const signal = screenStop.signal;
		const done = await runChecks(SCREEN_CHECKS, { platform: status?.platform ?? 'desktop', probe: noProbe, signal }, {
			onResult: (result) => {
				screenResults = [...screenResults.filter((r) => r.id !== result.id), result];
				screenRunning = SCREEN_CHECKS[SCREEN_CHECKS.findIndex((c) => c.id === result.id) + 1]?.id ?? null;
			}
		}).finally(() => (screenRunning = null));
		void saveScreenResults(hostKey, done);
		if (signal.aborted) return;
		status = (await runDeviceChecks(hostKey, 'quick')) ?? status;
	}

	async function runFullSong() {
		message = null;
		longStarted = Date.now();
		status = (await runDeviceChecks(hostKey, 'long', [FULL_SONG])) ?? status;
	}

	async function stop() {
		screenStop?.abort();
		status = (await stopDeviceChecks(hostKey)) ?? status;
	}

	async function save() {
		const ok = await exportDeviceCheck(hostKey);
		message = ok ? { text: m.device_check_saved(), error: false } : { text: m.device_check_save_failed(), error: true };
	}

	/** The screen's checks ask nothing of the computer's probe. */
	const noProbe = {
		hardware: () => Promise.reject(new Error('not on the screen')),
		setup: () => Promise.reject(new Error('not on the screen')),
		stepState: () => Promise.resolve('not-here' as const),
		timeStep: () => Promise.reject(new Error('not on the screen'))
	};

	const VERDICT_CLASS: Record<Verdict, string> = {
		ready: 'ok',
		slow: 'slow',
		cloud: 'cloud',
		'not-here': 'no',
		'not-set-up': 'wait',
		failed: 'no'
	};
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div class="device-check" role="dialog" aria-modal="true" aria-labelledby="device-check-title">
	<div class="wrap">
		<header>
			<button class="btn ghost icon" aria-label={m.device_check_back()} onclick={onclose}><ChevronLeft size={20} aria-hidden="true" /></button>
			<h1 id="device-check-title">{m.device_check_title()}</h1>
			<button class="btn ghost" onclick={save}><FileDown size={18} aria-hidden="true" />{m.device_check_save()}</button>
			{#if running}
				<button class="btn" onclick={stop}><Square size={16} aria-hidden="true" />{m.device_check_stop()}</button>
			{:else}
				<button class="btn primary" disabled={!status} onclick={runQuick}><Play size={18} aria-hidden="true" />{m.device_check_run_quick()}</button>
			{/if}
		</header>
		<p class="sub">
			{m.device_check_sub()}
			{lastRun > 0 ? m.device_check_last_run({ time: timeOfDay(lastRun) }) : m.device_check_never_run()}
		</p>
		{#if message}<p class="message" class:error={message.error} role="status">{message.text}</p>{/if}

		<div class="cols">
			<div class="side">
				<section class="card" aria-labelledby="dc-device">
					<CardTitle id="dc-device" icon={status?.platform === 'box' ? Cpu : Laptop}>
						{status?.platform === 'box' ? m.device_check_this_box() : m.device_check_this_computer()}
					</CardTitle>
					{#if hardware && hardware.verdict !== 'failed'}
						<dl class="facts">
							<dt><Cpu size={16} aria-hidden="true" />{m.device_check_fact_processor()}</dt>
							<dd>{m.device_check_processor_value({ cpu: String(fact('cpu')), count: Number(fact('cores')) })}</dd>
							<dt><MemoryStick size={16} aria-hidden="true" />{m.device_check_fact_memory()}</dt>
							<dd>
								{typeof fact('free-memory') === 'number'
									? m.device_check_memory_value({ total: size(Number(fact('memory'))), free: size(Number(fact('free-memory'))) })
									: size(Number(fact('memory')))}
							</dd>
							<dt><Monitor size={16} aria-hidden="true" />{m.device_check_fact_graphics()}</dt>
							<dd>
								{fact('gpu') ? m.device_check_graphics_value({ gpu: String(fact('gpu')), backend: String(fact('gpu-backend') ?? '') }) : m.device_check_graphics_none()}
							</dd>
							{#if typeof fact('free-disk') === 'number'}
								<dt><HardDrive size={16} aria-hidden="true" />{m.device_check_fact_free_space()}</dt>
								<dd>{size(Number(fact('free-disk')))}</dd>
							{/if}
							<dt><Laptop size={16} aria-hidden="true" />{m.device_check_fact_system()}</dt>
							<dd>{String(fact('system'))}</dd>
						</dl>
					{:else}
						<p class="note">{m.device_check_not_known()}</p>
					{/if}
				</section>

				<section class="card" aria-labelledby="dc-speed">
					<CardTitle id="dc-speed" icon={Gauge}>{m.device_check_speed_title()}</CardTitle>
					<p class="note">{m.device_check_speed_hint()}</p>
					{#if status?.checks.some((c) => c.id === FULL_SONG)}
						<div class="big-test">
							<MicVocal size={20} aria-hidden="true" />
							<div class="txt">
								<div class="n">{m.device_check_speed_full_song()}</div>
								<div class="d">
									{#if fullSongRunning}
										{m.device_check_speed_running({ time: duration((now - (longStarted ?? now)) / 1000) })}
									{:else if fullSong?.secondsPerSong !== undefined && fullSong.verdict !== 'failed'}
										{m.device_check_speed_result({ time: duration(fullSong.secondsPerSong) })}
									{:else if quickSeparation?.secondsPerSong !== undefined}
										{m.device_check_speed_full_song_detail({ time: duration(quickSeparation.secondsPerSong) })}
									{:else}
										{m.device_check_speed_full_song_detail_unknown()}
									{/if}
								</div>
							</div>
							{#if fullSongRunning}
								<button class="btn" onclick={stop}><Square size={14} aria-hidden="true" />{m.device_check_stop()}</button>
							{:else}
								<button class="btn" disabled={running} onclick={runFullSong}><Play size={14} aria-hidden="true" />{m.device_check_speed_run()}</button>
							{/if}
						</div>
					{/if}
					<div class="big-test more"><Plus size={20} aria-hidden="true" /><span class="d">{m.device_check_speed_more()}</span></div>
				</section>
			</div>

			<section class="card" aria-labelledby="dc-list">
				<CardTitle id="dc-list" icon={ListChecks}>{m.device_check_list_title()}</CardTitle>
				<p class="note">{m.device_check_list_hint()}</p>
				<Choices look="chips" label={m.device_check_tabs()} items={tabs} value={tab} onpick={(value) => (tab = value)} align="start" />
				<ul class="checks">
					{#each shown as row (row.id)}
						{@const result = results.get(row.id)}
						{@const busy = current(row.id)}
						{@const kind = busy || !result ? 'wait' : VERDICT_CLASS[result.verdict]}
						<li class="check">
							<span class="st {kind}" aria-hidden="true">
								{#if busy}<LoaderCircle size={22} class="spin" />
								{:else if !result || result.verdict === 'not-set-up'}<CircleDashed size={22} />
								{:else if result.verdict === 'ready'}<CircleCheck size={22} />
								{:else if result.verdict === 'slow'}<Clock size={22} />
								{:else if result.verdict === 'cloud'}<Cloud size={22} />
								{:else}<CircleX size={22} />{/if}
							</span>
							<div class="txt">
								<div class="n">{checkName(row.id)}</div>
								{#if result && !busy}<div class="d">{checkDetail(result)}</div>{/if}
							</div>
							<span class="time">{result && !busy ? checkTime(result) : ''}</span>
							<span class="badge {kind}">
								{busy ? m.device_check_chip_running() : result ? verdictWord(result.verdict) : m.device_check_chip_waiting()}
							</span>
						</li>
					{/each}
				</ul>
			</section>
		</div>
	</div>
</div>

<style>
	.device-check {
		position: fixed;
		inset: 0;
		z-index: 60;
		overflow-y: auto;
		background: var(--bg);
		padding: 1.5rem;
	}
	.wrap {
		max-width: 1280px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	h1 {
		margin: 0;
		flex: 1;
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.sub,
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.5;
	}
	.message {
		margin: 0;
		color: var(--good-text);
	}
	.message.error {
		color: var(--danger);
	}
	.cols {
		display: grid;
		grid-template-columns: 22rem minmax(0, 1fr);
		gap: 1.25rem;
		align-items: start;
	}
	@media (max-width: 900px) {
		.cols {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.facts {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.5rem 0.9rem;
		margin: 0;
		font-size: var(--text-note);
	}
	.facts dt {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--muted);
	}
	.facts dt :global(svg) {
		color: var(--faint);
	}
	.facts dd {
		margin: 0;
		font-weight: 700;
		text-align: end;
	}
	.big-test {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 0.85rem;
	}
	.big-test .txt {
		flex: 1;
	}
	.n {
		font-weight: 700;
	}
	.d {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.big-test.more {
		color: var(--faint);
	}
	.checks {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.check {
		display: grid;
		grid-template-columns: 1.75rem minmax(0, 1fr) auto auto;
		gap: 0.75rem;
		align-items: center;
		min-height: 3.5rem;
		padding: 0.5rem 0;
		border-top: 1px solid var(--border);
	}
	.check:first-child {
		border-top: 0;
	}
	@media (max-width: 600px) {
		.check {
			grid-template-columns: 1.5rem minmax(0, 1fr) auto;
		}
		.time {
			display: none;
		}
	}
	.time {
		color: var(--muted);
		font-size: var(--text-small);
		text-align: end;
		min-width: 7rem;
	}
	.st {
		display: grid;
		place-items: center;
	}
	.badge {
		white-space: nowrap;
		border-radius: var(--radius-pill);
		padding: 0.25rem 0.65rem;
		font-size: var(--text-small);
		font-weight: 700;
	}
	.ok {
		color: var(--good-text);
	}
	.slow {
		color: var(--gold);
	}
	.cloud {
		color: var(--info);
	}
	.no {
		color: var(--danger);
	}
	.wait {
		color: var(--faint);
	}
	.badge.ok {
		background: var(--good-bg);
	}
	.badge.slow {
		background: var(--warn-bg);
	}
	.badge.cloud {
		background: var(--info-bg);
	}
	.badge.no {
		background: var(--bad-bg);
	}
	.badge.wait {
		background: var(--surface-3);
	}
	.st :global(.spin) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.st :global(.spin) {
			animation: none;
		}
	}
</style>
