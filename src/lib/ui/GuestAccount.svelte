<script lang="ts">
	// The account on the guest page (approved accounts mockup, Trevor 2026-12-11): a place at the foot
	// of the side menu on wide screens (`rail`), an icon in the top bar on narrow ones. Either opens
	// Account in a sheet, where a guest signs in so their Liked songs follow them to every device.
	// Signed-in devices open in the same sheet (approved mockup, Trevor 2026-12-11).
	import { account } from '#lib/client/account.svelte.ts';
	import { ChevronLeft, CircleUserRound } from '#lib/ui/icons.ts';
	import AccountPanel from '#lib/ui/AccountPanel.svelte';
	import AccountDevices from '#lib/ui/AccountDevices.svelte';
	import RailPlace from '#lib/ui/kit/RailPlace.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { rail = false }: { rail?: boolean } = $props();

	let open = $state(false);
	/** The sheet shows Account, or the signed-in devices opened from it (guests have no Settings). */
	let devices = $state(false);
	const label = $derived(account.view?.name ?? m.account_sign_in());
	$effect(() => void account.load());
</script>

{#if rail}
	<RailPlace icon={CircleUserRound} {label} onclick={() => (open = true)} />
{:else}
	<button type="button" class="btn icon" aria-label={label} title={label} onclick={() => (open = true)}>
		<CircleUserRound size={22} aria-hidden="true" />
	</button>
{/if}

{#if open}
	<Sheet
		title={devices ? m.account_devices() : m.account_title()}
		onclose={() => {
			open = false;
			devices = false;
		}}
	>
		{#if devices}
			<button type="button" class="btn ghost back" onclick={() => (devices = false)}><ChevronLeft size={18} aria-hidden="true" />{m.account_title()}</button>
			<AccountDevices titled={false} />
		{:else}
			<AccountPanel back="/" titled={false} ondevices={() => (devices = true)} />
		{/if}
	</Sheet>
{/if}

<style>
	.back {
		align-self: flex-start;
		margin-bottom: 0.5rem;
	}
</style>
