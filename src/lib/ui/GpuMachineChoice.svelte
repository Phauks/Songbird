<script lang="ts">
	// The Machines part of the Rented GPU card, from the "Rented GPU · new settings" mockup
	// (https://claude.ai/artifact/U8pbFfp1eo1J7oamNNJDB6) after Trevor asked for it (2026-12-04: "i
	// didn't see ability to choose what kind of gpu i could get, or the rate"): Budget, Fast or
	// Custom; the price limit an hour; newer cards first; Server location by country; machines to
	// start at once, 1 to 3 (Trevor, 2026-12-05); and the cards
	// allowed, grouped by RTX series, with speed against an RTX 3060 and today's lowest price.
	// Changing the price or the cards switches to Custom. Rules: src/lib/core/prep/rented-gpu.ts.
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import Stepper from '#lib/ui/kit/Stepper.svelte';
	import { allowedCards, CUSTOM_TIER, gpuTier, machineChoice, stepGpuLimit, type RentedGpuSettings } from '#lib/core/prep/rented-gpu.ts';
	import { WORKER_PROFILE } from '#lib/core/prep/worker-profile.ts';
	import { formatDollars, language } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		settings: s,
		hostKey,
		busy,
		set
	}: { settings: RentedGpuSettings; hostKey: string; busy: boolean; set: (change: Partial<RentedGpuSettings>) => void } = $props();

	/**
	 * Countries in the pick list, by two-letter code; names come from the browser in the screen's
	 * language. One dropdown (Trevor, 2026-12-04: "server location, let's just make it a dropdown").
	 */
	const COUNTRIES = ['US', 'CA', 'MX', 'CZ', 'DE', 'GB', 'JP', 'KR', 'AR', 'AT', 'AU', 'BE', 'BG', 'BR', 'CH', 'CL', 'DK', 'ES', 'FI', 'FR', 'HK', 'HU', 'IE', 'IL', 'IN', 'IT', 'NL', 'NO', 'NZ', 'PL', 'PT', 'RO', 'SE', 'SG', 'TH', 'TR', 'TW', 'UA', 'VN', 'ZA'];

	const names = $derived(new Intl.DisplayNames([language()], { type: 'region' }));
	const countryName = (code: string) => names.of(code) ?? code;
	const list = (items: string[]) => new Intl.ListFormat(language(), { type: 'conjunction' }).format(items);

	const custom = $derived(s.tier === CUSTOM_TIER);
	const choice = $derived(machineChoice(s));
	const allowed = $derived(new Set(allowedCards(s)));

	/**
	 * Today's lowest price an hour per card, asked when the card opens and when the countries
	 * change; not on every status refresh, which spent the provider's daily search allowance
	 * (2026-12-04). The relay keeps prices 15 minutes too.
	 */
	let prices = $state<Record<string, number> | null>(null);
	const countriesKey = $derived(s.countries.join());
	$effect(() => {
		void countriesKey;
		if (!hostKey) return;
		let current = true;
		fetch('/api/gpu/cards', { headers: { 'x-songbird-key': hostKey } })
			.then((response) => (response.ok ? response.json() : null))
			.then((answer: { prices?: Record<string, number> } | null) => {
				if (current) prices = answer?.prices ?? {};
			})
			.catch(() => current && (prices = {}));
		return () => {
			current = false;
		};
	});

	const presetName = $derived(s.tier === 'fast' ? m.gpu_preset_fast() : s.tier === 'budget' ? m.gpu_preset_budget() : m.gpu_preset_custom());
	const presetNote = $derived(
		s.tier === 'fast'
			? m.gpu_preset_fast_note({ price: formatDollars(gpuTier(s).maxDollarsPerHour) })
			: custom
				? m.gpu_preset_custom_note()
				: m.gpu_preset_budget_note({ price: formatDollars(gpuTier(s).maxDollarsPerHour) })
	);

	/** Switches to Custom from a preset, keeping the preset's price and cards, plus `change`. */
	function customize(change: Partial<RentedGpuSettings>) {
		set({ tier: CUSTOM_TIER, maxDollarsPerHour: choice.maxDollarsPerHour, gpus: choice.gpus, ...change });
	}

	function pickPreset(tier: string) {
		if (tier === CUSTOM_TIER) customize({});
		else set({ tier });
	}

	/** Allows or removes cards. Removing every card is not allowed: some card must stay. */
	function toggleCards(names: string[], on: boolean) {
		const next = new Set(allowed);
		for (const name of names) {
			if (on) next.add(name);
			else next.delete(name);
		}
		if (!next.size) return;
		customize({ gpus: WORKER_PROFILE.cards.map((card) => card.name).filter((name) => next.has(name)) });
	}

	/** One country, or none for any; "only this country" goes off with none. */
	function pickCountry(code: string) {
		set(code ? { countries: [code] } : { countries: [], onlyCountries: false });
	}

	const groups = $derived(
		[...new Set(WORKER_PROFILE.cards.map((card) => card.series))].map((series) => {
			const cards = WORKER_PROFILE.cards.filter((card) => card.series === series);
			const on = cards.filter((card) => allowed.has(card.name)).length;
			return { series, cards, on, all: on === cards.length };
		})
	);

	const picked = $derived(s.countries.map(countryName));
	const locationNote = $derived(
		!s.countries.length
			? m.gpu_location_note_any()
			: s.onlyCountries
				? m.gpu_location_note_only({ countries: list(picked) })
				: m.gpu_location_note_first({ countries: list(picked) })
	);
	/** Every country, by name in the screen's language; one picked before stays listed. */
	const countries = $derived([...new Set([...COUNTRIES, ...s.countries])].sort((a, b) => countryName(a).localeCompare(countryName(b), language())));

	function speedWords(speed: number | null): string {
		if (speed === null) return m.gpu_card_speed_unknown();
		return m.gpu_card_speed({ times: new Intl.NumberFormat(language(), { maximumFractionDigits: 1 }).format(speed) });
	}

	function priceWords(name: string): string {
		if (!prices) return '';
		const price = prices[name];
		return price === undefined ? m.gpu_card_price_none() : m.gpu_card_price({ price: formatDollars(price) });
	}
