<script lang="ts">
	// Admin's "Guests joining" card, in the three states of the approved mockup (Trevor,
	// 2026-12-04, https://claude.ai/artifact/Aeoz24yiM4fW6T8rxpesex): through the relay with
	// tonight's code, fallen back to another way with "Try again", and Wi-Fi only. "Change how
	// guests join" opens Where things run (WhereThingsRun.svelte).
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { refusalWords } from '#lib/client/problem-words.ts';
	import { placeName } from '#lib/client/words.ts';
	import type { JoinAddresses } from '#lib/core/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import InstallNote from '#lib/ui/InstallNote.svelte';
	import WhereThingsRun from '#lib/ui/WhereThingsRun.svelte';

	let { join, hostKey, onhelp }: { join: JoinAddresses; hostKey: string; onhelp: () => void } = $props();

	let busy = $state(false);
	let error = $state<string | null>(null);
	let placing = $state(false);

	/** Turns join from anywhere on or off; `again` starts from the top of the host's order. */
	async function setRemote(on: boolean, extra: { again?: boolean; newCode?: boolean } = {}) {
		busy = true;
		error = null;
		try {
			const response = await fetch('/api/remote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ on, ...extra })
			});
			const body = (await response.json().catch(() => ({}))) as { code?: unknown };
			if (!response.ok) error = refusalWords(body);
		} catch {
			error = m.common_server_unreachable();
		} finally {
			busy = false;
		}
	}

	const fellBack = $derived(!!join.remote && !!join.via && !!join.preferred && join.via !== join.preferred);
</script>

<p class="note">
	<ParaglideMessage message={m.admin_on_wifi} inputs={{ address: join.local ?? m.admin_no_network() }}
		>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage
	>
</p>
<label class="check">
	<input type="checkbox" checked={!!join.remote} disabled={busy} onchange={(event) => setRemote(event.currentTarget.checked)} />
	{m.admin_join_anywhere()}
</label>
{#if busy}<span class="note" role="status">{m.admin_starting()}</span>{/if}
{#if join.remote}
	<p class="note">
		<ParaglideMessage message={m.admin_from_anywhere} inputs={{ address: join.remote }}
			>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage
		>
	</p>
	{#if join.code}<p class="note">{m.admin_relay_code({ code: join.code })}</p>{/if}
	{#if fellBack}
		<p class="fell">
			{m.admin_fell_back({ preferred: placeName(join.preferred!), via: placeName(join.via!) })}
			{#if !join.fixed}{m.admin_fell_back_changes()}{/if}
		</p>
		<button class="btn" disabled={busy} onclick={() => setRemote(true, { again: true })}>{m.admin_try_again({ place: placeName(join.preferred!) })}</button>
	{:else}
		<InstallNote {join} {onhelp} />
	{/if}
{:else if !busy}
	<p class="note">{m.admin_wifi_only_note()}</p>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}
<button class="link" onclick={() => (placing = true)}>{m.admin_change_how_join()}</button>

{#if placing}
	<WhereThingsRun
		{hostKey}
		{join}
		onclose={() => (placing = false)}
		onhelp={() => {
			placing = false;
			onhelp();
		}}
		onnewcode={() => setRemote(true, { newCode: true })}
	/>
{/if}

<style>
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.addr {
		color: var(--text);
		font-weight: 700;
		word-break: break-all;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		flex: none;
		accent-color: var(--accent);
	}
	.fell {
		margin: 0.4rem 0 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: #3a3016;
		color: var(--gold);
		font-size: 0.9rem;
	}
	.btn {
		align-self: flex-start;
		margin-top: 0.4rem;
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
	.link {
		align-self: flex-start;
		border: 0;
		background: none;
		padding: 0;
		min-height: var(--tap);
		color: var(--blue);
		text-decoration: underline;
		font: inherit;
	}
</style>
