<!--
	The Songbird logo: the mic bird mark and the script name, with an optional caption and an
	optional neon look. Everything it draws comes from mark.ts, so a change there changes every
	logo in the app. See docs/brand.md.

	Neon modes:
	- off: plain name in the text colour around it.
	- glow: a lit neon sign.
	- flicker: the tubes stutter on when the logo appears, then "bird" buzzes every 11 seconds.
	  Each tube flashes at most twice in a second, and the logo is small; WCAG 2.3.1 allows up
	  to three flashes a second and exempts small areas
	  (https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html).
	  It stops when the system asks for reduced motion.

	Colours can be changed from outside with --logo-body, --logo-trim, --logo-ink and --logo-name.
-->
<script lang="ts">
	import '@fontsource/pacifico/400.css';
	import { BRAND, MARK_SHAPES, MARK_VIEWBOX } from './mark';

	type Props = {
		/** Font size of the name in pixels; the mark scales with it. Without it, --logo-size (28px when unset). */
		size?: number;
		/** Show "Sing Your Heart Out" under the name. */
		caption?: boolean;
		/** Show the name next to the mark. Without it, only the mark is drawn. */
		name?: boolean;
		neon?: 'off' | 'glow' | 'flicker';
	};

	let { size, caption = false, name = true, neon = 'off' }: Props = $props();
</script>

<span
	class="logo neon-{neon}"
	style:font-size={size === undefined ? undefined : `${size}px`}
	style:--logo-body={BRAND.colors.body}
	style:--logo-trim={BRAND.colors.trim}
	style:--logo-ink={BRAND.colors.ink}
	role="img"
	aria-label={caption ? `${BRAND.name}: ${BRAND.caption}` : BRAND.name}
>
	<svg class="mark" viewBox={MARK_VIEWBOX} aria-hidden="true">
		{#each MARK_SHAPES as shape, i (i)}
			{#if shape.kind === 'path'}
				<path class={shape.role} d={shape.d} />
			{:else}
				<circle class={shape.role} cx={shape.cx} cy={shape.cy} r={shape.r} />
			{/if}
		{/each}
	</svg>
	{#if name}
		<span class="words" aria-hidden="true">
			<span class="name">
				{#each BRAND.nameParts as part, i (i)}<span class="tube tube-{i}">{part}</span>{/each}
			</span>
			{#if caption}<span class="caption">{BRAND.caption}</span>{/if}
		</span>
	{/if}
</span>

<style>
	.logo {
		--lit: #ffd9ea;
		--lit-glow: 0 0 0.1em #ff4f9a, 0 0 0.3em #ff4f9a, 0 0 0.6em rgb(255 79 154 / 0.6);
		--unlit: #4a2440;
		--cap-lit: #9fd8ff;
		--cap-glow: 0 0 0.5em rgb(73 182 255 / 0.7);
		display: inline-flex;
		align-items: center;
		font-size: var(--logo-size, 28px);
		gap: 0.3em;
		line-height: 1;
		color: var(--logo-name, inherit);
	}
	.mark {
		width: 1.9em;
		height: 1.9em;
		flex: none;
	}
	.body {
		fill: var(--logo-body);
	}
	.trim {
		fill: var(--logo-trim);
	}
	.ink {
		fill: var(--logo-ink);
	}
	.words {
		display: grid;
	}
	.name {
		font-family: 'Pacifico', 'Brush Script MT', cursive;
		font-weight: 400;
		line-height: 1.15;
		padding-bottom: 0.1em;
		white-space: nowrap;
	}
	.caption {
		font-family: var(--font-display, 'Space Grotesk', system-ui, sans-serif);
		font-weight: 500;
		font-size: 0.2em;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		margin-top: 0.9em;
		white-space: nowrap;
		color: var(--pink, #ff8fbf);
	}

	/* Neon: lit tubes, a soft glow round the mark. */
	.neon-glow .mark,
	.neon-flicker .mark {
		filter: drop-shadow(0 0 0.12em rgb(255 79 154 / 0.5));
	}
	.neon-glow .tube,
	.neon-flicker .tube {
		color: var(--logo-name, var(--lit));
		text-shadow: var(--lit-glow);
	}
	.neon-glow .caption,
	.neon-flicker .caption {
		color: var(--cap-lit);
		text-shadow: var(--cap-glow);
	}

	/* Flicker: each tube stutters on at its own pace, then "bird" buzzes every 11 seconds. */
	.neon-flicker .tube-0 {
		animation: ignite 2.2s linear both;
	}
	.neon-flicker .tube-1 {
		animation:
			ignite 2.6s linear 0.3s both,
			buzz 11s linear 3s infinite;
	}
	.neon-flicker .caption {
		animation: caption-on 0.5s ease-out 2.4s both;
	}
	@keyframes ignite {
		0%,
		8% {
			color: var(--unlit);
			text-shadow: none;
		}
		9%,
		14% {
			color: var(--lit);
			text-shadow: var(--lit-glow);
		}
		15%,
		36% {
			color: var(--unlit);
			text-shadow: none;
		}
		37%,
		100% {
			color: var(--lit);
			text-shadow: var(--lit-glow);
		}
	}
	@keyframes buzz {
		0%,
		91%,
		93%,
		95%,
		100% {
			color: var(--lit);
			text-shadow: var(--lit-glow);
		}
		92%,
		94% {
			color: var(--unlit);
			text-shadow: none;
		}
	}
	@keyframes caption-on {
		from {
			color: var(--unlit);
			text-shadow: none;
		}
		to {
			color: var(--cap-lit);
			text-shadow: var(--cap-glow);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.neon-flicker .tube,
		.neon-flicker .caption {
			animation: none;
		}
	}
</style>
