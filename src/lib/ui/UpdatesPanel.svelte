<script lang="ts">
	// The admin Updates card from the approved mockup (Trevor, 2026-12-03; project files
	// songbird/screens/updates/admin-updates.png). Nothing installs unless the host presses
	// Update, which is only offered between songs, or turns on "Install updates by itself",
	// which installs when Songbird closes. Rules: src/lib/core/updates.ts.
	import type { AppUpdates } from '#lib/client/app-updates.svelte.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { updateCard } from '#lib/core/updates.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ExternalLink, RefreshCw } from './icons.ts';

	let { updates, songOnStage, hostKey }: { updates: AppUpdates; songOnStage: boolean; hostKey: string } = $props();

	/** The song downloader (yt-dlp), from the room server (box/tools.ts). */
	interface Downloader {
		managed: boolean;
		canUpdate: boolean;
		downloader: string;
		settings: { autoUpdateDownloader: boolean };
	}
	let downloader = $state<Downloader | null>(null);
	let downloaderBusy = $state(false);
	let downloaderNote = $state<{ ok: boolean; text: string } | null>(null);

	async function tools(body?: object): Promise<void> {
		try {
			const response = await fetch('/api/tools', {
				method: body ? 'POST' : 'GET',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body ? JSON.stringify(body) : undefined
			});
			if (response.ok) downloader = (await response.json()) as Downloader;
		} catch {
			// The room server is restarting; the section stays as it was.
		}
	}

	/** What the room server answers when yt-dlp is not there or does not run (toolVersion). */
	function downloaderMissing(version: string): boolean {
		return version === 'not found' || version.startsWith('not working');
	}

	async function updateDownloader() {
		downloaderBusy = true;
		downloaderNote = null;
		try {
			const response = await fetch('/api/help/update-downloader', { method: 'POST', headers: { 'x-songbird-key': hostKey } });
			const result = (await response.json()) as { version?: string };
			downloaderNote = response.ok && result.version
				? { ok: true, text: m.updates_downloader_updated({ version: result.version }) }
				: { ok: false, text: m.updates_downloader_failed() };
		} catch {
			downloaderNote = { ok: false, text: m.updates_downloader_failed() };
		}
		downloaderBusy = false;
		await tools();
	}

	$effect(() => {
		void tools();
	});

	const RELEASES = 'https://github.com/Phauks/Songbird/releases/latest';

	const status = $derived(updates.status);
	const card = $derived(status ? updateCard(status, songOnStage) : null);

	function time(ms: number): string {
		return new Intl.DateTimeFormat(language(), { timeStyle: 'short' }).format(new Date(ms));
	}
	function day(iso: string): string {
		return new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric' }).format(new Date(iso));
	}
</script>

