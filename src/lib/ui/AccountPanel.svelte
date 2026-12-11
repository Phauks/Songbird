<script lang="ts">
	// Settings > Account (approved accounts mockup, Trevor 2026-12-11: "Looks good!",
	// https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): the account's name and email, what it keeps,
	// then Sign out and Delete account. The signed-in devices are a section of their own
	// (AccountDevices.svelte); in a guest's sheet, `ondevices` adds a row that opens them. Signed out,
	// it offers the relay's sign-in page, which comes back to `back` after.
	import { account } from '#lib/client/account.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { accountName, MAX_ACCOUNT_NAME } from '#lib/core/accounts/accounts.ts';
	import { ChevronRight, CircleUserRound, LogOut, MonitorSmartphone, Trash } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		back,
		titled = true,
		ondevices
	}: {
		back: '/' | '/admin' | '/stage';
		/** In a sheet that already shows the title. */
		titled?: boolean;
		/** Opens the signed-in devices, where they are not a section of their own (a guest's sheet). */
		ondevices?: () => void;
	} = $props();

	$effect(() => void account.load());

	const view = $derived(account.view);
	let name = $state('');
	let confirming = $state(false);
	let busy = $state(false);
	$effect(() => {
		if (view) name = view.name;
	});


	async function rename() {
		const clean = accountName(name);
		if (!clean || clean === view?.name) {
			name = view?.name ?? name;
			return;
		}
		await account.rename(clean);
	}

	async function run(step: () => Promise<unknown>) {
		busy = true;
		await step();
		busy = false;
	}
</script>

<section class="card" aria-labelledby={titled ? 'account-title' : undefined} aria-label={titled ? undefined : m.account_title()}>
	{#if titled}<CardTitle id="account-title" icon={CircleUserRound}>{m.account_title()}</CardTitle>{/if}
	{#if view}
		<p class="sub">{m.account_sub()}</p>
		<SettingGroup>
			<SettingRow title={m.account_name()} note={m.account_name_note()}>
				{#snippet children(id)}
					<input
						type="text"
						class="textbox name"
						aria-labelledby={id}
						bind:value={name}
						onblur={rename}
						{@attach typing({ onenter: rename, maxGraphemes: MAX_ACCOUNT_NAME })}
					/>
				{/snippet}
			</SettingRow>
			<SettingRow title={m.account_email()}>
				<span class="value">{view.email}</span>
			</SettingRow>
		</SettingGroup>

		<SettingGroup title={m.account_saved()}>
			<SettingRow title={m.account_saved_liked()}><span class="value">{view.saved.liked}</span></SettingRow>
			<SettingRow title={m.account_saved_playlists()}><span class="value">{view.saved.playlists}</span></SettingRow>
			<SettingRow title={m.account_saved_history()}><span class="value">{m.account_saved_sessions({ count: view.saved.sessions })}</span></SettingRow>
			<SettingRow title={m.account_saved_gpu_key()}>
				<span class="value">{view.saved.gpuKey ? m.account_saved_key_yes() : m.account_saved_key_no()}</span>
			</SettingRow>
		</SettingGroup>


		{#if ondevices}
			<button type="button" class="open" onclick={ondevices}>
				<MonitorSmartphone size={22} aria-hidden="true" />
				<span class="words"><strong>{m.account_devices()}</strong><span class="note">{m.account_devices_count({ count: view.devices.length })}</span></span>
				<ChevronRight size={20} aria-hidden="true" />
			</button>
		{/if}

		<div class="actions">
			<button type="button" class="btn ghost" disabled={busy} onclick={() => run(() => account.signOut())}>
				<LogOut size={18} aria-hidden="true" />
				{m.account_sign_out()}
			</button>
			<button type="button" class="btn danger-soft" disabled={busy} onclick={() => (confirming = true)}>
				<Trash size={18} aria-hidden="true" />
				{m.account_delete()}
			</button>
		</div>
	{:else if account.answer}
		<p class="sub">{m.account_section_sub_signed_out()}</p>
		<p class="note">{m.account_sign_in_note()}</p>
		<div class="actions">
			<a class="btn primary" href={account.signInHref(back)}>{m.account_sign_in()}</a>
		</div>
	{/if}
</section>

{#if confirming && view}
	<Sheet title={m.account_delete_title()} onclose={() => (confirming = false)}>
		<p class="note">{m.account_delete_note()}</p>
		<div class="actions">
			<button type="button" class="btn ghost" onclick={() => (confirming = false)}>{m.account_delete_keep()}</button>
			<button
				type="button"
				class="btn danger"
				disabled={busy}
				onclick={() =>
					run(async () => {
						await account.delete();
						confirming = false;
					})}
			>
				{m.account_delete()}
			</button>
		</div>
	</Sheet>
{/if}

<style>
	.sub {
		margin: 0.25rem 0 1rem;
		color: var(--muted);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.4;
	}
	.value {
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.name {
		width: min(100%, 18rem);
	}
	.open {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		min-height: var(--tap);
		margin-top: 1.25rem;
		padding: 0.6rem 0.75rem;
		border: none;
		border-radius: var(--radius);
		background: var(--btn-fill);
		color: var(--muted);
		text-align: start;
	}
	.open .words {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 0.15rem;
	}
	.open strong {
		color: var(--text);
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		margin-top: 1.5rem;
	}
</style>
