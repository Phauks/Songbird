<script lang="ts">
	// Settings > Account (approved accounts mockup, Trevor 2026-12-11: "Looks good!",
	// https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): the account's name and email, what it keeps,
	// the devices signed in to it with Sign out for each, then Sign out and Delete account. Signed out,
	// it offers the relay's sign-in page, which comes back to `back` after.
	import { account } from '#lib/client/account.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { accountName, MAX_ACCOUNT_NAME } from '#lib/core/accounts/accounts.ts';
	import { CircleUserRound, LogOut, MonitorSmartphone, Trash } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { back }: { back: '/' | '/admin' | '/stage' } = $props();

	$effect(() => void account.load());

	const view = $derived(account.view);
	let name = $state('');
	let confirming = $state(false);
	let busy = $state(false);
	$effect(() => {
		if (view) name = view.name;
	});

	function day(at: number): string {
		return new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric', year: 'numeric' });
	}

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

<section class="card" aria-labelledby="account-title">
	<CardTitle id="account-title" icon={CircleUserRound}>{m.account_title()}</CardTitle>
	{#if view}
		<p class="sub">{m.account_sub()}</p>
		<SettingGroup>
			<SettingRow title={m.account_name()} note={m.account_name_note()}>
				{#snippet children(id)}
					<input
						type="text"
						class="name"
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

		<SettingGroup title={m.account_devices()}>
			{#each view.devices as device (device.id)}
				<div class="device">
					<MonitorSmartphone size={22} aria-hidden="true" />
					<span class="words">
						<strong>{device.device}</strong>
						<span class="note">
							{#if device.current}{m.account_this_device()}. {/if}{m.account_signed_in_on({ date: day(device.at) })}{#if !device.current}. {m.account_last_used({ date: day(device.lastAt) })}{/if}
						</span>
					</span>
					{#if !device.current}
						<button
							type="button"
							class="btn icon"
							aria-label={m.account_sign_out_device({ device: device.device })}
							title={m.account_sign_out_device({ device: device.device })}
							disabled={busy}
							onclick={() => run(() => account.signOutDevice(device.id))}
						>
							<LogOut size={20} aria-hidden="true" />
						</button>
					{/if}
				</div>
			{/each}
		</SettingGroup>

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
	.device {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
		color: var(--muted);
	}
	.device .words {
		display: flex;
		flex: 1;
		min-width: 0;
		flex-direction: column;
		gap: 0.15rem;
	}
	.device strong {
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