{#if status && card}
	<section class="card" id="updates" aria-labelledby="updates-title">
		<h2 id="updates-title"><RefreshCw size={20} aria-hidden="true" />{m.updates_title()}</h2>

		{#if card.kind === 'unavailable'}
			<div class="row">
				<div>
					<strong class="name">{m.updates_current({ version: status.current })}</strong>
					<p class="note">{m.updates_unavailable()}</p>
				</div>
			</div>
			<a class="btn" href={RELEASES} target="_blank" rel="noreferrer"><ExternalLink size={18} aria-hidden="true" />{m.updates_open_releases()}</a>
		{:else if card.kind === 'available'}
			<div class="inner">
				<strong class="big">{m.updates_available({ version: card.version })}</strong>
				<span class="sub">
					{card.date
						? m.updates_you_have_released({ current: status.current, date: day(card.date) })
						: m.updates_you_have({ current: status.current })}
				</span>
				{#if card.notes.length}
					<ul class="news">
						{#each card.notes as note, index (index)}<li>{note}</li>{/each}
					</ul>
				{/if}
			</div>
			<div class="row">
				<button class="btn primary" disabled={!card.canInstall} onclick={() => updates.install()}>{m.updates_install()}</button>
				{#if card.canInstall && updates.dismissed !== card.version}
					<button class="btn ghost" onclick={() => (updates.dismissed = card.version)}>{m.updates_not_now()}</button>
				{/if}
			</div>
			<p class="note">
				{#if !card.canInstall}
					{m.updates_finish_song()}
				{:else if card.megabytes}
					{m.updates_install_note({ megabytes: card.megabytes })}
				{:else}
					{m.updates_install_note_unknown()}
				{/if}
			</p>
		{:else if card.kind === 'downloading'}
			<div class="row">
				<span class="sub">{m.updates_downloading({ version: card.version })}</span>
				<span class="sub">
					{card.totalMb ? m.updates_downloaded_of({ done: card.doneMb, total: card.totalMb }) : m.updates_downloaded({ done: card.doneMb })}
				</span>
			</div>
			<div
				class="bar"
				role="progressbar"
				aria-label={m.updates_downloading({ version: card.version })}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={card.share === null ? undefined : Math.round(card.share * 100)}
			>
				<i style:width={card.share === null ? '100%' : `${card.share * 100}%`} class:unknown={card.share === null}></i>
			</div>
			<div class="row"><button class="btn" onclick={() => updates.cancel()}>{m.common_cancel()}</button></div>
		{:else if card.kind === 'restarting'}
			<p class="sub" role="status">{m.updates_restarting()}</p>
		{:else}
			<div class="row">
				<div>
					<strong class="name">{m.updates_current({ version: status.current })}</strong>
					<span class="sub">
						{#if card.kind === 'checking'}
							{m.updates_checking()}
						{:else if card.kind === 'readyOnClose'}
							{m.updates_ready_on_close({ version: card.version })}
						{:else if card.checkedAt}
							{m.updates_up_to_date({ time: time(card.checkedAt) })}
						{:else}
							{m.updates_not_checked()}
						{/if}
					</span>
				</div>
				<button class="btn" disabled={card.kind === 'checking'} onclick={() => updates.check()}>{m.updates_check_now()}</button>
			</div>
		{/if}

		{#if status.error && card.kind !== 'unavailable'}<p class="error" role="alert">{m.updates_error()}</p>{/if}

		{#if card.kind !== 'unavailable'}
			<label class="check">
				<input
					type="checkbox"
					checked={status.settings.checkOnOpen}
					onchange={(event) => updates.setSettings({ checkOnOpen: event.currentTarget.checked })}
				/>
				<span>{m.updates_check_on_open()}</span>
			</label>
			<label class="check">
				<input
					type="checkbox"
					checked={status.settings.installByItself}
					onchange={(event) => updates.setSettings({ installByItself: event.currentTarget.checked })}
				/>
				<span>{m.updates_install_by_itself()}<span class="note">{m.updates_install_by_itself_note()}</span></span>
			</label>
		{/if}

		{#if downloader}
			<hr />
			<div class="row">
				<div>
					<strong class="name">{m.updates_downloader()}</strong>
					<span class="sub">
						{downloaderMissing(downloader.downloader)
							? m.updates_downloader_missing()
							: m.updates_downloader_version({ version: downloader.downloader })}
					</span>
				</div>
				{#if downloader.canUpdate}
					<button class="btn" disabled={downloaderBusy} onclick={updateDownloader}>
						{downloaderBusy ? m.updates_downloader_updating() : m.updates_downloader_update()}
					</button>
				{/if}
			</div>
			{#if downloaderNote}<p class={downloaderNote.ok ? 'note' : 'error'} role="status">{downloaderNote.text}</p>{/if}
			{#if downloader.canUpdate}
				<label class="check">
					<input
						type="checkbox"
						checked={downloader.settings.autoUpdateDownloader}
						onchange={(event) => tools({ autoUpdateDownloader: event.currentTarget.checked })}
					/>
					<span>{m.updates_downloader_auto()}</span>
				</label>
				<p class="note">{m.updates_downloader_note()}</p>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.row > div {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.inner {
		background: var(--surface-2);
		border-radius: var(--radius);
		padding: 0.9rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.big {
		font-family: var(--font-display);
		font-size: 1.35rem;
	}
	.name {
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.sub {
		color: var(--muted);
	}
	.news {
		margin: 0;
		padding-inline-start: 1.2rem;
		line-height: 1.5;
	}
	.note {
		display: block;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.4;
	}
	.check {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		min-height: var(--tap);
		line-height: 1.35;
	}
	.check input {
		width: 22px;
		height: 22px;
		flex: none;
		margin: 0;
		accent-color: var(--accent);
	}
	.bar {
		height: 10px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	.bar i.unknown {
		opacity: 0.5;
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
	hr {
		width: 100%;
		margin: 0.25rem 0;
		border: none;
		border-top: 1px solid var(--border);
	}
</style>
