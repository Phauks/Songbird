/**
 * Moving around a screen with a game controller (docs/controllers.md). One per page, shared by
 * every component: `pad` below.
 *
 * - The d-pad or left stick moves focus to the nearest control that way (src/lib/core/controller/spatial.ts).
 * - A slider takes left and right while focused; a menu (`<select>`) steps through its choices.
 * - Select presses the focused control; a text box opens the controller keyboard.
 * - Back closes the top layer (the keyboard, an open dialog) or sends Escape.
 * - Bumpers jump between sections (`<section>` or `[data-pad-section]`); triggers scroll.
 * - Pages and panels add the rest with `pad.layer()`: the page's extra button, pause, help, and
 *   picking up a queued song.
 *
 * What each button does is in src/lib/core/controller/pad.ts. Settings are kept per device in local storage.
 */
import {
	actionFor,
	brandOf,
	DEFAULT_PAD_SETTINGS,
	ignoredPads,
	isDirection,
	parsePadSettings,
	repeatsBy,
	type Direction,
	type PadAction,
	type PadBrand,
	type PadInfo,
	type PadSettings
} from '#lib/core/controller/pad.ts';
import type { ControllerSource, PadEvent } from '#lib/core/ports.ts';
import { firstBox, nextInDirection, type Box } from '#lib/core/controller/spatial.ts';
import { pickPadSource } from './pad-sources.ts';

const STORAGE_KEY = 'songbird.pad';

/** A hint in the hint bar: the button for `action`, and what it does here. */
export interface PadHint {
	action: PadAction | 'move';
	label: string;
}

/** Handlers for some actions, and the hints to show while this layer is on top. */
export interface PadLayer {
	/** Focus stays inside this element while the layer is on top; the whole page when left out. */
	root?: HTMLElement | null;
	handlers?: Partial<Record<PadAction, () => void>>;
	hints?: () => PadHint[];
}

/** A queued song picked up with the grab button: directions move it, grab or select drops it. */
export interface PadGrab {
	move(direction: 'up' | 'down'): void;
	drop(): void;
	cancel(): void;
}

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', '']);

export type TextBox = HTMLInputElement | HTMLTextAreaElement;

function isTextBox(element: Element | null): element is TextBox {
	if (element instanceof HTMLTextAreaElement) return true;
	return element instanceof HTMLInputElement && TEXT_TYPES.has(element.type);
}

function visible(element: Element): boolean {
	if (element.closest('[inert], [hidden]')) return false;
	if (element.getClientRects().length === 0) return false;
	return getComputedStyle(element).visibility !== 'hidden';
}

function boxOf(element: Element): Box {
	const rect = element.getBoundingClientRect();
	// Page coordinates, so controls scrolled out of view are still found.
	return { x: rect.left + scrollX, y: rect.top + scrollY, width: rect.width, height: rect.height };
}

function settle(element: HTMLInputElement | HTMLSelectElement) {
	element.dispatchEvent(new Event('input', { bubbles: true }));
	element.dispatchEvent(new Event('change', { bubbles: true }));
}

class PadNav {
	settings = $state<PadSettings>({ ...DEFAULT_PAD_SETTINGS });
	/** A controller was the last thing used, so the ring and hints show. */
	active = $state(false);
	/** Picture family of the controller used last. */
	brand = $state<PadBrand | null>(null);
	pads = $state<PadInfo[]>([]);
	/** The text box the controller keyboard is typing into. */
	typingInto = $state<TextBox | null>(null);
	grab = $state<PadGrab | null>(null);
	/** Bumped when focus moves, so hints that depend on the focused control update. */
	focusTick = $state(0);
	layers = $state<PadLayer[]>([]);
	sourceId = $state<string | null>(null);

	#source: ControllerSource | null = null;
	#stop: (() => void) | null = null;
	#held = new Map<Direction, { downAt: number; fired: number }>();
	#timer: ReturnType<typeof setInterval> | undefined;
	#lastPad: string | null = null;

