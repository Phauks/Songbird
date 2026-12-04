<script lang="ts">
	// "Where things run", from the approved mockup (Trevor, 2026-12-04,
	// https://claude.ai/artifact/Aeoz24yiM4fW6T8rxpesex): for each job, the places in the host's
	// order with an on switch each, and tonight's room code on the relay. Rules in
	// src/lib/core/placement.ts; saved through /api/placement (box/placement-api.ts).
	import { ChevronDown, ChevronUp, RefreshCw, X } from '#lib/ui/icons.ts';
	import { movePlace, switchPlace, type Job, type Place, type PlacementSettings } from '#lib/core/placement.ts';
	import type { JoinAddresses } from '#lib/core/queue.ts';
	import { placeName, placeNote } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		hostKey,
		join,
		onclose,
		onhelp,
		onnewcode
	}: {
		hostKey: string;
		join: JoinAddresses;
		onclose: () => void;
		/** Opens Help on setting up a tunnel of one's own. */
		onhelp: () => void;
		/** "Make a new code": the admin page turns join from anywhere off and on with a new code. */
		onnewcode: () => Promise<void>;
	} = $props();

	let settings = $state<PlacementSettings | null>(null);
	let ready = $state<Place[]>([]);
	let failed = $state(false);
	let making = $state(false);

	let dialog: HTMLDialogElement;
	$effect(() => {
		dialog.showModal();
		return () => dialog.close();
	});

	async function call(body?: PlacementSettings) {
		try {
			const response = await fetch('/api/placement', {
				method: body ? 'POST' : 'GET',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body ? JSON.stringify(body) : undefined
			});
			if (!response.ok) throw new Error(String(response.status));
			const answer = (await response.json()) as PlacementSettings & { ready: Place[] };
			settings = { remote: answer.remote, separation: answer.separation };
			ready = answer.ready;
			failed = false;
		} catch {
			failed = true;
		}
	}

	$effect(() => {
		void call();
	});

	function change(next: PlacementSettings) {
		settings = next;
		void call(next);
	}

	async function newCode() {
		making = true;
		await onnewcode();
		making = false;
	}

	const JOBS: { job: Job; heading: () => string }[] = [
		{ job: 'remote', heading: m.placement_remote_heading },
		{ job: 'separation', heading: m.placement_separation_heading }
	];

	/** Places that are only listed for now and cannot be switched on. */
	const notBuilt = (place: Place) => place === 'remote-gpu';
	const relayOn = $derived(settings?.remote.some((choice) => choice.id === 'relay' && choice.on) ?? false);
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="placement-title" oncancel={onclose} onclick={(event) => event.target === dialog && onclose()}>
	<div class="top">
		<h1 id="placement-title">{m.placement_title()}</h1>
		<button class="btn ghost icon" aria-label={m.common_close()} onclick={onclose}><X size={18} aria-hidden="true" /></button>
	</div>
	<p class="intro">{m.placement_intro()}</p>

	{#if failed}<p class="error" role="alert">{m.placement_failed()}</p>{/if}

	{#if settings}
		{#each JOBS as { job, heading } (job)}
			<section aria-labelledby="job-{job}">
				<h2 id="job-{job}">{heading()}</h2>
				<ol>
					{#each settings[job] as choice, index (choice.id)}
						{@const place = choice.id as Place}
						{@const setUp = ready.includes(place)}
						<li class:off={!choice.on}>
							<span class="rank" aria-hidden="true">{index + 1}</span>
							<div class="what">
								<strong>{placeName(place)}</strong>
								<span class="sub">
									{#if job === 'remote' && join.via === place}<span class="inuse">{m.placement_in_use()}</span>{/if}
									{#if setUp || notBuilt(place)}
										{placeNote(place)}
									{:else}
										{m.placement_not_set_up()} ·
										<button class="link" onclick={onhelp}>{m.placement_how_to_set_up()}</button>
									{/if}
								</span>
							</div>
							<div class="moves">
								<button
									class="btn ghost icon"
									aria-label={m.placement_move_up({ place: placeName(place) })}
									disabled={index === 0}
									onclick={() => change(movePlace(settings!, job, place as never, -1))}><ChevronUp size={18} aria-hidden="true" /></button
								>
								<button
									class="btn ghost icon"
									aria-label={m.placement_move_down({ place: placeName(place) })}
									disabled={index === settings[job].length - 1}
									onclick={() => change(movePlace(settings!, job, place as never, 1))}><ChevronDown size={18} aria-hidden="true" /></button
								>
							</div>
							<label class="switch">
								<input
									type="checkbox"
									role="switch"
									checked={choice.on}
									disabled={notBuilt(place)}
									aria-label={placeName(place)}
									onchange={(event) => change(switchPlace(settings!, job, place as never, event.currentTarget.checked))}
								/>
							</label>
						</li>
					{/each}
				</ol>
				{#if job === 'remote' && relayOn}
					<div class="code">
						<h3>{m.placement_relay_code_heading()}</h3>
						{#if join.code}
							<p class="letters">{join.code}</p>
							<p class="note">{m.placement_relay_code_note()}</p>
							<button class="btn" disabled={making} onclick={newCode}><RefreshCw size={16} aria-hidden="true" />{m.placement_new_code()}</button>
						{:else}
							<p class="note">{m.placement_relay_code_none()}</p>
						{/if}
					</div>
				{/if}
			</section>
		{/each}
		<p class="note">{m.placement_lookups_note()}</p>
	{/if}
</dialog>

<style>
	.sheet {
		margin: auto 0 0;
		width: 100%;
		max-width: 100%;
		max-height: calc(100dvh - 48px);
		padding: 18px 18px 24px;
		border: none;
		border-top: 1px solid var(--border-strong);
		border-radius: 22px 22px 0 0;
		background: var(--surface);
		color: var(--text);
		display: flex;
		flex-direction: column;
		gap: 14px;
		overflow-y: auto;
	}
	.sheet::backdrop {
		background: rgba(8, 4, 16, 0.55);
	}
	@media (min-width: 720px) {
		.sheet {
			max-width: 680px;
			margin: auto;
			border: 1px solid var(--border-strong);
			border-radius: 22px;
		}
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 22px;
	}
	h2 {
		margin: 6px 0 8px;
		font-size: 15px;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	h3 {
		margin: 0;
		font-size: 15px;
	}
	p {
		margin: 0;
	}
	.intro,
	.note {
		font-size: 14px;
		color: var(--muted);
	}
	.error {
		color: var(--danger);
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border: 1px solid var(--border);
		border-radius: 14px;
		background: var(--surface-2);
	}
	li.off .what {
		opacity: 0.6;
	}
	.rank {
		flex: none;
		width: 26px;
		height: 26px;
		border-radius: 999px;
		display: grid;
		place-items: center;
		background: var(--surface-3);
		font-weight: 700;
		font-size: 13px;
	}
	.what {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.sub {
		font-size: 13px;
		color: var(--muted);
	}
	.inuse {
		display: inline-block;
		margin-inline-end: 6px;
		padding: 0 8px;
		border-radius: 999px;
		background: #16302a;
		color: #7ee0a8;
		font-weight: 700;
	}
	.moves {
		display: flex;
		flex: none;
	}
	.switch {
		flex: none;
		min-width: var(--tap);
		min-height: var(--tap);
		display: grid;
		place-items: center;
	}
	.switch input {
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--accent);
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		min-height: var(--tap);
		color: var(--blue);
		text-decoration: underline;
		font: inherit;
	}
	.code {
		margin-top: 10px;
		padding: 12px 14px;
		border-radius: 14px;
		border: 1px dashed var(--border-strong);
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}
	.letters {
		font: 700 28px/1.1 ui-monospace, monospace;
		letter-spacing: 0.25em;
		color: var(--accent);
	}
	.code .btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
</style>
