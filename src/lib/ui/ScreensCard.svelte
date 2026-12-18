<script lang="ts">
	// The host's Screens card, first in the Soundstage place (approved mockup, Trevor 2026-12-06:
	// https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp). A screen with a web browser opens /show and
	// shows a code; the host types it here and the screen becomes a Soundstage. Each screen is kept
	// for the host's later rooms until removed. Rules: src/lib/core/screens/screens.ts; the room's
	// side: relay/src/screens.ts.
	// Each device that can play the song has a speaker button, this host screen too ("This device"),
	// and Soundstages opened from a host screen are listed with them (Trevor, 2026-12-07: "should be
	// able to decide what devices will output audio"; rules in src/lib/core/screens/outputs.ts).
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { Monitor, MonitorSmartphone, Volume2, VolumeX, X } from '#lib/ui/icons.ts';
	import { delayMs, noSound, outputRows, type OutputInfo } from '#lib/core/screens/outputs.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { PAIR_CODE_LENGTH, readPairCode, SCREEN_NAME_MAX, SHOW_PATH, type ScreenInfo } from '#lib/core/screens/screens.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		hostKey,
		prefill = '',
		output = '',
		only
	}: {
		hostKey: string;
		prefill?: string;
		output?: string;
		/** `sound` lists the devices and their speaker buttons alone, for Speakers in Mics and speakers. */
		only?: 'sound';
	} = $props();

	/** How often the list asks again, so a screen's dot follows it (our own choice). */
	const REFRESH_MS = 5000;

	let screens = $state<ScreenInfo[]>([]);
	let outputs = $state<OutputInfo[]>([]);
	const rows = $derived(outputRows(outputs, output));
	const silent = $derived(noSound(rows));
	let code = $state('');
	let problem = $state<'code' | 'failed' | null>(null);
	let adding = $state(false);
	let renaming = $state<string | null>(null);
	let newName = $state('');
	let codeBox = $state<HTMLInputElement | null>(null);

	// A waiting screen's QR opens the host screen with its code (screenAddUrl).
	$effect(() => {
		const typed = readPairCode(prefill);
		if (!typed) return;
		code = typed;
		codeBox?.focus();
	});

	const address = $derived(typeof location === 'undefined' ? SHOW_PATH : `${location.host}${SHOW_PATH}`);

	async function call(path: string, init: RequestInit = {}): Promise<Response> {
		return fetch(path, { ...init, headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey, ...init.headers } });
	}

	async function take(response: Response): Promise<void> {
		if (!response.ok) throw new Error(String(response.status));
		const answer = (await response.json()) as { screens: ScreenInfo[]; outputs: OutputInfo[] };
		screens = answer.screens;
		outputs = answer.outputs;
	}

	/** The card itself: Screens sits in two places, and a place not shown asks the room nothing. */
	let card = $state<HTMLElement | null>(null);

	async function refresh(): Promise<void> {
		if (!hostKey || document.hidden || !card || card.getClientRects().length === 0) return;
		try {
			await take(await call('/api/screens'));
		} catch {
			// The next refresh tries again; the list keeps what it showed.
		}
	}

	$effect(() => {
		void hostKey;
		void refresh();
		const timer = setInterval(() => void refresh(), REFRESH_MS);
		// Asked at once when its place opens, not at the next refresh.
		const seen = card
			? new IntersectionObserver((entries) => {
					if (entries.some((entry) => entry.isIntersecting)) void refresh();
				})
			: null;
		if (card) seen?.observe(card);
		return () => {
			clearInterval(timer);
			seen?.disconnect();
		};
	});

	async function add(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const typed = readPairCode(code);
		if (!typed) {
			problem = 'code';
			return;
		}
		adding = true;
		problem = null;
		try {
			const response = await call('/api/screens', { method: 'POST', body: JSON.stringify({ code: typed }) });
			if (response.status === 404 || response.status === 400) problem = 'code';
			else {
				await take(response);
				code = '';
			}
		} catch {
			problem = 'failed';
		} finally {
			adding = false;
		}
	}

	function startRename(screen: ScreenInfo): void {
		renaming = screen.id;
		newName = screen.name;
	}

	async function rename(id: string): Promise<void> {
		const name = newName.trim();
		renaming = null;
		if (!name || screens.find((s) => s.id === id)?.name === name) return;
		try {
			await take(await call(`/api/screens/${id}`, { method: 'POST', body: JSON.stringify({ name }) }));
		} catch {
			void refresh();
		}
	}

	/** Turns the song on or off on one device; the button shows the change at once. */
	async function setSound(row: OutputInfo): Promise<void> {
		const on = !row.sound;
		const listed = outputs.some((o) => o.id === row.id);
		outputs = listed ? outputs.map((o) => (o.id === row.id ? { ...o, sound: on } : o)) : [...outputs, { ...row, sound: on }];
		try {
			await take(await call('/api/screens/sound', { method: 'POST', body: JSON.stringify({ id: row.id, on }) }));
		} catch {
			void refresh();
		}
	}

	function nameOf(row: OutputInfo): string {
		return row.kind === 'host' && row.id === output ? m.screens_this_device() : row.name;
	}

	async function remove(id: string): Promise<void> {
		try {
			await take(await call(`/api/screens/${id}`, { method: 'DELETE' }));
		} catch {
			void refresh();
		}
	}
</script>

