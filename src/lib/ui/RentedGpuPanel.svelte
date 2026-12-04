<script lang="ts">
	// Admin's "Rented GPU" card, from the approved mockup (Trevor, 2026-12-04, "Approve and build
	// it"; project files songbird/screens/rented-gpu/admin-rented-gpu.png). Off by default: when on,
	// songs are separated on a machine rented by the hour (docs/rented-gpu.md). The rules are in
	// src/lib/core/rented-gpu.ts and the room server's side is box/gpu-api.ts. The key is sent once
	// to be kept in the keychain and never comes back.
	import Cpu from '@lucide/svelte/icons/cpu';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import CircleStop from '@lucide/svelte/icons/circle-stop';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Play from '@lucide/svelte/icons/play';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import {
		budgetShare,
		gpuCardState,
		stepGpuLimit,
		type GpuLimit,
		type RentedGpuSettings,
		type RentedGpuStatus
	} from '#lib/core/rented-gpu.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { clockTime, gpuProblemWords, hoursWords, machineWords, stopWords, uptimeWords } from '#lib/client/gpu-words.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	let status = $state<RentedGpuStatus | null>(null);
	let failed = $state(false);
	let busy = $state(false);
	let keyText = $state('');
	let keyBad = $state(false);
	let now = $state(Date.now());

	async function call(path: string, method = 'GET', body?: unknown): Promise<Response | null> {
		if (!hostKey) return null;
		try {
			const response = await fetch(path, {
				method,
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			// A failed keychain save still answers with the status, which carries the problem.
			if (response.ok || response.status === 500) {
				const answer = (await response.json().catch(() => null)) as RentedGpuStatus | null;
				if (answer?.settings) status = answer;
			}
			failed = !response.ok && response.status !== 400;
			return response;
		} catch {
			failed = true;
			return null;
		}
	}

	$effect(() => {
		void call('/api/gpu');
		// The machine starts, stops and spends in the background; keep the card close to the truth.
		const poll = setInterval(() => void call('/api/gpu'), 10_000);
		const clock = setInterval(() => (now = Date.now()), 30_000);
		return () => {
			clearInterval(poll);
			clearInterval(clock);
		};
	});

	async function act(path: string, method = 'POST', body?: unknown) {
		busy = true;
		await call(path, method, body);
		busy = false;
		now = Date.now();
	}

	function set(change: Partial<RentedGpuSettings>) {
		void act('/api/gpu/settings', 'POST', change);
	}

	async function saveKey() {
		const key = keyText.trim();
		if (!key) return;
		busy = true;
		const response = await call('/api/gpu/key', 'POST', { key });
		busy = false;
		keyBad = response?.status === 400;
		if (response?.ok) keyText = '';
	}

	const s = $derived(status?.settings);
	const provider = $derived(status?.providers.find((p) => p.id === s?.provider) ?? status?.providers[0]);
	const providerName = $derived(provider?.name ?? '');
	const view = $derived(status ? gpuCardState(status) : 'off');
	const machine = $derived(status?.machine);
	const machineName = $derived(machineWords(machine));
	/** A problem worth showing: the budget has its own box, and a missing key its own field. */
	const problem = $derived(
		status?.problem && status.problem.code !== 'budget' && !(status.problem.code === 'no-key' && !status.keySaved)
			? gpuProblemWords(status.problem.code, providerName)
			: null
	);

	type Limit = { key: GpuLimit; title: () => string; value: (v: number) => string };
	const LIMITS: Limit[] = [
		{ key: 'maxDollarsPerHour', title: m.gpu_limit_price, value: (v) => formatDollars(v) },
		{ key: 'nightBudget', title: m.gpu_limit_budget, value: (v) => formatDollars(v) },
		{ key: 'maxHours', title: m.gpu_limit_hours, value: (v) => hoursWords(v) },
		{ key: 'idleMinutes', title: m.gpu_limit_idle, value: (v) => m.gpu_minutes_value({ minutes: v }) }
	];

	function raiseBudget() {
		if (!s || !status) return;
		set({ nightBudget: stepGpuLimit('nightBudget', Math.max(s.nightBudget, status.spentTonight), 1) });
	}
</script>

{#snippet tonight(spent: number, budget: number)}
	<span class="note">{m.gpu_tonight({ spent: formatDollars(spent), budget: formatDollars(budget) })}</span>
	<div
		class="meter"
		role="progressbar"
		aria-label={m.gpu_tonight_label()}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={Math.round(budgetShare(spent, budget) * 100)}
	>
		<i style:width="{budgetShare(spent, budget) * 100}%"></i>
	</div>
{/snippet}

<section class="card gpu" aria-labelledby="gpu-title">
	<CardTitle id="gpu-title" icon={Cpu}>{m.gpu_title()}</CardTitle>

	{#if failed && !status}
		<p class="note" role="alert">{m.common_server_unreachable()}</p>
	{:else if status && s}
		{#if !s.on}<p class="note">{m.gpu_note()}</p>{/if}

		<div class="row">
			<div class="text">
				<strong id="gpu-use">{m.gpu_use_title()}</strong>
				{#if status.keySaved}
					<span class="note">
						{m.gpu_key_saved({ provider: providerName })} ·
						<button class="inline" disabled={busy} onclick={() => act('/api/gpu/key', 'DELETE')}>{m.gpu_forget_key()}</button>
					</span>
				{:else if !s.on}
					<span class="note">{m.gpu_use_off()}</span>
				{/if}
			</div>
			<Switch checked={s.on} labelledby="gpu-use" disabled={busy} onclick={() => set({ on: !s.on })} />
		</div>

		{#if !status.keySaved}
			<div class="row setup">
				<label class="between">
					<strong>{m.gpu_rent_from()}</strong>
					<select value={s.provider} disabled={busy} onchange={(event) => set({ provider: event.currentTarget.value })}>
						{#each status.providers as option (option.id)}
							<option value={option.id}>{option.name}</option>
						{/each}
					</select>
				</label>
				<label class="field-label" for="gpu-key">{m.gpu_key_label({ provider: providerName })}</label>
				<div class="field">
					<input
						id="gpu-key"
						type="password"
						autocomplete="off"
						spellcheck="false"
						placeholder={m.gpu_key_placeholder()}
						bind:value={keyText}
						{@attach typing({ onenter: () => void saveKey() })}
					/>
					<button class="btn" disabled={busy || !keyText.trim()} onclick={saveKey}>
						<KeyRound size={18} aria-hidden="true" />{m.gpu_key_save()}
					</button>
				</div>
				{#if keyBad}<span class="warn" role="alert">{m.gpu_key_bad({ provider: providerName })}</span>
				{:else if s.on}<span class="warn">{m.gpu_problem_no_key({ provider: providerName })}</span>{/if}
				{#if provider}
					<a class="link" href={provider.keyPage} target="_blank" rel="noreferrer">
						<ExternalLink size={16} aria-hidden="true" />{m.gpu_make_key({ provider: providerName })}
					</a>
				{/if}
			</div>
			<p class="foot">{m.gpu_key_foot({ provider: providerName })}</p>
		{/if}

		{#if s.on && status.keySaved}
			<div class="status" aria-live="polite">
				{#if view === 'starting'}
					<div class="head"><span class="dot wait"></span>{machineName ? m.gpu_starting_on({ machine: machineName }) : m.gpu_starting()}</div>
					<span class="note">
						{s.fallbackToLocal ? m.gpu_starting_note_local({ minutes: s.startWaitMinutes }) : m.gpu_starting_note_only()}
					</span>
					<div class="actions">
						<button class="btn" disabled={busy} onclick={() => act('/api/gpu/stop')}>
							<CircleStop size={18} aria-hidden="true" />{m.common_cancel()}
						</button>
					</div>
				{:else if view === 'running' && machine}
					<div class="head"><span class="dot"></span>{machineName ? m.gpu_running_on({ machine: machineName }) : m.gpu_running()}</div>
					<span class="note">
						{m.gpu_running_line({
							price: formatDollars(machine.dollarsPerHour, 3),
							uptime: uptimeWords(now - (machine.readyAt ?? machine.startedAt)),
							count: machine.songs
						})}
					</span>
					{@render tonight(status.spentTonight, s.nightBudget)}
					<div class="actions">
						<button class="btn" disabled={busy} onclick={() => act('/api/gpu/stop')}>
							<CircleStop size={18} aria-hidden="true" />{m.gpu_stop_now()}
						</button>
					</div>
				{:else if view === 'budget-used'}
					<div class="head">
						<span class="dot off"></span>{status.lastStop ? m.gpu_stopped_at({ time: clockTime(status.lastStop.at) }) : m.gpu_not_running()}
					</div>
					<span class="warn">
						{s.fallbackToLocal
							? m.gpu_budget_used_local({ budget: formatDollars(s.nightBudget) })
							: m.gpu_budget_used_only({ budget: formatDollars(s.nightBudget) })}
					</span>
					{@render tonight(status.spentTonight, s.nightBudget)}
					<div class="actions">
						<button class="btn" disabled={busy} onclick={raiseBudget}><Plus size={18} aria-hidden="true" />{m.gpu_raise_budget()}</button>
					</div>
				{:else}
					<div class="head"><span class="dot off"></span>{m.gpu_not_running()}</div>
					{#if problem}<span class="warn">{problem}</span>{/if}
					<span class="note">
						{#if status.lastStop}{stopWords(status.lastStop, s)} {m.gpu_next_song()}{:else}{m.gpu_not_started()}{/if}
					</span>
					{#if status.spentTonight > 0}{@render tonight(status.spentTonight, s.nightBudget)}{/if}
					<div class="actions">
						<button class="btn primary" disabled={busy} onclick={() => act('/api/gpu/start')}>
							<Play size={18} aria-hidden="true" />{m.gpu_start_now()}
						</button>
					</div>
				{/if}
			</div>
		{/if}

		{#if s.on}
			<h3 class="sec">{m.gpu_limits()}</h3>
			{#each LIMITS as limit (limit.key)}
				<div class="limit">
					<span class="text" id="gpu-{limit.key}">{limit.title()}</span>
					<div class="stepper" role="group" aria-labelledby="gpu-{limit.key}">
						<button
							aria-label={m.gpu_less({ name: limit.title() })}
							disabled={busy}
							onclick={() => set({ [limit.key]: stepGpuLimit(limit.key, s[limit.key], -1) })}
						>
							<Minus size={18} aria-hidden="true" />
						</button>
						<output aria-live="polite">{limit.value(s[limit.key])}</output>
						<button
							aria-label={m.gpu_more({ name: limit.title() })}
							disabled={busy}
							onclick={() => set({ [limit.key]: stepGpuLimit(limit.key, s[limit.key], 1) })}
						>
							<Plus size={18} aria-hidden="true" />
						</button>
					</div>
				</div>
			{/each}

			<div class="row">
				<div class="text">
					<strong id="gpu-fallback">{m.gpu_fallback_title()}</strong>
					<span class="note">
						{s.fallbackToLocal ? m.gpu_fallback_on({ minutes: s.startWaitMinutes }) : m.gpu_fallback_off()}
					</span>
				</div>
				<Switch checked={s.fallbackToLocal} labelledby="gpu-fallback" disabled={busy} onclick={() => set({ fallbackToLocal: !s.fallbackToLocal })} />
			</div>
			<p class="foot">{m.gpu_limits_foot()}</p>
		{/if}

		{#if failed}<p class="note" role="alert">{m.common_did_not_work()}</p>{/if}
	{/if}
</section>

<style>
	.gpu {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	.row.setup {
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.warn {
		color: var(--gold);
		font-size: var(--text-note);
	}
	.inline {
		min-height: var(--tap);
		padding: 0;
		border: none;
		background: none;
		color: var(--text-soft);
		text-decoration: underline;
		font: inherit;
	}
	.between {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	select {
		min-height: var(--tap);
		min-width: 9rem;
		padding: 0 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
		color: var(--text);
	}
	.field-label {
		font-weight: 700;
	}
	.field {
		display: flex;
		gap: 0.5rem;
	}
	.field input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
		color: var(--text);
	}
	.btn {
		font-weight: 700;
		white-space: nowrap;
	}
	.link {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: var(--tap);
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.status {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 700;
	}
	.dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--good);
	}
	.dot.wait {
		background: var(--gold);
	}
	.dot.off {
		background: var(--faint);
	}
	.meter {
		height: 8px;
		border-radius: 4px;
		background: var(--surface-3);
		overflow: hidden;
	}
	.meter i {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.25rem;
	}
	.sec {
		margin: 0.25rem 0 0;
		font-family: var(--font-display);
		font-size: 0.95rem;
		color: var(--text-soft);
	}
	.limit {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.stepper {
		display: flex;
		align-items: center;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		overflow: hidden;
	}
	.stepper button {
		display: grid;
		place-items: center;
		width: var(--tap);
		height: var(--tap);
		border: none;
		background: var(--surface-3);
	}
	.stepper output {
		min-width: 5rem;
		text-align: center;
		font-weight: 700;
		white-space: nowrap;
	}
	.foot {
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text-soft);
		font-size: var(--text-note);
	}
</style>
