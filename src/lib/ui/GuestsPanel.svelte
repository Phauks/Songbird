<script lang="ts">
	// Admin's Guests card (approved Admin mockup, 2026-12-03): the Wi-Fi address, "Let guests join
	// from anywhere" (box/join-access.ts), and the home screen note.
	import type { HelpTopicId } from '#lib/core/problems.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import { refusalWords } from '#lib/client/problem-words.ts';
	import InstallNote from '#lib/ui/InstallNote.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { live, hostKey, onhelp }: { live: RoomState | null; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();

	let remoteBusy = $state(false);
	let remoteError = $state<string | null>(null);

	async function setRemote(on: boolean) {
		remoteBusy = true;
		remoteError = null;
		try {
			const response = await fetch('/api/remote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ on })
			});
			const body = (await response.json().catch(() => ({}))) as { code?: unknown };
			if (!response.ok) remoteError = refusalWords(body);
		} catch {
			remoteError = m.common_server_unreachable();
		} finally {
			remoteBusy = false;
		}
	}
</script>

<section class="card guests" aria-labelledby="guests-title">
	<h2 id="guests-title">{m.admin_guests_title()}</h2>
	{#if live}
		<p class="note"><ParaglideMessage message={m.admin_on_wifi} inputs={{ address: live.join.local ?? m.admin_no_network() }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>
		<label class="check">
			<input type="checkbox" checked={!!live.join.remote} disabled={remoteBusy} onchange={(event) => setRemote(event.currentTarget.checked)} />
			{m.admin_join_anywhere()}
		</label>
		{#if remoteBusy}<span class="note" role="status">{m.admin_starting()}</span>{/if}
		{#if live.join.remote}<p class="note"><ParaglideMessage message={m.admin_from_anywhere} inputs={{ address: live.join.remote }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>{/if}
		<InstallNote join={live.join} onhelp={() => onhelp('fixed-address')} />
		{#if remoteError}<p class="error" role="alert">{remoteError}</p>{/if}
	{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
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
	.error {
		margin: 0;
		color: var(--danger);
	}
</style>
