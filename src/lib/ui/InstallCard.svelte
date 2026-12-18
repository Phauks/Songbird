<script lang="ts">
	// "Keep Songbird on your home screen" on a guest's phone, from approved mockups 1 (Android)
	// and 2 (iPhone steps), 2026-12-03. Shown only on pages that came through the relay; the rule
	// is installOffer in src/lib/core/joining/install.ts.
	import { m } from '#lib/paraglide/messages.js';
	import { MARK_SHAPES, MARK_VIEWBOX, BRAND } from '#lib/brand/mark.ts';
	import type { InstallOffer } from '#lib/core/joining/install.ts';
	import { Check, Download, Ellipsis, Share, SquarePlus, X } from '#lib/ui/icons.ts';

	let { offer, oninstall, ondismiss }: { offer: Exclude<InstallOffer, 'none'>; oninstall: () => void; ondismiss: () => void } = $props();

	let steps = $state(false);
	const colors = { body: BRAND.colors.body, trim: BRAND.colors.trim, ink: BRAND.colors.ink };

	function add() {
		if (offer === 'prompt') oninstall();
		else steps = true;
	}
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && steps && (steps = false)} />

<section class="install" aria-labelledby="install-title">
	<div class="top">
		<span class="tile" aria-hidden="true">
			<svg viewBox={MARK_VIEWBOX} width="26" height="26">
				{#each MARK_SHAPES as shape, i (i)}
					{#if shape.kind === 'path'}<path fill={colors[shape.role]} d={shape.d} />{:else}<circle fill={colors[shape.role]} cx={shape.cx} cy={shape.cy} r={shape.r} />{/if}
				{/each}
			</svg>
		</span>
		<div class="words">
			<strong id="install-title">{m.phone_install_title()}</strong>
			<span>{m.phone_install_body()}</span>
		</div>
	</div>
	<div class="buttons">
		<button class="btn primary" onclick={add}><Download size={18} aria-hidden="true" />{m.phone_install_add()}</button>
		<button class="btn ghost" onclick={ondismiss}>{m.phone_install_not_now()}</button>
	</div>
</section>

{#if steps}
	<div class="backdrop" role="presentation" onclick={() => (steps = false)}></div>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="steps-title">
		<div class="head">
			<strong id="steps-title">{m.phone_install_steps_title()}</strong>
			<button class="btn ghost icon" aria-label={m.common_close()} onclick={() => (steps = false)}><X size={20} aria-hidden="true" /></button>
		</div>
		<ol>
			<li><span class="num">1</span><span class="glyphs" aria-hidden="true"><Share size={18} /><Ellipsis size={18} /></span>{m.phone_install_step_share()}</li>
			<li><span class="num">2</span><span class="glyphs" aria-hidden="true"><SquarePlus size={18} /></span>{m.phone_install_step_add()}</li>
			<li><span class="num">3</span><span class="glyphs" aria-hidden="true"><Check size={18} /></span>{m.phone_install_step_confirm()}</li>
		</ol>
		<p class="note">{m.phone_install_name_note()}</p>
		<button class="btn" onclick={() => (steps = false)}>{m.phone_install_done()}</button>
	</div>
{/if}

<style>
	.install {
		padding: 14px 16px;
		border-radius: 16px;
		background: linear-gradient(160deg, var(--accent-soft), var(--surface-2));
		border: 1px solid var(--install-border);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.top {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.tile {
		flex: none;
		width: 48px;
		height: 48px;
		border-radius: 12px;
		display: grid;
		place-items: center;
		background: linear-gradient(135deg, var(--surface-3), var(--bg));
		border: 1px solid var(--border);
	}
	.tile svg {
		width: 30px;
		height: 30px;
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.words strong {
		font-family: var(--font-display);
		font-size: 17px;
	}
	.words span {
		font-size: 14px;
		color: var(--text-soft);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.backdrop {
		position: fixed;
		inset: 0;
		background: var(--scrim);
		z-index: 40;
	}
	.sheet {
		position: fixed;
		inset-inline: 0;
		bottom: 0;
		z-index: 41;
		background: var(--surface-2);
		border-top: 1px solid var(--border);
		border-radius: 20px 20px 0 0;
		padding: 16px 18px calc(18px + env(safe-area-inset-bottom, 0px));
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 560px;
		margin-inline: auto;
	}
	/* From 640px, a box in the middle of the screen (Trevor, 2026-12-07). */
	@media (min-width: 640px) {
		.sheet {
			inset: 0;
			margin: auto;
			width: min(460px, calc(100vw - 48px));
			height: fit-content;
			padding: 22px 24px 24px;
			border: 1px solid var(--border);
			border-radius: 22px;
		}
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.head strong {
		font-family: var(--font-display);
		font-size: 18px;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
		font-size: 15px;
	}
	li:last-child {
		border-bottom: 0;
	}
	.num {
		flex: none;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: var(--surface-3);
		font-weight: 700;
		font-size: 13px;
	}
	.glyphs {
		flex: none;
		display: inline-flex;
		gap: 4px;
		color: var(--blue);
	}
	.note {
		margin: 0;
		font-size: var(--text-note);
		color: var(--muted);
	}
</style>
