<script lang="ts">
	// Admin's "Suggestions" card, from the approved Admin Suggestions mockup (Trevor, 2026-12-03):
	// which lists phones get, the largest key change, how long voices are kept, outside sources,
	// songs to prepare ahead and each singer's voice with Forget.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { KEY_SHIFTS, type PrepareView, type SuggestSettings } from '#lib/core/suggest/messages.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { voiceLine } from '#lib/ui/suggest-format.ts';
	import { joinNames } from '#lib/ui/library-format.ts';

	let { room }: { room: RoomConnection | null } = $props();

	$effect(() => {
		if (room?.connected) room.send({ type: 'suggestAdmin' });
	});

	const view = $derived(room?.suggestAdmin ?? null);
	const settings = $derived(view?.settings ?? null);

	function set(change: Partial<SuggestSettings>) {
		room?.send({ type: 'suggestSettings', settings: change });
	}

	function why(p: PrepareView): string {
		switch (p.why.kind) {
			case 'suggested':
				return m.admin_suggest_why_to({ names: joinNames(p.why.to) });
			case 'popular':
				return m.admin_suggest_why_popular();
			case 'similar':
				return m.admin_suggest_why_similar({ artist: p.why.artist });
		}
	}

	const SOURCES = [
		{ id: 'listenbrainz', name: () => m.admin_suggest_lb(), detail: () => m.admin_suggest_lb_detail() },
		{ id: 'wikidata', name: () => m.admin_suggest_wd(), detail: () => m.admin_suggest_wd_detail() }
	] as const;
</script>

<section class="card suggest" aria-labelledby="suggest-title">
	<CardTitle id="suggest-title">{m.admin_tab_suggestions()}</CardTitle>
	{#if !settings || !view}
		<p class="note">{m.library_loading()}</p>
	{:else}
		<SettingGroup title={m.admin_suggest_phones()}>
			<SwitchRow title={m.admin_suggest_fits()} checked={settings.fits} onclick={() => set({ fits: !settings.fits })} />
			<SwitchRow title={m.admin_suggest_taste()} checked={settings.taste} onclick={() => set({ taste: !settings.taste })} />
			<SwitchRow title={m.admin_suggest_range()} checked={settings.rangeCheck} onclick={() => set({ rangeCheck: !settings.rangeCheck })} />
			<SettingRow title={m.admin_suggest_keys()} note={m.admin_suggest_keys_note()}>
				<Choices
					look="segments"
					label={m.admin_suggest_keys()}
					value={settings.maxKeyShift}
					items={KEY_SHIFTS.map((keys) => ({ value: keys, label: keys ? m.admin_suggest_keys_n({ keys }) : m.admin_suggest_keys_none() }))}
					onpick={(keys) => set({ maxKeyShift: keys })}
				/>
			</SettingRow>
			<SettingRow title={m.admin_suggest_remember()}>
				<Choices
					look="segments"
					label={m.admin_suggest_remember()}
					value={settings.remember}
					items={[
						{ value: 'night', label: m.admin_suggest_tonight() },
						{ value: 'always', label: m.admin_suggest_always() }
					] as const}
					onpick={(remember) => set({ remember })}
				/>
			</SettingRow>
		</SettingGroup>

		<SettingGroup title={m.admin_suggest_sources()} note={m.admin_suggest_privacy()}>
			{#each SOURCES as source (source.id)}
				<SwitchRow title={source.name()} note={source.detail()} checked={settings[source.id]} onclick={() => set({ [source.id]: !settings[source.id] })} />
			{/each}
		</SettingGroup>

		<SettingGroup title={m.admin_suggest_prepare()} note={view.prepare.length ? undefined : m.admin_suggest_prepare_empty()}>
			<SwitchRow
				title={m.admin_suggest_prepare_idle()}
				note={m.admin_suggest_prepare_note()}
				checked={settings.prepareAhead}
				onclick={() => set({ prepareAhead: !settings.prepareAhead })}
			/>
			{#each view.prepare as p (p.song.id)}
				<SettingRow title={p.song.title} note={why(p)}>
					<button class="btn ghost" onclick={() => room?.send({ type: 'prepareSuggested', song: p.song })} aria-label={m.admin_suggest_prepare_now_label({ title: p.song.title })}>{m.admin_suggest_prepare_now()}</button>
				</SettingRow>
			{/each}
		</SettingGroup>

		<SettingGroup title={m.admin_suggest_voices()} note={view.singers.length ? undefined : m.admin_suggest_no_voices()}>
			{#each view.singers as v (v.name)}
				<SettingRow title={v.name} note={voiceLine(v)}>
					<button class="btn ghost" onclick={() => room?.send({ type: 'forgetVoice', name: v.name })} aria-label={m.admin_suggest_forget_label({ name: v.name })}>{m.admin_suggest_forget()}</button>
				</SettingRow>
			{/each}
		</SettingGroup>
	{/if}
</section>

<style>
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
