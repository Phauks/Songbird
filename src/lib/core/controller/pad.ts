/**
 * Game controller rules (Trevor, 2026-12-03: controller navigation, "we should allow controllers
 * in all types"). Pure: the screens and the desktop app feed button presses in, and these rules
 * say what each press does. Plan and sources: docs/controllers.md.
 *
 * Buttons are named by position, the way gilrs (https://docs.rs/gilrs) and the W3C "standard"
 * gamepad mapping (https://w3c.github.io/gamepad/#remapping) both see them: `south` is Xbox A,
 * PlayStation cross, Switch B and Steam Deck A.
 */

export const PAD_BUTTONS = [
	'south',
	'east',
	'west',
	'north',
	'lb',
	'rb',
	'lt',
	'rt',
	'select',
	'start',
	'guide',
	'lstick',
	'rstick',
	'up',
	'down',
	'left',
	'right'
] as const;
export type PadButton = (typeof PAD_BUTTONS)[number];

export function isPadButton(value: unknown): value is PadButton {
	return typeof value === 'string' && (PAD_BUTTONS as readonly string[]).includes(value);
}

/**
 * The W3C standard mapping's button order (https://w3c.github.io/gamepad/#remapping):
 * index 0 is the bottom face button, 12 to 15 the d-pad.
 */
export const STANDARD_BUTTONS: readonly PadButton[] = [
	'south',
	'east',
	'west',
	'north',
	'lb',
	'rb',
	'lt',
	'rt',
	'select',
	'start',
	'lstick',
	'rstick',
	'up',
	'down',
	'left',
	'right',
	'guide'
];

/** Which family of button pictures fits a controller. */
export type PadBrand = 'xbox' | 'playstation' | 'switch' | 'steamdeck';
export const PAD_BRANDS: readonly PadBrand[] = ['xbox', 'playstation', 'switch', 'steamdeck'];

export interface PadInfo {
	/** Stable for as long as the controller stays plugged in. */
	id: string;
	name: string;
	/** USB vendor and product ids, when the system reports them. */
	vendor: number | null;
	product: number | null;
}

/** USB vendor ids: Sony, Nintendo, Valve (from the USB ID list, http://www.linux-usb.org/usb.ids). */
const SONY = 0x054c;
const NINTENDO = 0x057e;
const VALVE = 0x28de;

/**
 * The picture family for a controller: by USB vendor first, then by words in its name.
 * Anything unknown gets Xbox pictures, the layout most PC pads copy (our own choice).
 */
export function brandOf(pad: Pick<PadInfo, 'name' | 'vendor'>): PadBrand {
	if (pad.vendor === SONY) return 'playstation';
	if (pad.vendor === NINTENDO) return 'switch';
	if (pad.vendor === VALVE) return 'steamdeck';
	const name = pad.name.toLowerCase();
	if (/playstation|dualsense|dualshock|ps[345]\b|sony/.test(name)) return 'playstation';
	if (/nintendo|switch|joy-?con|pro controller/.test(name)) return 'switch';
	if (/steam|valve/.test(name)) return 'steamdeck';
	// Browsers put the ids in the name: "Wireless Controller (Vendor: 054c Product: 0ce6)" in
	// Chromium, "054c-0ce6-Wireless Controller" in Firefox.
	const vendor = /vendor:?\s*([0-9a-f]{4})/i.exec(pad.name)?.[1] ?? /^([0-9a-f]{4})-[0-9a-f]{4}-/i.exec(pad.name)?.[1];
	if (vendor) {
		const id = Number.parseInt(vendor, 16);
		if (id === SONY || id === NINTENDO || id === VALVE) return brandOf({ name: '', vendor: id });
	}
	return 'xbox';
}

/** Steam's virtual controller (Steam Input), which stands in for the real one while Steam runs. */
const STEAM_VIRTUAL_PRODUCT = 0x11ff;

function isSteamVirtual(pad: Pick<PadInfo, 'name' | 'vendor' | 'product'>): boolean {
	return (pad.vendor === VALVE && pad.product === STEAM_VIRTUAL_PRODUCT) || /steam virtual gamepad/i.test(pad.name);
}

/**
 * Pads whose presses should be ignored. While Steam's virtual controller is present, the real
 * Valve controller underneath it can show up too, and every press would count twice. Our own
 * rule, untested on a Deck so far.
 */
