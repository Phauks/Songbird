<script lang="ts">
	// "Open stage on the TV" (stage and open songs mockup, approved 2026-12-04). In Chrome and Edge the
	// Window Management API lists the screens (getScreenDetails, which asks the host once), and the
	// stage opens in a window that covers the TV. A page can only go full screen from a click in that
	// page (MDN "Element: requestFullscreen()"), so the stage goes full screen on its first click,
	// which it already needs to turn on its sound. Other browsers open a plain window to drag over.
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { Info, Tv } from '#lib/ui/icons.ts';
	import { suggestTv, windowOn, type ScreenInfo } from '#lib/core/stage/screens.ts';
	import { m } from '#lib/paraglide/messages.js';

	/** `row` is the full-width row at the bottom of the host side menu (HostMenu's stage snippet). */
	let { stageUrl, look = 'button' }: { stageUrl: string; look?: 'button' | 'row' } = $props();

	/** The parts of the Window Management API this uses; TypeScript's DOM types do not have it yet. */
	interface ScreenDetailed extends Screen {
		availLeft: number;
		availTop: number;
		isInternal: boolean;
		label: string;
	}
	interface ScreenDetails {
		screens: ScreenDetailed[];
		currentScreen: ScreenDetailed;
	}
	type WithScreens = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

	let open = $state(false);
	let phase = $state<'looking' | 'pick' | 'one' | 'blocked' | 'other'>('looking');
	let found = $state<{ info: ScreenInfo; size: string }[]>([]);
	let chosen = $state(-1);

	/** The stage reads ?tv and goes full screen on its first click. */
	const tvUrl = $derived(stageUrl.replace(/^([^#?]*)/, '$1?tv'));

	async function findScreens() {
		phase = 'looking';
		const win = window as WithScreens;
		if (!win.getScreenDetails) {
			phase = 'other';
			return;
		}
		if ((screen as Screen & { isExtended?: boolean }).isExtended === false) {
			phase = 'one';
			return;
		}
		try {
			const details = await win.getScreenDetails();
			found = details.screens.map((s, index) => ({
				info: {
					label: s.label || m.tv_screen_name({ number: index + 1 }),
					left: s.availLeft,
					top: s.availTop,
					width: s.availWidth,
					height: s.availHeight,
					isInternal: s.isInternal,
					current: s === details.currentScreen
				},
				size: m.tv_screen_size({ width: s.width, height: s.height })
			}));
			chosen = suggestTv(found.map((s) => s.info));
			phase = chosen < 0 ? 'one' : 'pick';
		} catch {
			phase = 'blocked';
		}
	}

	function start() {
		open = true;
		void findScreens();
	}

	function openThere() {
		const tv = found[chosen];
		if (!tv) return;
		window.open(tvUrl, 'songbird-stage', windowOn(tv.info));
		open = false;
	}

	function openWindow() {
		window.open(tvUrl, 'songbird-stage');
		open = false;
	}
</script>

<button class={look === 'row' ? 'row' : 'btn ghost'} onclick={start}><Tv size={look === 'row' ? 22 : 18} aria-hidden="true" />{m.tv_open()}</button>

{#if open}
	<Sheet title={m.tv_open()} size="wide" onclose={() => (open = false)}>
		<div class="body">
			{#if phase === 'looking'}
				<p class="lead" role="status">{m.tv_looking()}</p>
				<p class="hint"><Info size={18} aria-hidden="true" />{m.tv_allow_note()}</p>
			{:else if phase === 'pick'}
				<p class="lead">{m.tv_pick_note()}</p>
				<Choices
					label={m.tv_open()}
					look="tiles"
					min="14rem"
					align="start"
					value={chosen}
					items={found.map((s, index) => ({
						value: index,
						label: s.info.label,
						detail: s.info.current ? m.tv_this_page_here({ size: s.size }) : s.size
					}))}
					onpick={(index) => (chosen = index)}
				/>
				<div class="actions">
					<button class="btn ghost" onclick={() => (open = false)}>{m.common_cancel()}</button>
					<button class="btn primary" disabled={found[chosen]?.info.current ?? true} onclick={openThere}>{m.tv_open_there()}</button>
				</div>
			{:else}
				<p class="lead">{phase === 'one' ? m.tv_one_screen() : phase === 'blocked' ? m.tv_blocked() : m.tv_other_browsers()}</p>
				{#if phase !== 'other'}<p class="hint"><Info size={18} aria-hidden="true" />{m.tv_other_browsers()}</p>{/if}
				<div class="actions">
					<button class="btn ghost" onclick={openWindow}>{m.tv_new_window()}</button>
					{#if phase !== 'other'}<button class="btn primary" onclick={findScreens}>{m.common_try_again()}</button>{/if}
				</div>
			{/if}
		</div>
	</Sheet>
{/if}

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 0;
		border-radius: var(--radius);
		background: none;
		color: var(--muted);
		font: inherit;
		text-align: start;
	}
	.row:hover {
		background: var(--surface-2);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 40rem;
	}
	.lead {
		margin: 0;
		color: var(--text-soft);
	}
	.hint {
		display: flex;
		gap: 0.5rem;
		align-items: flex-start;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.hint :global(svg) {
		flex: none;
		margin-top: 0.1rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
</style>
