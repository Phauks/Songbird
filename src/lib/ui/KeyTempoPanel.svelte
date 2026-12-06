<script lang="ts">
	// Key and tempo of the song on stage, beside the player and the mixer in Mixer, one short row
	// each (approved Mixer mockup, Trevor 2026-12-06). Key goes 12 steps each way and tempo from
	// 0.5x to 1.5x (core/playback/key-tempo.ts); there are no key and tempo settings.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent, formatSigned } from '#lib/client/language.svelte.ts';
	import { KEY_RANGE, RATE_LIMITS, ROUGH_BELOW_RATE, roughTempo, stepKey, stepRate } from '#lib/core/playback/key-tempo.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { Settings } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import StepRow from '#lib/ui/kit/StepRow.svelte';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Info from '@lucide/svelte/icons/info';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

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
			<!-- The sound's settings are in Settings (approved "One place for settings" mockup, 2026-12-05). -->
			<button class="btn icon" aria-label={m.mix_sound_settings()} title={m.mix_sound_settings()} onclick={() => hostPlace.reveal('soundSettings')}><Settings size={20} aria-hidden="true" /></button>
		</div>
		<StepRow
			name={m.admin_mix_key()}
			value={formatSigned(live.mix.key)}
			detail={keyDetail(live.mix.key)}
			changed={live.mix.key !== 0}
			upLabel={m.admin_key_up()}
			downLabel={m.admin_key_down()}
			resetLabel={m.admin_key_reset()}
			canUp={live.mix.key < KEY_RANGE}
			canDown={live.mix.key > -KEY_RANGE}
			onup={() => send({ key: stepKey(live.mix.key, 1) })}
			ondown={() => send({ key: stepKey(live.mix.key, -1) })}
			onreset={() => send({ key: 0 })}
		/>
		<StepRow
			name={m.admin_mix_tempo()}
			value={m.admin_tempo_value({ rate: formatDecimal(live.mix.tempo, 2) })}
			detail={tempoDetail(live.mix.tempo)}
			changed={live.mix.tempo !== 1}
			upLabel={m.admin_tempo_faster()}
			downLabel={m.admin_tempo_slower()}
			resetLabel={m.admin_tempo_reset()}
			canUp={live.mix.tempo < RATE_LIMITS.max}
			canDown={live.mix.tempo > RATE_LIMITS.min}
			onup={() => send({ tempo: stepRate(live.mix.tempo, 1) })}
			ondown={() => send({ tempo: stepRate(live.mix.tempo, -1) })}
			onreset={() => send({ tempo: 1 })}
		/>
		{#if roughTempo(live.mix.tempo)}
			<p class="hint"><Info size={18} aria-hidden="true" />{m.mix_tempo_rough({ rate: m.admin_tempo_value({ rate: formatDecimal(ROUGH_BELOW_RATE, 2) }) })}</p>
		{/if}
	</section>
{/if}

<style>
	.keytempo {
		container-type: inline-size;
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
