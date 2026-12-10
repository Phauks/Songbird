<script lang="ts">
	// Key and tempo of the song on stage, beside the player and the mixer in Mixer, one short row
	// each (approved Mixer mockup, Trevor 2026-12-06). Key goes 12 steps each way and tempo from
	// 0.5x to 1.5x (core/playback/key-tempo.ts); there are no key and tempo settings. Only the values
	// show, with no words under them and no note on slow tempos (Trevor, 2026-12-07: "remove Below
	// 0.75x, the music can sound less natural. Original key and faster, original").
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatSigned } from '#lib/client/language.svelte.ts';
	import { KEY_RANGE, RATE_LIMITS, stepKey, stepRate } from '#lib/core/playback/key-tempo.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import StepRow from '#lib/ui/kit/StepRow.svelte';
	import Gauge from '@lucide/svelte/icons/gauge';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	function send(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}
</script>

{#if live}
	<section class="card keytempo" aria-labelledby="key-tempo-title">
		<!-- No settings button: the sound's settings are in Settings (Trevor, 2026-12-07: "remove settings cog from key and tempo"). -->
		<CardTitle id="key-tempo-title" icon={Gauge}>{m.mix_key_tempo()}</CardTitle>
		<StepRow
			name={m.admin_mix_key()}
			value={formatSigned(live.mix.key)}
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
	</section>
{/if}

<style>
	.keytempo {
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
</style>