	/** Starts listening to controllers. Called once by the page layout. */
	async start() {
		if (typeof window === 'undefined' || this.#source) return;
		try {
			this.settings = parsePadSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
		} catch {
			// Storage blocked or unreadable: defaults.
		}
		const source = await pickPadSource();
		if (!source) return;
		this.#source = source;
		this.sourceId = source.id;
		this.#stop = source.start((event) => this.#onEvent(event));
		const calm = () => {
			if (!this.active) return;
			this.active = false;
			delete document.documentElement.dataset.pad;
		};
		addEventListener('pointerdown', calm, true);
		addEventListener('mousemove', calm, true);
	}

	stop() {
		this.#stop?.();
		this.#stop = null;
		this.#source = null;
		clearInterval(this.#timer);
	}

	save(change: Partial<PadSettings>) {
		this.settings = { ...this.settings, ...change };
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
		} catch {
			// Kept for this visit only.
		}
	}

	/** Adds a layer on top; returns a function that removes it. */
	layer(layer: PadLayer): () => void {
		this.layers = [...this.layers, layer];
		return () => (this.layers = this.layers.filter((item) => item !== layer));
	}

	/** The layers from the top down. */
	get #stack(): PadLayer[] {
		return [...this.layers].reverse();
	}

	#onEvent(event: PadEvent) {
		if (event.kind === 'connected') {
			if (!this.pads.some((pad) => pad.id === event.pad.id)) this.pads = [...this.pads, event.pad];
			// Match the pictures to a controller as soon as it connects, before its first press.
			if (!ignoredPads(this.pads).has(event.pad.id)) this.brand ??= brandOf(event.pad);
			return;
		}
		if (event.kind === 'disconnected') {
			this.pads = this.pads.filter((pad) => pad.id !== event.pad.id);
			return;
		}
		if (event.kind !== 'down' && event.kind !== 'up') return;
		if (ignoredPads(this.pads).has(event.pad.id)) return;
		if (!this.settings.enabled) return;
		const action = actionFor(event.button, this.settings);
		if (!action) return;
		if (event.kind === 'up') {
			if (isDirection(action)) this.#held.delete(action);
			return;
		}
		this.#lastPad = event.pad.id;
		this.brand = brandOf(event.pad);
		if (isDirection(action)) {
			this.#held.set(action, { downAt: performance.now(), fired: 0 });
			this.#timer ??= setInterval(() => this.#repeat(), 30);
		}
		this.act(action);
	}

	#repeat() {
		if (this.#held.size === 0) {
			clearInterval(this.#timer);
			this.#timer = undefined;
			return;
		}
		const now = performance.now();
		for (const [direction, hold] of this.#held) {
			const due = repeatsBy(hold.downAt, now);
			while (hold.fired < due) {
				hold.fired++;
				this.act(direction);
			}
		}
	}

	/** Does what a button press means here. Public so tests and keys can drive it. */
	act(action: PadAction) {
		if (!this.active) {
			this.active = true;
			document.documentElement.dataset.pad = 'on';
		}
		if (this.grab) return this.#grabbed(action);
		for (const layer of this.#stack) {
			const handler = layer.handlers?.[action];
			if (handler) return handler();
			// A layer with its own root keeps lower layers' buttons from firing underneath it.
			if (layer.root && action !== 'pause') break;
		}
		if (isDirection(action)) return this.#direction(action);
		switch (action) {
			case 'select':
				return this.#select();
			case 'back':
				return this.#back();
			case 'previousSection':
			case 'nextSection':
				return this.#section(action === 'nextSection' ? 1 : -1);
			case 'scrollUp':
			case 'scrollDown':
				return scrollBy({ top: (action === 'scrollDown' ? 0.6 : -0.6) * innerHeight, behavior: 'smooth' });
		}
	}

	#grabbed(action: PadAction) {
		const grab = this.grab!;
		if (action === 'up' || action === 'down') return grab.move(action);
		if (action === 'grab' || action === 'select') {
			this.grab = null;
			return grab.drop();
		}
		if (action === 'back') {
			this.grab = null;
			return grab.cancel();
		}
	}

	/** Where focus may go now: the top layer's root, an open dialog, or the page. */
	scope(): ParentNode {
		const root = this.#stack.find((layer) => layer.root)?.root;
		if (root) return root;
		const dialogs = [...document.querySelectorAll('[role="dialog"], dialog[open]')].filter(visible);
		const modal = dialogs.filter((dialog) => dialog.getAttribute('aria-modal') === 'true');
		return (modal.at(-1) ?? dialogs.at(-1) ?? document.body) as HTMLElement;
	}

	focusables(scope: ParentNode = this.scope()): HTMLElement[] {
		return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
	}

	focus(element: HTMLElement) {
		element.focus({ preventScroll: true });
		element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
		this.focusTick++;
	}

	/** Focuses the first control in the scope when nothing there has focus yet. */
	#current(list: HTMLElement[]): HTMLElement | null {
		const active = document.activeElement as HTMLElement | null;
		if (active && list.includes(active)) return active;
		const first = firstBox(list.map(boxOf), document.documentElement.dir === 'rtl');
		if (first >= 0) this.focus(list[first]);
		return null;
	}

	#direction(direction: Direction) {
		const active = document.activeElement;
		const sideways = direction === 'left' || direction === 'right';
		if (sideways && active instanceof HTMLInputElement && active.type === 'range') {
			const span = Number(active.max || 100) - Number(active.min || 0);
			const step = Number(active.step) || 1;
			// About 5% of the slider per press (our own choice), never less than one step.
			const steps = Math.max(1, Math.round(span / 20 / step));
			// Right always means more, as on the slider's own arrow keys in a left-to-right page.
			const more = (direction === 'right') !== (getComputedStyle(active).direction === 'rtl');
			if (more) active.stepUp(steps);
			else active.stepDown(steps);
			settle(active);
			return;
		}
		if (sideways && active instanceof HTMLSelectElement && active.options.length > 0) {
			const count = active.options.length;
			active.selectedIndex = (active.selectedIndex + (direction === 'right' ? 1 : count - 1)) % count;
			settle(active);
			return;
		}
		const list = this.focusables();
		const current = this.#current(list);
		if (!current) return;
		const boxes = list.map(boxOf);
		const next = nextInDirection(boxes[list.indexOf(current)], boxes, direction);
		if (next >= 0) this.focus(list[next]);
		else if (!sideways) scrollBy({ top: (direction === 'down' ? 0.4 : -0.4) * innerHeight, behavior: 'smooth' });
	}

	#select() {
		const list = this.focusables();
		const element = this.#current(list);
		if (!element) return;
		if (this.settings.rumble && this.#lastPad) this.#source?.rumble?.(this.#lastPad);
		if (isTextBox(element)) return this.openKeyboard(element);
		if (element instanceof HTMLSelectElement) {
			// Menus cannot be opened from script in every webview, so select steps through them.
			element.selectedIndex = (element.selectedIndex + 1) % Math.max(1, element.options.length);
			return settle(element);
		}
		if (element instanceof HTMLInputElement && element.type === 'range') return;
		element.click();
		this.focusTick++;
	}

	openKeyboard(element: TextBox) {
		element.focus({ preventScroll: true });
		if (this.settings.steamKeyboard && this.sourceId === 'native') void openSteamKeyboard();
		if (this.settings.keyboard) this.typingInto = element;
	}

	#back() {
		const target = document.activeElement ?? document.body;
		target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
	}

	#section(step: 1 | -1) {
		const scope = this.scope();
		const sections = [...scope.querySelectorAll<HTMLElement>('section, [data-pad-section]')].filter(
			(section) => visible(section) && this.focusables(section).length > 0 && !section.parentElement?.closest('section, [data-pad-section]')
		);
		if (sections.length === 0) return;
		const active = document.activeElement;
		const index = sections.findIndex((section) => section.contains(active));
		const next = sections[index < 0 ? (step > 0 ? 0 : sections.length - 1) : (index + step + sections.length) % sections.length];
		const list = this.focusables(next);
		const first = firstBox(list.map(boxOf), document.documentElement.dir === 'rtl');
		if (first < 0) return;
		list[first].focus({ preventScroll: true });
		next.scrollIntoView({ block: 'start', behavior: 'smooth' });
		this.focusTick++;
	}

	/** The hints for the top layer, with the focused control's own ones first. */
	hints(): PadHint[] {
		void this.focusTick;
		const top = this.#stack.find((layer) => layer.hints);
		return top?.hints?.() ?? [];
	}

	/** True when the focused control is a slider or menu, which take left and right. */
	get focusTakesSideways(): boolean {
		void this.focusTick;
		if (typeof document === 'undefined') return false;
		const active = document.activeElement;
		return (active instanceof HTMLInputElement && active.type === 'range') || active instanceof HTMLSelectElement;
	}
}

async function openSteamKeyboard() {
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('pad_steam_keyboard');
	} catch {
		// Not on Linux, or Steam is not running: the Songbird keyboard is still there.
	}
}

export const pad = new PadNav();
