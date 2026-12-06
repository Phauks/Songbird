<script lang="ts">
	// Key and tempo of the song on stage, beside the player and the mixer in Mixer, one short row
	// each (approved Mixer mockup, Trevor 2026-12-06). Steps follow the room's key and tempo
	// settings (core/playback/key-tempo.ts); those settings are in Settings, under Sound.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent, formatSigned } from '#lib/client/language.svelte.ts';
	import { ROUGH_BELOW_RATE, roughTempo, stepKey, stepRate } from '#lib/core/playback/key-tempo.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { Settings } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import StepRow from '#lib/ui/kit/StepRow.svelte';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Info from '@lucide/svelte/icons/info';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const keyTempo = $derived(live?.keyTempo ?? null);
	const keyOn = $derived(!!keyTempo?.key);
	const tempoOn = $derived(!!keyTempo?.tempo);

	function send(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}

	function keyDetail(key: number): string {
		if (key === 0) return m.mix_key_original();
		return key > 0 ? m.mix_key_up_steps({ count: key }) : m.mix_key_down_steps({ count: -key });
	}

	function tempoDetail(rate: number): string {
		if (rate === 1) return m.mix_tempo_original();
		const percent = formatPercent(Math.abs(rate - 1));
		return rate > 1 ? m.mix_tempo_faster({ percent }) : m.mix_tempo_slower({ percent });
	}
</script>

{#if live}
	<section class="card keytempo" aria-labelledby="key-tempo-title">
		<div class="head">
			<CardTitle id="key-tempo-title" icon={Gauge}>{m.mix_key_tempo()}</CardTitle>
			<!-- Even volume and the key and tempo settings are in Settings (approved "One place for settings" mockup, 2026-12-05). -->
			<button class="btn icon" aria-label={m.mix_sound_settings()} title={m.mix_sound_settings()} onclick={() => hostPlace.reveal('soundSettings')}><Settings size={20} aria-hidden="true" /></button>
		</div>
		{#if keyTempo && (keyOn || tempoOn)}
			{#if keyOn}
				<StepRow
					name={m.admin_mix_key()}
					value={formatSigned(live.mix.key)}
					detail={keyDetail(live.mix.key)}
					changed={live.mix.key !== 0}
					upLabel={m.admin_key_up()}
					downLabel={m.admin_key_down()}
					resetLabel={m.admin_key_reset()}
					canUp={live.mix.key < keyTempo.keyRange}
					canDown={live.mix.key > -keyTempo.keyRange}
					onup={() => send({ key: stepKey(keyTempo, live.mix.key, 1) })}
					ondown={() => send({ key: stepKey(keyTempo, live.mix.key, -1) })}
					onreset={() => send({ key: 0 })}
				/>
			{/if}
			{#if tempoOn}
				<StepRow
					name={m.admin_mix_tempo()}
					value={m.admin_tempo_value({ rate: formatDecimal(live.mix.tempo, 2) })}
					detail={tempoDetail(live.mix.tempo)}
					changed={live.mix.tempo !== 1}
					upLabel={m.admin_tempo_faster()}
					downLabel={m.admin_tempo_slower()}
					resetLabel={m.admin_tempo_reset()}
					canUp={live.mix.tempo < keyTempo.maxRate}
					canDown={live.mix.tempo > keyTempo.minRate}
					onup={() => send({ tempo: stepRate(keyTempo, live.mix.tempo, 1) })}
					ondown={() => send({ tempo: stepRate(keyTempo, live.mix.tempo, -1) })}
					onreset={() => send({ tempo: 1 })}
				/>
				{#if roughTempo(live.mix.tempo)}
					<p class="hint"><Info size={18} aria-hidden="true" />{m.mix_tempo_rough({ rate: m.admin_tempo_value({ rate: formatDecimal(ROUGH_BELOW_RATE, 2) }) })}</p>
				{/if}
			{/if}
		{:else}
			<p class="hint"><Info size={18} aria-hidden="true" />{m.admin_keytempo_off()}</p>
		{/if}
	</section>
{/if}

<style>
	.keytempo {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.hint {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
