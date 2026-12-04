<script lang="ts">
	// Admin's "Songs on disk" card, from the approved mockup (Trevor, 2026-12-03,
	// https://claude.ai/artifact/3osFDJCj5jTMAYW3maiGTg): how much space songs take, when they are
	// deleted, a size limit, what to keep, and "Delete songs now". Rules in src/lib/core/storage.ts,
	// sizes in docs/storage.md.
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import {
		DEFAULT_LIMIT_GB,
		songsThatFit,
		stepLimit,
		type KeepUntil,
		type StorageReport,
		type StorageSettings
	} from '#lib/core/storage.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	let report = $state<StorageReport | null>(null);
	let failed = $state(false);
	let confirming = $state(false);
	let busy = $state(false);

	async function call(path: string, body?: unknown) {
		if (!hostKey) return;
		try {
			const response = await fetch(path, {
				method: body === undefined ? 'GET' : 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			if (!response.ok) throw new Error(String(response.status));
			report = (await response.json()) as StorageReport;
			failed = false;
		} catch {
			failed = true;
		}
	}

	$effect(() => {
		void call('/api/storage');
		// Songs are prepared and cleared in the background; keep the meter close to the truth.
		const timer = setInterval(() => void call('/api/storage'), 15_000);
		return () => clearInterval(timer);
	});

	function set(change: Partial<StorageSettings>) {
		void call('/api/storage', change);
	}

	async function deleteNow() {
		busy = true;
		await call('/api/storage/clear', {});
		busy = false;
		confirming = false;
	}

	const GB = 1_000_000_000;
	function size(bytes: number): string {
		const gb = bytes / GB;
		return bytes >= GB / 10
			? m.storage_gb({ size: formatDecimal(gb, Number.isInteger(gb) ? 0 : 1) })
			: m.storage_mb({ size: formatDecimal(bytes / 1_000_000, 0) });
	}

	const MODES: { value: KeepUntil; label: () => string; note: () => string }[] = [
		{ value: 'night', label: m.storage_night, note: m.storage_night_note },
		{ value: 'sung', label: m.storage_sung, note: m.storage_sung_note },
		{ value: 'limit', label: m.storage_limit_mode, note: m.storage_limit_mode_note }
	];

	const s = $derived(report?.settings);
	const used = $derived(report?.usage.bytes ?? 0);
	const limit = $derived(report?.usage.limitBytes ?? null);
	/** The meter's full width: the limit, or what is used when there is none. */
	const scale = $derived(Math.max(limit ?? 0, used, 1));
	const hasFavorites = $derived(report?.songs.some((song) => song.kind === 'favorite') ?? false);
	const nearlyFull = $derived(limit !== null && used > limit * 0.9);

	type Toggle = { key: 'keepFavorites' | 'keepTimings' | 'dropDownload'; title: () => string; note: () => string };
	const toggles: Toggle[] = $derived([
		{
			key: 'keepFavorites',
			title: m.storage_favorites_title,
			note: s?.limitGB != null ? m.storage_favorites_limit_note : m.storage_favorites_note
		},
		{ key: 'keepTimings', title: m.storage_timings_title, note: m.storage_timings_note },
		{ key: 'dropDownload', title: m.storage_download_title, note: m.storage_download_note }
	]);

	function chooseMode(mode: KeepUntil) {
		// "Only when space runs out" means little without a limit, so it turns one on.
		set(mode === 'limit' && s?.limitGB === null ? { keepUntil: mode, limitGB: DEFAULT_LIMIT_GB } : { keepUntil: mode });
	}
</script>

<section class="card storage" aria-labelledby="storage-title">
	<h2 id="storage-title"><HardDrive size={20} aria-hidden="true" />{m.storage_title()}</h2>

	{#if failed && !report}
		<p class="note" role="alert">{m.storage_failed()}</p>
	{:else if report && s}
		<div class="meter" aria-hidden="true">
			{#each report.songs as song, i (i)}
				<span class="seg {song.kind}" style:flex-basis="calc({(song.bytes / scale) * 100}% - 2px)"></span>
			{/each}
			{#if limit !== null}<span class="limit" style:inset-inline-start="{(limit / scale) * 100}%"></span>{/if}
		</div>
		<div class="meterline">
			<span>
				{#if limit !== null}
					{m.storage_used_of({ used: size(used), limit: size(limit), count: report.usage.songs })}
				{:else}
					{m.storage_used({ size: size(used), count: report.usage.songs })}
				{/if}
			</span>
			{#if limit !== null}
				<span>{m.storage_oldest_first()}</span>
			{:else if report.freeBytes !== null}
				<span>{m.storage_free({ size: size(report.freeBytes) })}</span>
			{/if}
		</div>
		<div class="key">
			<span><i class="tonight"></i>{m.storage_key_tonight()}</span>
			{#if hasFavorites}<span><i class="favorite"></i>{m.storage_key_favorite()}</span>{/if}
			<span><i class="other"></i>{m.storage_key_other()}</span>
		</div>

		<div class="choice">
			<span class="label" id="storage-when">{m.storage_when()}</span>
			<div class="options" role="group" aria-labelledby="storage-when">
				{#each MODES as mode (mode.value)}
					<button
						class="option"
						class:selected={s.keepUntil === mode.value}
						aria-pressed={s.keepUntil === mode.value}
						onclick={() => chooseMode(mode.value)}
					>
						<strong>{mode.label()}</strong>
						<span>{mode.note()}</span>
					</button>
				{/each}
			</div>
			{#if s.keepUntil === 'limit' && s.limitGB === null}<p class="note">{m.storage_keep_until_deleted()}</p>{/if}
		</div>

		<div class="row">
			<div class="text">
				<strong id="storage-limit">{m.storage_limit_title()}</strong>
				<span class="note">{s.limitGB === null ? m.storage_limit_off() : m.storage_limit_on_note()}</span>
			</div>
			<button
				class="switch"
				role="switch"
				aria-checked={s.limitGB !== null}
				aria-labelledby="storage-limit"
				onclick={() => set({ limitGB: s.limitGB === null ? DEFAULT_LIMIT_GB : null })}
			>
				<span></span>
			</button>
		</div>
		{#if s.limitGB !== null}
			<div class="stepper">
				<button aria-label={m.storage_limit_less()} onclick={() => set({ limitGB: stepLimit(s.limitGB!, -1) })}>
					<Minus size={20} aria-hidden="true" />
				</button>
				<output aria-live="polite">{m.storage_gb({ size: formatDecimal(s.limitGB, 0) })}</output>
				<button aria-label={m.storage_limit_more()} onclick={() => set({ limitGB: stepLimit(s.limitGB!, 1) })}>
					<Plus size={20} aria-hidden="true" />
				</button>
				<span class="note">{m.storage_fit({ count: songsThatFit(s.limitGB, s) })}</span>
			</div>
		{/if}

		{#each toggles as toggle (toggle.key)}
			<div class="row">
				<div class="text">
					<strong id="storage-{toggle.key}">{toggle.title()}</strong>
					<span class="note">{toggle.note()}</span>
				</div>
				<button
					class="switch"
					role="switch"
					aria-checked={s[toggle.key]}
					aria-labelledby="storage-{toggle.key}"
					onclick={() => set({ [toggle.key]: !s[toggle.key] })}
				>
					<span></span>
				</button>
			</div>
		{/each}
		{#if nearlyFull}<p class="note">{m.storage_ahead_paused()}</p>{/if}

		{#if confirming}
			<div class="confirm" role="alertdialog" aria-labelledby="storage-confirm">
				{#if report.clearNow.songs > 0}
					<p id="storage-confirm">
						{m.storage_delete_confirm({ count: report.clearNow.songs, size: size(report.clearNow.bytes) })}
					</p>
					<div class="actions">
						<button class="danger" disabled={busy} onclick={deleteNow}>
							{m.storage_delete_button({ count: report.clearNow.songs })}
						</button>
						<button onclick={() => (confirming = false)}>{m.common_cancel()}</button>
					</div>
				{:else}
					<p id="storage-confirm">{m.storage_nothing_to_delete()}</p>
					<div class="actions"><button onclick={() => (confirming = false)}>{m.common_cancel()}</button></div>
				{/if}
			</div>
		{:else}
			<div class="actions"><button onclick={() => (confirming = true)}>{m.storage_delete_now()}</button></div>
		{/if}
		{#if failed}<p class="note" role="alert">{m.storage_failed()}</p>{/if}
	{/if}
</section>

<style>
	.storage {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
	}
	.meter {
		position: relative;
		display: flex;
		gap: 2px;
		height: 34px;
		padding: 3px;
		border-radius: 8px;
		border: 1px solid var(--border);
		background: var(--bg);
		overflow: hidden;
	}
	.seg {
		flex: 0 0 auto;
		min-width: 2px;
		border-radius: 4px;
	}
	.seg.tonight,
	.key .tonight {
		background: var(--blue);
	}
	.seg.favorite,
	.key .favorite {
		background: var(--gold);
	}
	.seg.other,
	.key .other {
		background: var(--accent);
	}
	.limit {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--text);
	}
	.meterline {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.25rem 0.75rem;
		margin-top: -0.5rem;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.meterline span:first-child {
		color: var(--text);
		font-weight: 700;
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.9rem;
		margin-top: -0.4rem;
		color: var(--muted);
		font-size: 0.85rem;
	}
	.key i {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-inline-end: 0.35rem;
		border-radius: 3px;
	}
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	.options {
		display: grid;
		gap: 0.4rem;
	}
	.option {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.1rem;
		min-height: var(--tap);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
		text-align: start;
	}
	.option span {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.option.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.option.selected span {
		color: var(--pink);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		border-top: 1px solid var(--border);
		padding-top: 0.6rem;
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
		font-size: 0.9rem;
	}
	.switch {
		flex: none;
		position: relative;
		width: 56px;
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		inset-inline-start: 4px;
		width: 24px;
		height: 24px;
		margin-top: -12px;
		border-radius: 50%;
		background: var(--faint);
		transition: inset-inline-start 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		inset-inline-start: 28px;
		background: var(--accent-ink);
	}
	.stepper {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		margin-top: -0.4rem;
	}
	.stepper button {
		display: grid;
		place-items: center;
		width: var(--tap);
		height: var(--tap);
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-3);
	}
	.stepper output {
		min-width: 5rem;
		text-align: center;
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 1.2rem;
		white-space: nowrap;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.actions button {
		min-height: var(--tap);
		padding: 0 1rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: transparent;
		font-weight: 700;
	}
	.actions .danger {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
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
	.confirm p {
		margin: 0;
	}
</style>
