<script lang="ts">
	// Admin's "Guests joining" card, in the three states of the approved mockup (Trevor,
	// 2026-12-04, /mnt/project-files/songbird/screens/relay-only/): open on the relay with
	// tonight's code, connecting, and the relay out of reach. Every guest joins through the relay
	// (Trevor, 2026-12-04: "let's just have it all go through the durable object").
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { refusalWords } from '#lib/client/problem-words.ts';
	import type { JoinAddresses } from '#lib/core/room/queue.ts';
	import type { Problem } from '#lib/core/errors/problems.ts';
	import { m } from '#lib/paraglide/messages.js';
	import InstallNote from '#lib/ui/InstallNote.svelte';

	let { join, problems, hostKey, onhelp }: { join: JoinAddresses; problems: readonly Problem[]; hostKey: string; onhelp: () => void } = $props();

	let busy = $state(false);
	let error = $state<string | null>(null);

	/** "Try again" connects to the relay now; "Make a new code" drops tonight's code first. */
	async function connect(change: { again?: boolean; newCode?: boolean }) {
		busy = true;
		error = null;
		try {
			const response = await fetch('/api/remote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify(change)
			});
			// The relay-failed problem says the rest; only other refusals need words here.
			const body = (await response.json().catch(() => ({}))) as { code?: unknown };
			if (!response.ok && body.code !== 'relay-failed') error = refusalWords(body);
		} catch {
			error = m.common_server_unreachable();
		} finally {
			busy = false;
		}
	}

	/** Out of reach once the room server has said so; until then it is still connecting. */
	const unreachable = $derived(!join.url && problems.some((problem) => problem.code === 'relay-failed'));
	/** "Phones join at" shows the address without https://, as the TV does. */
	const shown = $derived(join.url?.replace(/^https?:\/\//, '') ?? '');
</script>

{#if join.url}
	<p class="note">
		<ParaglideMessage message={m.admin_join_at} inputs={{ address: shown }}
			>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage
		>
	</p>
	{#if join.code}<p class="note">{m.admin_relay_code({ code: join.code })}</p>{/if}
	<InstallNote {join} />
	<button class="btn" disabled={busy} onclick={() => connect({ newCode: true })}>{m.admin_new_code()}</button>
{:else if unreachable}
	<p class="fell">{m.admin_relay_unreachable()}</p>
	<button class="btn" disabled={busy} onclick={() => connect({ again: true })}>{m.common_try_again()}</button>
	<button class="link" onclick={onhelp}>{m.admin_relay_help()}</button>
{:else}
	<p class="note" role="status">{m.admin_relay_connecting()}</p>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.addr {
		color: var(--text);
		font-weight: 700;
		word-break: break-all;
	}
	.fell {
		margin: 0.4rem 0 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--warn-bg);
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