</script>

<!-- The whole section folds away (Trevor, 2026-12-05: "allow machines submenu to be collapsable"); folded, it shows the preset. -->
<Fold title={m.gpu_machines()} summary={presetName} remember="gpu-machines">
	<SettingGroup>
		<SettingRow title={m.gpu_preset()} note={presetNote}>
			<Choices
				label={m.gpu_preset()}
				items={[
					{ value: 'budget', label: m.gpu_preset_budget() },
					{ value: 'fast', label: m.gpu_preset_fast() },
					{ value: CUSTOM_TIER, label: m.gpu_preset_custom() }
				]}
				value={s.tier}
				onpick={pickPreset}
				disabled={busy}
				look="segments"
			/>
		</SettingRow>
		<SettingRow sub title={m.gpu_limit_price()}>
			<Stepper
				label={m.gpu_limit_price()}
				value={formatDollars(choice.maxDollarsPerHour)}
				downLabel={m.gpu_less({ name: m.gpu_limit_price() })}
				upLabel={m.gpu_more({ name: m.gpu_limit_price() })}
				canDown={!busy && stepGpuLimit('maxDollarsPerHour', choice.maxDollarsPerHour, -1) !== choice.maxDollarsPerHour}
				canUp={!busy && stepGpuLimit('maxDollarsPerHour', choice.maxDollarsPerHour, 1) !== choice.maxDollarsPerHour}
				ondown={() => customize({ maxDollarsPerHour: stepGpuLimit('maxDollarsPerHour', choice.maxDollarsPerHour, -1) })}
				onup={() => customize({ maxDollarsPerHour: stepGpuLimit('maxDollarsPerHour', choice.maxDollarsPerHour, 1) })}
			/>
		</SettingRow>
		<SwitchRow title={m.gpu_newer()} note={m.gpu_newer_note()} checked={s.preferNewer} disabled={busy} onclick={() => set({ preferNewer: !s.preferNewer })} />
		<SettingRow title={m.gpu_location()}>
			{#snippet children(id)}
				<select aria-labelledby={id} value={s.countries[0] ?? ''} disabled={busy} onchange={(event) => pickCountry(event.currentTarget.value)}>
					<option value="">{m.gpu_location_any()}</option>
					{#each countries as code (code)}
						<option value={code}>{countryName(code)}</option>
					{/each}
				</select>
			{/snippet}
		</SettingRow>
		<SwitchRow
			sub
			title={m.gpu_location_only()}
			note={locationNote}
			checked={s.onlyCountries}
			disabled={busy || !s.countries.length}
			onclick={() => set({ onlyCountries: !s.onlyCountries })}
		/>
		<SettingRow title={m.gpu_race()} note={m.gpu_race_note()}>
			<Stepper
				label={m.gpu_race()}
				value={m.gpu_race_value({ count: s.raceMachines })}
				downLabel={m.gpu_less({ name: m.gpu_race() })}
				upLabel={m.gpu_more({ name: m.gpu_race() })}
				canDown={!busy && stepGpuLimit('raceMachines', s.raceMachines, -1) !== s.raceMachines}
				canUp={!busy && stepGpuLimit('raceMachines', s.raceMachines, 1) !== s.raceMachines}
				ondown={() => set({ raceMachines: stepGpuLimit('raceMachines', s.raceMachines, -1) })}
				onup={() => set({ raceMachines: stepGpuLimit('raceMachines', s.raceMachines, 1) })}
			/>
		</SettingRow>
		<Fold title={m.gpu_cards({ count: allowed.size })} remember="gpu-cards" open={false}>
			<div class="cards">
				{#each groups as group (group.series)}
					<div class="group">
						<div class="group-head">
							<Checkbox checked={group.all} disabled={busy} onchange={(on) => toggleCards(group.cards.map((card) => card.name), on)} tone="strong">
								{m.gpu_cards_series({ series: group.series })}
							</Checkbox>
							<span class="count">{m.gpu_cards_count({ allowed: group.on, all: group.cards.length })}</span>
						</div>
						{#each group.cards as card (card.name)}
							<div class="card-row">
								<Checkbox checked={allowed.has(card.name)} disabled={busy} onchange={(on) => toggleCards([card.name], on)} tone={allowed.has(card.name) ? undefined : 'muted'}>
									{card.name}
								</Checkbox>
								<span class="speed">{speedWords(card.speedVs3060)}</span>
								<span class="price">{priceWords(card.name)}</span>
							</div>
						{/each}
					</div>
				{/each}
			</div>
			<p class="foot">{m.gpu_cards_note()}</p>
		</Fold>
	</SettingGroup>
</Fold>

<style>
	.count,
	.speed,
	.price {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.cards {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		padding: 0.4rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.group-head,
	.card-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 0 0.75rem;
		min-height: var(--tap);
	}
	.card-row {
		grid-template-columns: minmax(0, 1fr) 7rem 9rem;
		padding-left: 1.25rem;
	}
	.speed,
	.price {
		text-align: end;
		white-space: nowrap;
	}
	@media (max-width: 30rem) {
		/* On narrow screens the speed and price go under the card's name. */
		.card-row {
			grid-template-columns: minmax(0, 1fr) auto;
			padding-left: 0.5rem;
		}
		.price {
			grid-column: 2;
		}
		.speed {
			grid-column: 2;
			grid-row: 1;
		}
		.price {
			grid-row: 2;
		}
	}
	.foot {
		margin: 0.5rem 0 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text-soft);
		font-size: var(--text-note);
	}
</style>
