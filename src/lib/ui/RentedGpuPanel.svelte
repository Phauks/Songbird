<script lang="ts">
	// Admin's "Rented GPU" card, from the approved mockup (Trevor, 2026-12-04, "Approve and build
	// it"; project files songbird/screens/rented-gpu/admin-rented-gpu.png). Off by default: when on,
	// songs are separated on a machine rented by the hour (docs/rented-gpu.md). The rules are in
	// src/lib/core/prep/rented-gpu.ts and the room's side is relay/src/gpu.ts.
	//
	// Signing in and out follows a second approved mockup (Trevor, 2026-12-04; project files
	// songbird/screens/rented-gpu/vast-sign-in.png): each host signs in with their own account on
	// the rental site, makes a key there and pastes it; the room server checks whose account it
	// opens before keeping it in the keychain. The key never comes back to the screen.
	import Cpu from '@lucide/svelte/icons/cpu';
	import Check from '@lucide/svelte/icons/check';
	import Link from '@lucide/svelte/icons/link';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import LogIn from '@lucide/svelte/icons/log-in';
	import LogOut from '@lucide/svelte/icons/log-out';
	import UserRound from '@lucide/svelte/icons/user-round';
	import CircleStop from '@lucide/svelte/icons/circle-stop';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Play from '@lucide/svelte/icons/play';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import GpuMachineChoice from '#lib/ui/GpuMachineChoice.svelte';
	import RentalProgress from '#lib/ui/RentalProgress.svelte';
	import {
		budgetShare,
		gpuCardState,
		maskEmail,
		stepGpuLimit,
		type GpuLimit,
		type RentedGpuSettings,
		type RentedGpuStatus,
		type SignInResult
	} from '#lib/core/prep/rented-gpu.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { clockTime, gpuProblemWords, hoursWords, machineWords, stopWords, uptimeWords } from '#lib/client/gpu-words.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	let status = $state<RentedGpuStatus | null>(null);
	let failed = $state(false);
	let busy = $state(false);
	let keyText = $state('');
	let signing = $state(false);
	let signInError = $state<SignInResult | null>(null);
	/** What went wrong, in the provider's or the server's own words, for the host to look up. */
	let signInDetail = $state<string | null>(null);
	let confirmingOut = $state(false);
	let deleteOnSite = $state(false);
	/** Signed out, but the site would not delete the key. */
	let keyKept = $state(false);
	let now = $state(Date.now());
	/** This device's clock when the last status came, for the start-up console's clock. */
	let receivedAt = $state(Date.now());

	type Answer = RentedGpuStatus & { reason?: SignInResult; detail?: string; deleted?: boolean };

	/** Every answer that carries the status updates the card, errors included. */
	async function call(path: string, method = 'GET', body?: unknown): Promise<Answer | null> {
		if (!hostKey) return null;
		try {
			const response = await fetch(path, {
				method,
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const answer = (await response.json().catch(() => null)) as Answer | null;
			if (answer?.settings) {
				status = answer;
				receivedAt = Date.now();
			}
			// Signing in words its own refusals.
			failed = !response.ok && !answer?.reason;
			return answer;
		} catch {
			failed = true;
			return null;
		}
	}

	$effect(() => {
		// The machine starts, stops and spends in the background; keep the card close to the truth,
		// every 2 s while machines start and 5 s while one works, so the console stays live; else 10 s.
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			await call('/api/gpu');
			if (!stopped) timer = setTimeout(poll, status?.phase === 'starting' ? 2000 : status?.phase === 'ready' ? 5000 : 10_000);
		};
		void poll();
		const clock = setInterval(() => (now = Date.now()), 30_000);
		return () => {
			stopped = true;
			clearTimeout(timer);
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

	async function signIn() {
		const key = keyText.trim();
		if (!key || signing) return;
		signing = true;
		signInError = null;
		signInDetail = null;
		keyKept = false;
		const answer = await call('/api/gpu/key', 'POST', { key });
		signing = false;
		if (answer?.reason) {
			signInError = answer.reason;
			signInDetail = answer.detail ?? null;
		}
		else if (answer?.keySaved) keyText = '';
	}

	async function signOut() {
		const andDelete = deleteOnSite && !!status?.account?.canDeleteKey;
		busy = true;
		const answer = await call(andDelete ? '/api/gpu/key?delete=1' : '/api/gpu/key', 'DELETE');
		busy = false;
		confirmingOut = false;
		keyKept = andDelete && answer?.deleted === false;
	}

	const SIGN_IN_ERRORS: Record<Exclude<SignInResult, 'ok' | 'keychain'>, (p: { provider: string }) => string> = {
		format: m.gpu_sign_in_format,
		refused: m.gpu_sign_in_refused,
		unreachable: m.gpu_sign_in_unreachable,
		provider: m.gpu_sign_in_provider,
		failed: m.gpu_sign_in_failed
	};

	const s = $derived(status?.settings);
	const provider = $derived(status?.providers.find((p) => p.id === s?.provider) ?? status?.providers[0]);
	const providerName = $derived(provider?.name ?? '');
	const view = $derived(status ? gpuCardState(status) : 'off');
	const machine = $derived(status?.machine);
	/** The signed-in account's email, partly hidden: the host screen may be seen by others. */
	const email = $derived(status?.account?.email ? maskEmail(status.account.email) : null);
	const machineName = $derived(machineWords(machine));
	/** A problem worth showing: the budget has its own box, and the key its own place up top. */
	const problem = $derived(
		status?.problem &&
			status.problem.code !== 'budget' &&
			status.problem.code !== 'key-refused' &&
			!(status.problem.code === 'no-key' && !status.keySaved)
			? gpuProblemWords(status.problem.code, providerName)
			: null
	);

	type Limit = { key: GpuLimit; title: () => string; value: (v: number) => string };
	const LIMITS: Limit[] = [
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
		{#if status.keySaved}
			<div class="who">
				<span class="avatar"><UserRound size={18} aria-hidden="true" /></span>
				<div class="text">
					<strong>
						{#if email}<span dir="ltr">{email.slice(0, email.lastIndexOf('@'))}<wbr />{email.slice(email.lastIndexOf('@'))}</span>
						{:else}{m.gpu_signed_in({ provider: providerName })}{/if}
					</strong>
					{#if status.account?.balance !== undefined}
						<span class="note">{m.gpu_balance({ provider: providerName, balance: formatDollars(status.account.balance) })}</span>
					{/if}
				</div>
				<button
					class="btn"
					disabled={busy || confirmingOut}
					onclick={() => {
						confirmingOut = true;
						deleteOnSite = false;
					}}
				>
					<LogOut size={18} aria-hidden="true" />{m.gpu_sign_out()}
				</button>
			</div>
			{#if confirmingOut}
				<div class="confirm" role="alertdialog" aria-labelledby="gpu-out-title" aria-describedby="gpu-out-note">
					<strong id="gpu-out-title">{m.gpu_sign_out_title({ provider: providerName })}</strong>
					<span class="note" id="gpu-out-note">{m.gpu_sign_out_note()}</span>
					{#if status.account?.canDeleteKey}
						<Checkbox bind:checked={deleteOnSite} note={m.gpu_sign_out_delete_note()}>{m.gpu_sign_out_delete({ provider: providerName })}</Checkbox>
					{/if}
					<div class="actions">
						<button class="btn primary" disabled={busy} onclick={signOut}><LogOut size={18} aria-hidden="true" />{m.gpu_sign_out()}</button>
						<button class="btn" disabled={busy} onclick={() => (confirmingOut = false)}>{m.common_cancel()}</button>
					</div>
				</div>
			{:else if status.problem?.code === 'key-refused'}
				<span class="warn" role="alert">{gpuProblemWords('key-refused', providerName)}</span>
			{:else if status.account}
				<span class="ok"><Check size={16} aria-hidden="true" />{m.gpu_key_works()}</span>
			{/if}
		{/if}
		{#if keyKept && provider}
			<span class="warn" role="alert">
				{m.gpu_signed_out_kept({ provider: providerName })}
				<a href={provider.keyPage} target="_blank" rel="noreferrer">{m.gpu_open_keys({ provider: providerName })}</a>
			</span>
		{/if}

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
				{#if provider}
					<a class="btn primary" href={provider.keyPage} target="_blank" rel="noreferrer">
						<LogIn size={18} aria-hidden="true" />{m.gpu_sign_in({ provider: providerName })}
					</a>
				{/if}
				<ol class="steps">
					<li>{m.gpu_sign_in_step_site({ provider: providerName })}</li>
					<li>{m.gpu_sign_in_step_key()}</li>
					<li>{m.gpu_sign_in_step_paste()}</li>
				</ol>
				<div class="field">
					<input
						type="password"
						autocomplete="off"
						spellcheck="false"
						aria-label={m.gpu_key_paste({ provider: providerName })}
						placeholder={m.gpu_key_paste({ provider: providerName })}
						disabled={signing}
						bind:value={keyText}
						{@attach typing({ onenter: () => void signIn() })}
					/>
					<button class="btn" disabled={signing || !keyText.trim()} onclick={signIn}>
						{#if signing}<LoaderCircle class="spin" size={18} aria-hidden="true" />{m.gpu_key_checking()}
						{:else}<Link size={18} aria-hidden="true" />{m.gpu_key_connect()}{/if}
					</button>
				</div>
				{#if signInError === 'keychain'}<span class="warn" role="alert">{gpuProblemWords('keychain', providerName)}</span>
				{:else if signInError && signInError !== 'ok'}<span class="warn" role="alert">{SIGN_IN_ERRORS[signInError]({ provider: providerName })}</span>
					{#if signInDetail}<span class="detail" dir="ltr">{m.gpu_sign_in_detail({ detail: signInDetail })}</span>{/if}
				{:else}<span class="warn">{m.gpu_problem_no_key({ provider: providerName })}</span>{/if}
			</div>
			<p class="foot">{m.gpu_sign_in_foot({ provider: providerName })}</p>
		{:else}
			<p class="foot">{m.gpu_balance_foot({ provider: providerName })}</p>
		{/if}

		{#if status.keySaved}
			<div class="status" aria-live="polite">
				{#if view === 'starting' && status.rental}
					<RentalProgress rental={status.rental} {receivedAt} mode="starting" onlyCountries={s.onlyCountries}>
						{#snippet actions()}
							<button class="btn" disabled={busy} onclick={() => act('/api/gpu/retry')}><RefreshCw size={18} aria-hidden="true" />{m.gpu_try_other()}</button>
							<button class="btn" disabled={busy} onclick={() => act('/api/gpu/stop')}><CircleStop size={18} aria-hidden="true" />{m.common_cancel()}</button>
						{/snippet}
					</RentalProgress>
				{:else if view === 'starting'}
					<div class="head"><span class="dot wait"></span>{machineName ? m.gpu_starting_on({ machine: machineName }) : m.gpu_starting()}</div>
					<span class="note">
						{m.gpu_starting_note_only()}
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
					{#snippet stopNow()}
						<button class="btn" disabled={busy} onclick={() => act('/api/gpu/stop')}>
							<CircleStop size={18} aria-hidden="true" />{m.gpu_stop_now()}
						</button>
					{/snippet}
					{#if status.rental}
						<RentalProgress rental={status.rental} {receivedAt} mode="working" onlyCountries={s.onlyCountries} actions={stopNow} />
					{:else}
						<div class="actions">{@render stopNow()}</div>
					{/if}
				{:else if view === 'budget-used'}
					<div class="head">
						<span class="dot off"></span>{status.lastStop ? m.gpu_stopped_at({ time: clockTime(status.lastStop.at) }) : m.gpu_not_running()}
					</div>
					<span class="warn">
						{m.gpu_budget_used_only({ budget: formatDollars(s.nightBudget) })}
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
					{#if status.rental && status.phase === 'failed'}
						<RentalProgress rental={status.rental} {receivedAt} mode="stopped" onlyCountries={s.onlyCountries}>
							{#snippet actions()}
								<button class="btn primary" disabled={busy} onclick={() => act('/api/gpu/start')}>
									<Play size={18} aria-hidden="true" />{m.gpu_start_now()}
								</button>
							{/snippet}
						</RentalProgress>
					{:else}
						<div class="actions">
							<button class="btn primary" disabled={busy} onclick={() => act('/api/gpu/start')}>
								<Play size={18} aria-hidden="true" />{m.gpu_start_now()}
							</button>
						</div>
					{/if}
				{/if}
			</div>
		{/if}

		<GpuMachineChoice settings={s} {hostKey} {busy} {set} />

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

		<p class="foot">{m.gpu_limits_foot()}</p>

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
	.detail {
		color: var(--muted);
		font-size: var(--text-note);
		overflow-wrap: anywhere;
	}
	.who {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.who strong {
		overflow-wrap: anywhere;
	}
	.avatar {
		flex: none;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		background: var(--surface-3);
		color: var(--title-icon);
	}
	.ok {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		color: var(--good-text);
		font-size: var(--text-note);
	}
	.confirm {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--accent);
		background: var(--accent-soft);
	}
	.steps {
		margin: 0;
		padding-inline-start: 1.4rem;
		color: var(--text-soft);
		font-size: var(--text-note);
		line-height: 1.5;
	}
	.field button :global(.spin) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.between {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	select {
		min-width: 9rem;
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
