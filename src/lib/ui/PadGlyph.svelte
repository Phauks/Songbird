<script lang="ts">
	// One controller button, drawn as the button on the controller in use (approved controller
	// mockup, 2026-12-03). Hints pass the action and get the button that does it; the button layout
	// (PadLayout.svelte) passes the part itself. Pictures: Kenney Input Prompts, CC0 (static/pad/, see
	// docs/controllers.md). Kenney's free download has no PlayStation set, so PlayStation face
	// buttons use Lucide shapes and its other buttons their printed names.
	import { buttonFor, glyphsFor, type PadAction, type PadBrand, type PadButton, type PadPart } from '#lib/core/controller/pad.ts';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Circle, Square, Triangle, X } from '#lib/ui/icons.ts';

	let { action, part }: { action?: PadAction | 'move'; part?: PadPart } = $props();

	type Picture = { file: string } | { shape: 'cross' | 'circle' | 'square' | 'triangle'; color: string } | { text: string };

	/** File names in static/pad/<family>/, by button position. Switch buttons are lettered by position too. */
	const FILES: Record<Exclude<PadBrand, 'playstation'>, Partial<Record<PadButton | 'dpad', string>>> = {
		xbox: { south: 'a', east: 'b', west: 'x', north: 'y', lb: 'lb', rb: 'rb', lt: 'lt', rt: 'rt', start: 'menu', select: 'view', dpad: 'dpad' },
		switch: { south: 'b', east: 'a', west: 'y', north: 'x', lb: 'l', rb: 'r', lt: 'zl', rt: 'zr', start: 'plus', select: 'minus', dpad: 'dpad' },
		steamdeck: { south: 'a', east: 'b', west: 'x', north: 'y', lb: 'l1', rb: 'r1', lt: 'l2', rt: 'r2', start: 'options', select: 'view', dpad: 'dpad' }
	};

	function playstation(button: PadPart): Picture {
		switch (button) {
			case 'south':
				return { shape: 'cross', color: '#7fb2ff' };
			case 'east':
				return { shape: 'circle', color: '#ff7b7b' };
			case 'west':
				return { shape: 'square', color: '#ff9ed2' };
			case 'north':
				return { shape: 'triangle', color: '#5fd3a4' };
			case 'lb':
				return { text: 'L1' };
			case 'rb':
				return { text: 'R1' };
			case 'lt':
				return { text: 'L2' };
			case 'rt':
				return { text: 'R2' };
			case 'start':
				return { text: m.pad_ps_options() };
			case 'select':
				return { text: m.pad_ps_create() };
			case 'dpad':
				return { file: '/pad/xbox/dpad.svg' };
			default:
				return { text: partName(button, 'playstation') };
		}
	}

	/** Names for parts that have no picture: the sticks and the guide button. */
	function partName(button: PadPart, family: PadBrand | 'words'): string {
		switch (button) {
			case 'leftStick':
				return m.pad_part_left_stick();
			case 'rightStick':
				return m.pad_part_right_stick();
			case 'lstick':
				return m.pad_part_left_stick_press();
			case 'rstick':
				return m.pad_part_right_stick_press();
			case 'guide':
				return family === 'playstation'
					? m.pad_part_guide_playstation()
					: family === 'switch'
						? m.pad_part_guide_switch()
						: family === 'steamdeck'
							? m.pad_part_guide_steamdeck()
							: m.pad_part_guide_xbox();
			default:
				return word(button);
		}
	}

	/** The button by its place, for the layout in words, where naming what it does would say it twice. */
	function place(button: PadPart): string {
		switch (button) {
			case 'south':
				return m.pad_part_south();
			case 'east':
				return m.pad_part_east();
			case 'west':
				return m.pad_part_west();
			case 'north':
				return m.pad_part_north();
			case 'lb':
				return m.pad_part_lb();
			case 'rb':
				return m.pad_part_rb();
			case 'lt':
				return m.pad_part_lt();
			case 'rt':
				return m.pad_part_rt();
			default:
				return partName(button, 'words');
		}
	}

	function word(button: PadPart): string {
		switch (button) {
			case 'south':
			case 'east':
				return action === 'select' ? m.pad_word_select() : m.pad_word_back();
			case 'north':
				return m.pad_word_extra();
			case 'west':
				return m.pad_word_grab();
			case 'lb':
			case 'rb':
				return m.pad_word_bumpers();
			case 'lt':
			case 'rt':
				return m.pad_word_triggers();
			case 'start':
				return m.pad_word_start();
			case 'select':
				return m.pad_word_view();
			default:
				return m.pad_word_dpad();
		}
	}

	const family = $derived(glyphsFor(pad.settings, pad.brand));
	/** Section hints show the right bumper; the hint text says it goes both ways. */
	const button = $derived<PadPart | null>(
		part ?? (!action ? null : action === 'move' ? 'dpad' : action === 'previousSection' ? 'lb' : buttonFor(action, pad.settings))
	);
	const picture = $derived.by((): Picture | null => {
		if (!button) return null;
		if (family === 'words') return { text: part ? place(button) : word(button) };
		if (family === 'playstation') return playstation(button);
		const file = FILES[family][button as PadButton | 'dpad'];
		return file ? { file: `/pad/${family}/${file}.svg` } : { text: partName(button, family) };
	});
</script>

{#if picture}
	{#if 'file' in picture}
		<img class="glyph" src={picture.file} alt="" width="28" height="28" />
	{:else if 'shape' in picture}
		<span class="glyph disc" style:color={picture.color} aria-hidden="true">
			{#if picture.shape === 'cross'}<X size={16} strokeWidth={3} />
			{:else if picture.shape === 'circle'}<Circle size={15} strokeWidth={3} />
			{:else if picture.shape === 'square'}<Square size={14} strokeWidth={3} />
			{:else}<Triangle size={15} strokeWidth={3} />{/if}
		</span>
	{:else}
		<span class="glyph word">{picture.text}</span>
	{/if}
{/if}

<style>
	.glyph {
		flex: none;
		display: inline-grid;
		place-items: center;
		width: 28px;
		height: 28px;
	}
	.disc {
		border-radius: 50%;
		background: #0c0816;
		border: 1px solid var(--border-strong);
	}
	.word {
		width: auto;
		min-width: 28px;
		padding: 0 0.45rem;
		border-radius: 6px;
		background: var(--surface-2);
		border: 1px solid var(--border-strong);
		font: 700 0.8rem/1 var(--font-display);
		color: var(--text);
		white-space: nowrap;
	}
</style>