<section class="card screens" aria-labelledby="screens-title" bind:this={card}>
	<CardTitle id="screens-title" icon={Monitor}>{m.screens_title()}</CardTitle>
	<div class="body">
		{#if !only}
			<form class="add" onsubmit={add}>
				<label for="screen-code">{m.screens_code_label()}</label>
				<div class="row">
					<input
						id="screen-code"
						class="code"
						bind:this={codeBox}
						bind:value={code}
						inputmode="numeric"
						autocomplete="off"
						maxlength={PAIR_CODE_LENGTH + 1}
						aria-invalid={problem === 'code'}
						aria-describedby={problem ? 'screen-code-problem' : 'screen-code-note'}
					/>
					<button class="btn primary" type="submit" disabled={adding || !code.trim()}>{m.screens_add()}</button>
				</div>
				{#if problem}
					<p class="problem" id="screen-code-problem" role="alert">{problem === 'code' ? m.screens_wrong_code() : m.screens_failed()}</p>
				{:else if screens.length === 0}
					<p class="note" id="screen-code-note">{m.screens_note({ address })}</p>
				{/if}
			</form>
		{/if}
		<div class="side">
			<ul class="list">
				{#each rows as row (row.id)}
					{@const name = nameOf(row)}
					{@const screen = screens.find((s) => s.id === row.id)}
					<li class:away={!row.online}>
						{#if row.kind === 'host'}
							<MonitorSmartphone class="kind" size={22} aria-hidden="true" />
						{:else}
							<span class="dot" class:on={row.online} aria-hidden="true"></span>
						{/if}
						<div class="words">
							{#if screen && renaming === screen.id}
								<input
									class="name-box"
									aria-label={m.screens_name_label()}
									bind:value={newName}
									{@attach typing({ onenter: () => void rename(screen.id), maxGraphemes: SCREEN_NAME_MAX })}
									onblur={() => void rename(screen.id)}
									onkeydown={(event) => {
										if (event.key === 'Escape') renaming = null;
									}}
								/>
							{:else if screen && !only}
								<button class="name" type="button" dir="auto" aria-label={m.screens_rename({ name })} onclick={() => startRename(screen)}>{name}</button>
							{:else}
								<span class="name plain" dir="auto">{name}</span>
							{/if}
							<span class="state">
								{row.kind === 'host' ? m.screens_host_screen() : row.online ? m.screens_online() : m.screens_waiting()}{#if row.online && row.sound && row.delay !== undefined}{', '}<span class="delay" title={m.screens_delay_label({ ms: delayMs(row.delay) })}>{m.screens_delay({ ms: delayMs(row.delay) })}</span>
								{/if}
							</span>
						</div>
						<button class="btn icon sound" class:on={row.sound} type="button" aria-pressed={row.sound} aria-label={m.screens_sound({ name })} onclick={() => void setSound(row)}>
							{#if row.sound}<Volume2 size={22} aria-hidden="true" />{:else}<VolumeX size={22} aria-hidden="true" />{/if}
						</button>
						{#if screen && !only}
							<button class="btn icon" type="button" aria-label={m.screens_remove({ name })} onclick={() => void remove(screen.id)}>
								<X size={20} aria-hidden="true" />
							</button>
						{:else}
							<span class="gap" aria-hidden="true"></span>
						{/if}
					</li>
				{/each}
			</ul>
			{#if silent}
				<p class="warn" role="status"><VolumeX size={20} aria-hidden="true" />{m.screens_no_sound()}</p>
			{:else if rows.length > 1}
				<p class="note">{m.screens_lined_up()}</p>
			{/if}
		</div>
	</div>
</section>

<style>
	.screens {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.body {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem 2rem;
		align-items: flex-start;
	}
	.add {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		flex: 1 1 16rem;
		min-width: 0;
		max-width: 24rem;
	}
	label {
		color: var(--muted);
		font-weight: 700;
	}
	.row {
		display: flex;
		gap: 0.6rem;
	}
	.code {
		flex: 1;
		min-width: 0;
		height: 3.5rem;
		box-sizing: border-box;
		padding: 0 1rem;
		border-radius: var(--radius);
		border: 2px solid var(--border-strong);
		background: var(--bg);
		color: var(--text);
		font-family: var(--font-display);
		font-size: 1.8rem;
		font-weight: 700;
		letter-spacing: 0.5em;
	}
	.code:focus-visible {
		border-color: var(--accent);
		outline: none;
	}
	.row .btn {
		min-height: 3.5rem;
		padding-inline: 1.5rem;
	}
	.note,
	.problem {
		margin: 0;
		font-size: var(--text-note);
		color: var(--muted);
	}
	.problem {
		color: var(--bad-text);
	}
	.side {
		flex: 999 1 18rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.list {
		min-width: 0;
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0.5rem 0.5rem 0.5rem 1rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	li.away {
		opacity: 0.62;
	}
	li :global(.kind) {
		flex: none;
		color: var(--muted);
	}
	.dot {
		flex: none;
		width: 0.625rem;
		height: 0.625rem;
		border-radius: 50%;
		background: var(--faint);
	}
	.dot.on {
		background: var(--good);
	}
	.words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.name {
		align-self: flex-start;
		max-width: 100%;
		min-height: var(--tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		font-weight: 700;
		text-align: start;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}
	.name-box {
		min-height: var(--tap);
		font-weight: 700;
	}
	.state {
		color: var(--muted);
		font-size: var(--text-note);
	}
	.plain {
		min-height: 0;
		cursor: default;
	}
	.delay {
		white-space: nowrap;
		font-family: var(--font-display);
		font-variant-numeric: tabular-nums;
	}
	.sound {
		color: var(--faint);
	}
	.sound.on {
		background: var(--accent-soft);
		color: var(--pink);
	}
	.gap {
		flex: none;
		width: var(--tap);
	}
	.warn {
		margin: 0;
		display: flex;
		gap: 0.6rem;
		align-items: center;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--warn-bg);
		border: 1px solid var(--warn-border);
		color: var(--gold);
		font-size: var(--text-note);
	}
</style>