export function ignoredPads<T extends Pick<PadInfo, 'id' | 'name' | 'vendor' | 'product'>>(pads: T[]): Set<string> {
	const ignored = new Set<string>();
	if (!pads.some(isSteamVirtual)) return ignored;
	for (const pad of pads) if (pad.vendor === VALVE && !isSteamVirtual(pad)) ignored.add(pad.id);
	return ignored;
}

// ------------------------------------------------------------------------------------------------
// Settings. Every one can be switched off (Trevor, 2026-12-03: everything configurable).

export type GlyphChoice = 'auto' | PadBrand | 'words';
/** Which face button selects: the bottom one (Xbox, PlayStation, Steam Deck) or the right one (Nintendo). */
export type ConfirmButton = 'south' | 'east';

export interface PadSettings {
	enabled: boolean;
	hints: boolean;
	glyphs: GlyphChoice;
	confirm: ConfirmButton;
	/** Songbird's own on-screen keyboard for text boxes. */
	keyboard: boolean;
	/** Also open Steam's keyboard on a Steam Deck (Linux with Steam running). */
	steamKeyboard: boolean;
	rumble: boolean;
}

export const DEFAULT_PAD_SETTINGS: PadSettings = {
	enabled: true,
	hints: true,
	glyphs: 'auto',
	confirm: 'south',
	keyboard: true,
	steamKeyboard: false,
	rumble: false
};

const GLYPH_CHOICES: readonly GlyphChoice[] = ['auto', ...PAD_BRANDS, 'words'];

/** Reads saved settings, keeping defaults for anything missing or wrong. */
export function parsePadSettings(value: unknown): PadSettings {
	const settings = { ...DEFAULT_PAD_SETTINGS };
	if (!value || typeof value !== 'object') return settings;
	const saved = value as Record<string, unknown>;
	for (const name of ['enabled', 'hints', 'keyboard', 'steamKeyboard', 'rumble'] as const) {
		if (typeof saved[name] === 'boolean') settings[name] = saved[name];
	}
	if (GLYPH_CHOICES.includes(saved.glyphs as GlyphChoice)) settings.glyphs = saved.glyphs as GlyphChoice;
	if (saved.confirm === 'south' || saved.confirm === 'east') settings.confirm = saved.confirm;
	return settings;
}

/** The picture family to show: the pinned one, or the controller in use. */
export function glyphsFor(settings: PadSettings, inUse: PadBrand | null): PadBrand | 'words' {
	if (settings.glyphs !== 'auto') return settings.glyphs;
	return inUse ?? 'xbox';
}

// ------------------------------------------------------------------------------------------------
// What each button does (our own layout, from the approved mockup, 2026-12-03).

export type PadAction =
	| 'up'
	| 'down'
	| 'left'
	| 'right'
	| 'select'
	| 'back'
	/** North: the screen's main extra job (find a song on the phone, show the join code on the host). */
	| 'extra'
	/** West: pick up a queued song to move it, then drop it. */
	| 'grab'
	| 'previousSection'
	| 'nextSection'
	| 'scrollUp'
	| 'scrollDown'
	| 'pause'
	| 'help';

export type Direction = 'up' | 'down' | 'left' | 'right';

export function isDirection(action: PadAction): action is Direction {
	return action === 'up' || action === 'down' || action === 'left' || action === 'right';
}

/** The action for a button, or null for buttons Songbird leaves alone (the guide button opens Steam). */
export function actionFor(button: PadButton, settings: Pick<PadSettings, 'confirm'>): PadAction | null {
	const swap = settings.confirm === 'east';
	switch (button) {
		case 'up':
		case 'down':
		case 'left':
		case 'right':
			return button;
		case 'south':
			return swap ? 'back' : 'select';
		case 'east':
			return swap ? 'select' : 'back';
		case 'north':
			return 'extra';
		case 'west':
			return 'grab';
		case 'lb':
			return 'previousSection';
		case 'rb':
			return 'nextSection';
		case 'lt':
			return 'scrollUp';
		case 'rt':
			return 'scrollDown';
		case 'start':
			return 'pause';
		case 'select':
			return 'help';
		default:
			return null;
	}
}

