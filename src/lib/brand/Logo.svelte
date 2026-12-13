<!--
	The Songbird logo: the mic bird mark and the script name, with an optional caption, an optional
	neon look and an optional animation. Everything it draws comes from mark.ts, so a change there
	changes every logo in the app. See docs/brand.md for the logo and docs/motion.md for the rules
	every animation follows.

	Neon:
	- off: plain name in the text colour around it.
	- glow: a lit neon sign.

	Motion (Trevor picked these on 2026-12-12 from https://claude.ai/artifact/SUdGesbowhKUXTfPuqkZKv):
	- none: still.
	- fly-in: the bird flies in with both wings beating, lands and folds its wings; with neon glow
	  "Song" then "bird" then fade up. Once, when the logo appears. The Soundstage uses it.
	- hello: the head tips back, the beak sings twice, a wing beats twice from the stem and two
	  notes float up. Once. The join page uses it.
	- rest: the head lowers and the eye closes, once, then the bird stays asleep. The pages that say
	  the room is out of reach use it.

	No animation changes brightness back and forth: the name only fades up, and the test in
	motion.test.ts fails if a keyframe makes anything blink. With still, or when the system asks
	for reduced motion, each animation shows its last frame at once.

	Colours can be changed from outside with --logo-body, --logo-trim, --logo-ink, --logo-wing,
	--logo-far-wing and --logo-name.
-->
<script lang="ts">
	import '@fontsource/pacifico/400.css';
	import { BRAND, MARK_MOTION, MARK_SHAPES, MARK_VIEWBOX, type MarkPart } from './mark';

	type Props = {
		/** Font size of the name in pixels; the mark scales with it. Without it, --logo-size (28px when unset). */
		size?: number;
		/** Show "Sing Your Heart Out" under the name. */
		caption?: boolean;
		/** Show the name next to the mark. Without it, only the mark is drawn. */
		name?: boolean;
		neon?: 'off' | 'glow';
		motion?: 'none' | 'fly-in' | 'hello' | 'rest';
		/** Show the animation's last frame without moving, for a screen set to reduce motion. */
		still?: boolean;
	};

	let { size, caption = false, name = true, neon = 'off', motion = 'none', still = false }: Props = $props();

	const shapes = (part: MarkPart) => MARK_SHAPES.filter((shape) => shape.part === part);
	const wings = $derived(motion === 'fly-in' || motion === 'hello');
	const M = MARK_MOTION;
</script>

{#snippet drawn(part: MarkPart)}
	{#each shapes(part) as shape, i (i)}
		{#if shape.kind === 'path'}
			<path class="{shape.role} part-{part}" d={shape.d} />
		{:else}
			<circle class="{shape.role} part-{part}" cx={shape.cx} cy={shape.cy} r={shape.r} />
		{/if}
	{/each}
{/snippet}

{#snippet wing(kind: 'near' | 'far')}
	{@const at = kind === 'near' ? M.nearShoulder : M.farShoulder}
	<g transform="translate({at.x} {at.y})"><path class="wing {kind}" d={M.wing} /></g>
{/snippet}

<span
	class="logo neon-{neon} motion-{motion}"
	class:still
	style:font-size={size === undefined ? undefined : `${size}px`}
	style:--logo-body={BRAND.colors.body}
	style:--logo-trim={BRAND.colors.trim}
	style:--logo-ink={BRAND.colors.ink}
	style:--logo-wing={BRAND.colors.wing}
	style:--logo-far-wing={BRAND.colors.farWing}
	role="img"
	aria-label={caption ? `${BRAND.name}: ${BRAND.caption}` : BRAND.name}
>
	<svg class="mark" viewBox={MARK_VIEWBOX} aria-hidden="true">
		<g class="fly">
			{#if wings}{@render wing('far')}{/if}
			{@render drawn('stem')}
			{#if wings}{@render wing('near')}{/if}
			<g class="head">
				{@render drawn('head')}
				{#if motion === 'hello'}
					<path class="trim beak-top" d={M.beakHalves[0]} />
					<path class="trim beak-bottom" d={M.beakHalves[1]} />
				{:else}
					{@render drawn('beak')}
				{/if}
				{@render drawn('eye')}
			</g>
			{@render drawn('ring')}
		</g>
		{#if motion === 'hello'}
			{#each M.notes as note, i (i)}
				<g transform="translate({note.x} {note.y})">
					<g class="note note-{i}">
						<ellipse class="trim" rx={note.head.rx} ry={note.head.ry} transform="rotate(-20)" />
						<rect class="trim" x={note.stem.x} y={note.stem.y} width={note.stem.width} height={note.stem.height} />
						<path class="trim" d={note.flag} />
					</g>
				</g>
			{/each}
		{/if}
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
		/* The same three shadows with no colour, so the glow can fade up from nothing. */
		--no-glow: 0 0 0.1em transparent, 0 0 0.3em transparent, 0 0 0.6em transparent;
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
		/* Wings and notes reach past the mark's box while they move. */
		overflow: visible;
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
	.neon-glow .mark {
		filter: drop-shadow(0 0 0.12em rgb(255 79 154 / 0.5));
	}
	.neon-glow .tube {
		color: var(--logo-name, var(--lit));
		text-shadow: var(--lit-glow);
	}
	.neon-glow .caption {
		color: var(--cap-lit);
		text-shadow: var(--cap-glow);
	}

	/* Moving parts turn on these points of the mark (MARK_MOTION in mark.ts). */
	.fly,
	.wing {
		transform-origin: 0 0;
	}
	.head {
		transform-origin: 50px 56px;
	}
	.beak-top,
	.beak-bottom {
		transform-origin: 79px 36.5px;
	}
	.part-eye {
		transform-origin: 66px 31px;
	}
	/* Wings are folded away to nothing at rest, so the still logo has none. */
	.wing {
		transform: rotate(-60deg) scale(0);
	}
	.wing.near {
		fill: var(--logo-wing);
	}
	.wing.far {
		fill: var(--logo-far-wing);
		opacity: 0;
	}
	.note {
		opacity: 0;
	}

	/* Fly in: about 2.2 seconds of flight with the wings beating, then the name fades up. */
	.motion-fly-in .fly {
		animation: fly 2.2s cubic-bezier(0.3, 0.7, 0.4, 1) both;
	}
	.motion-fly-in .wing.near {
		animation: flap 2.2s linear both;
	}
	.motion-fly-in .wing.far {
		animation: flap-far 2.2s linear both;
	}
	.motion-fly-in.neon-glow .tube {
		animation: tube-on 0.7s ease-out 2s both;
	}
	.motion-fly-in.neon-glow .tube-1 {
		animation-delay: 2.35s;
	}
	.motion-fly-in.neon-glow .caption {
		animation: caption-on 0.6s ease-out 2.9s both;
	}
	@keyframes fly {
		0% {
			transform: translate(-260px, -80px) rotate(-12deg);
			opacity: 0;
		}
		8% {
			opacity: 1;
		}
		72% {
			transform: translate(-6px, -6px) rotate(-2deg);
		}
		86% {
			transform: translate(0, 2px) rotate(0deg);
		}
		100% {
			transform: translate(0, 0) rotate(0deg);
			opacity: 1;
		}
	}
	@keyframes flap {
		0%,
		16%,
		32%,
		48%,
		64% {
			transform: rotate(20deg) scale(1.15);
		}
		8%,
		24%,
		40%,
		56%,
		72% {
			transform: rotate(-45deg) scale(1.1);
		}
		84% {
			transform: rotate(-60deg) scale(0.95);
		}
		100% {
			transform: rotate(-60deg) scale(0);
		}
	}
	@keyframes flap-far {
		0%,
		16%,
		32%,
		48%,
		64% {
			transform: rotate(14deg) scale(1);
			opacity: 1;
		}
		8%,
		24%,
		40%,
		56%,
		72% {
			transform: rotate(-40deg) scale(1);
			opacity: 1;
		}
		84% {
			transform: rotate(-60deg) scale(0.9);
			opacity: 1;
		}
		100% {
			transform: rotate(-60deg) scale(0);
			opacity: 0;
		}
	}
	@keyframes tube-on {
		from {
			color: var(--unlit);
			text-shadow: var(--no-glow);
		}
		to {
			color: var(--lit);
			text-shadow: var(--lit-glow);
		}
	}
	@keyframes caption-on {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	/* Hello: about 2.6 seconds. The head tips back, the beak sings twice, the wing beats twice. */
	.motion-hello .head {
		animation: tip 2.6s ease-in-out both;
	}
	.motion-hello .beak-top {
		animation: beak-top 2.6s ease-in-out both;
	}
	.motion-hello .beak-bottom {
		animation: beak-bottom 2.6s ease-in-out both;
	}
	.motion-hello .wing.near {
		animation: wing-hello 2.6s ease-in-out both;
	}
	.motion-hello .note {
		animation: rise 1.8s ease-out 0.5s both;
	}
	.motion-hello .note-1 {
		animation-delay: 1s;
	}
	@keyframes tip {
		0%,
		100% {
			transform: rotate(0deg);
		}
		18%,
		72% {
			transform: rotate(-9deg);
		}
	}
	@keyframes beak-top {
		0%,
		20%,
		38%,
		56%,
		100% {
			transform: rotate(0deg);
		}
		29%,
		47% {
			transform: rotate(-16deg);
		}
	}
	@keyframes beak-bottom {
		0%,
		20%,
		38%,
		56%,
		100% {
			transform: rotate(0deg);
		}
		29%,
		47% {
			transform: rotate(16deg);
		}
	}
	@keyframes wing-hello {
		0% {
			transform: rotate(-60deg) scale(0);
		}
		12%,
		64% {
			transform: rotate(-60deg) scale(0.95);
		}
		22%,
		42% {
			transform: rotate(20deg) scale(1.15);
		}
		32%,
		52% {
			transform: rotate(-45deg) scale(1.1);
		}
		80%,
		100% {
			transform: rotate(-60deg) scale(0);
		}
	}
	@keyframes rise {
		0% {
			opacity: 0;
			transform: translate(0, 4px);
		}
		25% {
			opacity: 1;
		}
		100% {
			opacity: 0;
			transform: translate(10px, -24px);
		}
	}

	/* Rest: about 1.7 seconds, then the bird stays asleep. */
	.motion-rest .head {
		animation: droop 1.6s ease-in-out both;
	}
	.motion-rest .part-eye {
		animation: shut 1s ease-in-out 0.7s both;
	}
	@keyframes droop {
		to {
			transform: rotate(11deg) translateY(2px);
		}
	}
	@keyframes shut {
		to {
			transform: scaleY(0.12);
		}
	}

	/* Reduced motion: every animation jumps to its last frame (asleep, landed and lit). */
	.still *,
	.still {
		animation-duration: 1ms !important;
		animation-delay: 0s !important;
	}
	@media (prefers-reduced-motion: reduce) {
		.logo *,
		.logo {
			animation-duration: 1ms !important;
			animation-delay: 0s !important;
		}
	}
</style>
