<script lang="ts">
	// The alerts button in the top bar and its list (approved queue row mockup, Trevor 2026-12-04:
	// errors go to an alerts spot in the top bar instead of showing in cards,
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu). The bell counts what needs the host; the
	// list holds one alert per problem, or one for every song a shared cause holds back
	// (src/lib/core/errors/alerts.ts). A queue row's "Not ready" opens it on that song's alert. It is
	// the only place problems show: the Problems card and the banner above the places are gone
	// (Trevor, 2026-12-04: "don't show errors in-line, add error to the top bar").
	import { tick } from 'svelte';
	import { alertCount, alertsFrom, type Alert } from '#lib/core/errors/alerts.ts';
	import { describe, type HelpTopicId, type Problem } from '#lib/core/errors/problems.ts';
	import { isCrash } from '#lib/core/errors/report.ts';
	import { alertsPanel } from '#lib/client/alerts.svelte.ts';
	import { alertWords, opensRentedGpu } from '#lib/client/alert-words.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { problemAction, timeOfDay } from '#lib/client/problems.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { Bell, Bug, CircleAlert, Info, RotateCw, TriangleAlert, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		hostKey,
		onhelp,
		onreport
	}: {
		room: RoomConnection | null;
		hostKey: string;
		onhelp: (topic: HelpTopicId) => void;
		/** Report a crash (ReportSheet), offered on problems that come from something stopping. */
		onreport?: (problem: Problem) => void;
	} = $props();

	let root = $state<HTMLElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	/** The alert whose button is waiting on the room, and the words when it refused. */
	let busy = $state<string | null>(null);
	let error = $state<{ id: string; text: string } | null>(null);
	const panelId = $props.id();

	const alerts = $derived(alertsFrom(room?.problems ?? []));
	const count = $derived(alertCount(alerts));

	// The last alert went away: nothing left to show.
	$effect(() => {
		if (!alerts.length && alertsPanel.open) alertsPanel.close();
	});

	// Opened on one alert (a queue row's "Not ready"): bring it into view.
	$effect(() => {
		const focus = alertsPanel.open ? alertsPanel.focus : null;
		if (!focus) return;
		void tick().then(() => list?.querySelector(`[data-alert="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'nearest' }));
	});

	async function act(alert: Alert, action: 'retry' | 'dismiss') {
		busy = alert.id;
		const result = await problemAction(hostKey, action, alert.id);
		error = result.ok ? null : { id: alert.id, text: result.error ?? m.common_did_not_work() };
		busy = null;
	}

	function openRentedGpu() {
		alertsPanel.close();
		void hostPlace.reveal('rentedGpu');
	}

	function help(topic: HelpTopicId) {
		alertsPanel.close();
		onhelp(topic);
	}

	/** The problem behind a crash alert, for the crash report. */
	function crashOf(alert: Alert): Problem | null {
		if (!onreport || !isCrash(alert.code)) return null;
		return room?.problems.find((problem) => problem.id === alert.id) ?? null;
	}

	function report(problem: Problem) {
		alertsPanel.close();
		onreport?.(problem);
	}

	function songsLine(alert: Alert): string | null {
		return describe(alert.code).shared && alert.songIds.length ? m.alerts_songs_waiting({ count: alert.songIds.length }) : null;
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (alertsPanel.open && root && !root.contains(event.target as Node)) alertsPanel.close();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && alertsPanel.open) alertsPanel.close();
	}}
/>

<!-- Only while there is an alert (Trevor, 2026-12-04: "alert icon should only appear in the top if
     there is an alert"). -->
{#if alerts.length}
	<div class="alertsmenu" bind:this={root}>
		<button
			class="bell"
			class:on={count > 0}
			aria-label={count ? `${m.alerts_title()}, ${m.alerts_button({ count })}` : m.alerts_title()}
			aria-expanded={alertsPanel.open}
			aria-controls={panelId}
			onclick={() => alertsPanel.toggle()}
		>
			<Bell size={20} aria-hidden="true" />
			{#if count}<span class="count" aria-hidden="true">{count}</span>{/if}
		</button>

		{#if alertsPanel.open}
			<section class="panel" id={panelId} aria-label={m.alerts_title()} bind:this={list}>
				<div class="head">
					<h2>{m.alerts_title()}</h2>
					<button class="btn ghost icon" aria-label={m.common_close()} onclick={() => alertsPanel.close()}><X size={18} aria-hidden="true" /></button>
				</div>
				{#each alerts as alert (alert.id)}
					{@const words = alertWords(alert)}
					{@const info = describe(alert.code)}
					{@const songs = songsLine(alert)}
					{@const crash = crashOf(alert)}
					{#if words}
						<article class="alert {alert.severity}" class:focus={alertsPanel.focus === alert.id} data-alert={alert.id}>
							<div class="title">
								{#if alert.severity === 'error'}<CircleAlert size={18} aria-hidden="true" />
								{:else if alert.severity === 'warning'}<TriangleAlert size={18} aria-hidden="true" />
								{:else}<Info size={18} aria-hidden="true" />{/if}
								<strong dir="auto">{words.title}</strong>
							</div>
							<p>{words.fix}</p>
							<p class="when">{songs ? `${songs} · ${timeOfDay(alert.at)}` : timeOfDay(alert.at)}</p>
							<div class="buttons">
								{#if opensRentedGpu(alert)}
									<button class="btn primary" onclick={openRentedGpu}>{m.alerts_open_gpu()}</button>
								{/if}
								{#if info.retry === 'button'}
									<button class="btn" disabled={busy === alert.id} onclick={() => act(alert, 'retry')}><RotateCw size={16} aria-hidden="true" />{m.common_try_again()}</button>
								{/if}
								{#if info.help}
									{@const topic = info.help}
									<button class="btn ghost" onclick={() => help(topic)}>{m.problems_what_can_i_do()}</button>
								{/if}
								{#if crash}
									<button class="btn ghost" onclick={() => report(crash)}><Bug size={16} aria-hidden="true" />{m.report_crash()}</button>
								{/if}
								{#if alert.severity !== 'error'}
									<button class="btn ghost" disabled={busy === alert.id} onclick={() => act(alert, 'dismiss')}>{alert.severity === 'info' ? m.problems_ok() : m.problems_dismiss()}</button>
								{/if}
							</div>
							{#if error?.id === alert.id}<p class="refused" role="alert">{error.text}</p>{/if}
						</article>
					{/if}
				{/each}
			</section>
		{/if}
	</div>
{/if}

<style>
	.alertsmenu {
		position: relative;
		display: flex;
	}
	.bell {
		position: relative;
		display: grid;
		place-items: center;
		width: var(--tap);
		height: var(--tap);
		border-radius: var(--radius-pill);
		border: 1px solid var(--border);
		background: transparent;
		color: var(--muted);
	}
	.bell.on {
		border-color: var(--bad-border);
		color: var(--bad-text);
	}
	.bell[aria-expanded='true'] {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.count {
		position: absolute;
		top: -4px;
		inset-inline-end: -4px;
		min-width: 20px;
		height: 20px;
		padding: 0 5px;
		box-sizing: border-box;
		border-radius: var(--radius-pill);
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.75rem;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.panel {
		position: absolute;
		top: calc(100% + 8px);
		inset-inline-end: 0;
		z-index: 30;
		width: min(440px, calc(100vw - 2rem));
		max-height: min(36rem, calc(100dvh - 9rem));
		overflow-y: auto;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-card);
		background: var(--surface-2);
		box-shadow: 0 18px 48px var(--scrim);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.alert {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px;
		border-radius: var(--radius);
		border: 1px solid;
	}
	.alert.focus {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.error {
		background: var(--bad-bg);
		border-color: var(--bad-border);
		--icon: var(--bad-text);
		--words: var(--bad-text-soft);
	}
	.warning {
		background: var(--warn-bg);
		border-color: var(--warn-border);
		--icon: var(--gold);
		--words: var(--text-soft);
	}
	.info {
		background: var(--info-bg);
		border-color: var(--info-border);
		--icon: var(--info);
		--words: var(--text-soft);
	}
	.title {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		color: var(--icon);
	}
	.title :global(svg) {
		flex: none;
		margin-top: 2px;
	}
	.title strong {
		color: var(--text);
	}
	p {
		margin: 0;
		line-height: 1.4;
		color: var(--words);
	}
	.when {
		font-size: var(--text-small);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.refused {
		color: var(--danger);
	}
	@media (max-width: 640px) {
		.panel {
			position: fixed;
			top: 4.25rem;
			inset-inline: 0.5rem;
			width: auto;
			max-height: calc(100dvh - 5rem);
		}
		.buttons .btn {
			flex: 1;
			justify-content: center;
		}
		.buttons .primary {
			flex: 1 1 100%;
		}
	}
</style>
