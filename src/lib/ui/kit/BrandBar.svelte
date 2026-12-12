<!--
	The bar at the top of every screen, with the Songbird logo at its start and the screen's own
	things after it. The host, Soundstage and guest screens all put their logo here, so it sits in
	the same place at the same size on each (Trevor, 2026-12-04: the logo was in a different place
	on the host and stage screens). Its height, the space before the logo and the logo size are
	--bar-h, --bar-pad and --brand-size in tokens.css.

	The things passed in become items of the bar itself, so a screen can style them (for example
	the host's song search drops to a row of its own on narrow screens). The logo keeps the first
	row --bar-h tall, so a second row does not move it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';

	let {
		neon = 'off',
		motion = 'none',
		still = false,
		logo = 'always',
		compact = false,
		bird = false,
		tag = 'header',
		children
	}: {
		/** The logo's neon look (Logo.svelte). */
		neon?: 'off' | 'glow';
		/** The logo's animation when the bar appears (Logo.svelte, docs/motion.md). */
		motion?: 'none' | 'fly-in';
		/** Show the animation's last frame at once, for a screen set to reduce motion. */
		still?: boolean;
		/** narrow: only below 900px wide, where the host's side menu (which shows it) is a bottom bar. */
		logo?: 'always' | 'narrow';
		/** On the narrowest screens (420px and less), the bird without its name, to leave room. */
		compact?: boolean;
		/** Only the bird, at every width: a collapsed side menu has no room for the name. */
		bird?: boolean;
		/** header, or div when the bar is inside another landmark. */
		tag?: 'header' | 'div';
		children?: Snippet;
	} = $props();
</script>

<svelte:element this={tag} class="brandbar">
	<span class="brand" class:narrow={logo === 'narrow'} class:compact>
		<span class="full"><Logo {neon} {motion} {still} name={!bird} /></span>
		{#if compact}<span class="bird"><Logo {neon} {motion} {still} name={false} /></span>{/if}
	</span>
	{@render children?.()}
</svelte:element>

<style>
	.brandbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 12px;
		box-sizing: border-box;
		min-height: var(--bar-h);
		padding-inline: var(--bar-pad);
	}
	.brand {
		--logo-size: var(--brand-size);
		display: flex;
		align-items: center;
		flex: none;
		min-height: var(--bar-h);
		margin-inline-end: auto;
		min-width: 0;
	}
	/* Flex, not inline, so the logo is centred in the bar rather than sitting on a text line. */
	.full {
		display: flex;
	}
	.bird {
		display: none;
	}
	@media (min-width: 900px) {
		.brand.narrow {
			display: none;
		}
	}
	@media (max-width: 420px) {
		.compact .full {
			display: none;
		}
		.compact .bird {
			display: flex;
		}
	}
</style>
