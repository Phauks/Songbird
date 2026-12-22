<script lang="ts">
	// Settings > Signed-in devices (approved accounts mockup, Trevor 2026-12-11: signed-in devices
	// "should be separate area in the account settings", then "looks good";
	// https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): one row per device, with when it signed in
	// and when it was last used, each on its own line. This device is marked; every other one has
	// Sign out.
	import { account } from '#lib/client/account.svelte.ts';
	import { regionalLanguage } from '#lib/client/language.svelte.ts';
	import { LogOut, MonitorSmartphone } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/** In a sheet that already shows the title. */
	let { titled = true }: { titled?: boolean } = $props();

	$effect(() => void account.load());

	const view = $derived(account.view);
	let busy = $state(false);

	function day(at: number): string {
		return new Date(at).toLocaleDateString(regionalLanguage(), { month: 'short', day: 'numeric', year: 'numeric' });
	}

	async function signOut(id: string) {
		busy = true;
		await account.signOutDevice(id);
		busy = false;
	}
</script>

<section class="card" aria-labelledby={titled ? 'account-devices-title' : undefined} aria-label={titled ? undefined : m.account_devices()}>
	{#if titled}<CardTitle id="account-devices-title" icon={MonitorSmartphone}>{m.account_devices()}</CardTitle>{/if}
	{#if view}
		<p class="sub">{m.account_devices_sub()}</p>
		<SettingGroup>
			{#each view.devices as device (device.id)}
				<div class="device">
					<MonitorSmartphone size={22} aria-hidden="true" />
					<span class="words">
						<strong>{device.device}</strong>
						{#if device.current}<span class="here">{m.account_this_device()}</span>{/if}
						<span class="note">{m.account_signed_in_on({ date: day(device.at) })}</span>
						{#if !device.current}<span class="note">{m.account_last_used({ date: day(device.lastAt) })}</span>{/if}
					</span>
					{#if !device.current}
						<button type="button" class="btn ghost" aria-label={m.account_sign_out_device({ device: device.device })} disabled={busy} onclick={() => signOut(device.id)}>
							<LogOut size={18} aria-hidden="true" />
							{m.account_sign_out()}
						</button>
					{/if}
				</div>
			{/each}
		</SettingGroup>
	{/if}
</section>

<style>
	.sub {
		margin: 0.25rem 0 1rem;
		color: var(--muted);
	}
	.device {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
		color: var(--muted);
	}
	.words {
		display: flex;
		flex: 1;
		min-width: 0;
		flex-direction: column;
		gap: 0.2rem;
	}
	strong {
		color: var(--text);
		font-weight: 600;
	}
	.note {
		font-size: var(--text-note);
		line-height: 1.4;
	}
	.here {
		color: var(--good-text);
		font-size: var(--text-note);
		font-weight: 700;
	}
</style>