/** The button that does an action, for button hints. */
export function buttonFor(action: PadAction, settings: Pick<PadSettings, 'confirm'>): PadButton | null {
	return PAD_BUTTONS.find((button) => actionFor(button, settings) === action) ?? null;
}

/** A part of the controller in the button layout: a button, the whole d-pad, or a stick moved. */
export type PadPart = PadButton | 'dpad' | 'leftStick' | 'rightStick';

export interface PadLayoutRow {
	part: PadPart;
	/** What it does, 'move' for moving the focus ring, or null when Songbird leaves it alone. */
	action: PadAction | 'move' | null;
}

export interface PadLayout {
	/** The controller's left half, top to bottom. */
	left: PadLayoutRow[];
	/** The right half, top to bottom; the face buttons go top, left, right, bottom. */
	right: PadLayoutRow[];
}

const LEFT_PARTS: readonly PadPart[] = ['lt', 'lb', 'select', 'dpad', 'leftStick', 'lstick'];
const RIGHT_PARTS: readonly PadPart[] = ['rt', 'rb', 'start', 'north', 'west', 'east', 'south', 'rightStick', 'rstick', 'guide'];

function partAction(part: PadPart, settings: Pick<PadSettings, 'confirm'>): PadLayoutRow['action'] {
	if (part === 'dpad' || part === 'leftStick') return 'move';
	// Only the left stick moves the ring (src/lib/client/pad-sources.ts).
	if (part === 'rightStick') return null;
	return actionFor(part, settings);
}

/**
 * Every part of the controller and what it does, laid out by side so a screen can draw the
 * controller with the used buttons named and the rest dimmed (Trevor, 2026-12-04: "for controller
 * button pictures, show what buttons would be used"). Follows the select-button setting, so the
 * bottom and right buttons swap with it.
 */
export function padLayout(settings: Pick<PadSettings, 'confirm'>): PadLayout {
	const rows = (parts: readonly PadPart[]) => parts.map((part) => ({ part, action: partAction(part, settings) }));
	return { left: rows(LEFT_PARTS), right: rows(RIGHT_PARTS) };
}

// ------------------------------------------------------------------------------------------------
// Sticks and held buttons.

/** How far a stick must lean to count as a press, and how far back to let go (our tuning). */
export const STICK_PRESS = 0.6;
export const STICK_RELEASE = 0.35;

/**
 * The direction a stick is pressed in, with hysteresis so a stick resting near the line does not
 * flicker. `held` is the direction pressed last time, or null.
 */
export function stickDirection(x: number, y: number, held: Direction | null): Direction | null {
	const threshold = held ? STICK_RELEASE : STICK_PRESS;
	const ax = Math.abs(x);
	const ay = Math.abs(y);
	if (Math.max(ax, ay) < threshold) return null;
	// Keep the held direction while it is still past the release point, so diagonals do not jump.
	if (held) {
		const along = held === 'left' || held === 'right' ? ax : ay;
		const sign = held === 'left' || held === 'up' ? -1 : 1;
		const value = held === 'left' || held === 'right' ? x : y;
		if (along >= STICK_RELEASE && Math.sign(value) === sign) return held;
	}
	if (Math.max(ax, ay) < STICK_PRESS) return null;
	if (ax > ay) return x < 0 ? 'left' : 'right';
	// Screen coordinates: up on the stick is a negative y.
	return y < 0 ? 'up' : 'down';
}

/** A held direction repeats after this long, then this often (our tuning, like a keyboard). */
export const REPEAT_DELAY_MS = 380;
export const REPEAT_EVERY_MS = 110;

/** How many repeats a direction held since `downAt` has earned by `now`. */
export function repeatsBy(downAt: number, now: number): number {
	const held = now - downAt;
	if (held < REPEAT_DELAY_MS) return 0;
	return 1 + Math.floor((held - REPEAT_DELAY_MS) / REPEAT_EVERY_MS);
}

// ------------------------------------------------------------------------------------------------
// The on-screen keyboard.

/**
 * Rows of the controller keyboard. Latin letters only for now; people with other scripts use
 * their own keyboard or input method, which keeps working (docs/languages.md).
 */
export const KEYBOARD_ROWS: readonly (readonly string[])[] = [
	['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
	['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
	['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', "'"],
	['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '-']
];
