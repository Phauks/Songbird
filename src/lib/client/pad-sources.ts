/**
 * Adapters for the ControllerSource port (src/lib/core/ports.ts). Plan: docs/controllers.md.
 *
 * - `NativePadSource`: the desktop app reads controllers itself with gilrs
 *   (src-tauri/src/gamepad.rs) and sends each press to the focused window.
 * - `WebPadSource`: the browser's Gamepad API (https://w3c.github.io/gamepad/), for the phone page
 *   and a Songbird Box opened in a browser. Browsers only report pads using the "standard"
 *   mapping in a known button order, and only after a button is pressed on the page.
 *
 * Sticks become d-pad presses here, through `stickDirection` in src/lib/core/controller/pad.ts, so the
 * screens only ever see buttons.
 */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { STANDARD_BUTTONS, stickDirection, type Direction, type PadInfo } from '#lib/core/controller/pad.ts';
import type { ControllerSource, PadEvent } from '#lib/core/ports.ts';

type Listener = (event: PadEvent) => void;

/** Turns stick positions into direction presses, per pad and stick. */
class Sticks {
	#held = new Map<string, Direction | null>();
	#x = new Map<string, number>();
	#y = new Map<string, number>();

	constructor(readonly listener: Listener) {}

	move(pad: PadInfo, stick: 'l' | 'r', axis: 'x' | 'y', value: number) {
		// Only the left stick moves the ring; the right one is left for later (scrolling).
		if (stick !== 'l') return;
		const key = pad.id;
		(axis === 'x' ? this.#x : this.#y).set(key, value);
		const before = this.#held.get(key) ?? null;
		const now = stickDirection(this.#x.get(key) ?? 0, this.#y.get(key) ?? 0, before);
		if (now === before) return;
		if (before) this.listener({ kind: 'up', button: before, pad });
		if (now) this.listener({ kind: 'down', button: now, pad });
		this.#held.set(key, now);
	}
}

interface NativeStatus {
	native: boolean;
	error: string | null;
	pads: PadInfo[];
}

type NativeMessage =
	| Extract<PadEvent, { kind: 'down' | 'up' | 'connected' | 'disconnected' }>
	| { kind: 'axis'; axis: 'lx' | 'ly' | 'rx' | 'ry'; value: number; pad: PadInfo };

export class NativePadSource implements ControllerSource {
	readonly id = 'native';

	/** True when this page runs in the desktop app and the app could open the controllers. */
	static async available(): Promise<boolean> {
		if (!isTauri()) return false;
		try {
			const status = await invoke<NativeStatus>('pad_status');
			return status.native;
		} catch {
			// Not the app's own window, or an older app without controller support.
			return false;
		}
	}

	start(listener: Listener): () => void {
		const sticks = new Sticks(listener);
		let stopped = false;
		let unlisten: (() => void) | null = null;
		void invoke<NativeStatus>('pad_status').then((status) => {
			if (!stopped) for (const pad of status.pads) listener({ kind: 'connected', pad });
		});
		// Listen as this window, so presses meant for the other Songbird window are not heard here.
		void getCurrentWebviewWindow()
			.listen<NativeMessage>('songbird://pad', ({ payload }) => {
				if (payload.kind === 'axis') {
					sticks.move(payload.pad, payload.axis[0] as 'l' | 'r', payload.axis[1] as 'x' | 'y', payload.value);
				} else listener(payload);
			})
			.then((stop) => (stopped ? stop() : (unlisten = stop)));
		return () => {
			stopped = true;
			unlisten?.();
		};
	}

	rumble(padId: string) {
		void invoke('pad_rumble', { pad: padId }).catch(() => {});
	}
}

/** Pad details from a browser Gamepad. Browsers give no vendor id, but most put it in `id`. */
function webInfo(pad: Gamepad): PadInfo {
	return { id: String(pad.index), name: pad.id, vendor: null, product: null };
}

export class WebPadSource implements ControllerSource {
	readonly id = 'web';

	static available(): boolean {
		return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
	}

	start(listener: Listener): () => void {
		const sticks = new Sticks(listener);
		const pressed = new Map<string, boolean>();
		const known = new Map<number, PadInfo>();
		let frame = 0;

		const poll = () => {
			let pads: (Gamepad | null)[] = [];
			try {
				pads = navigator.getGamepads();
			} catch {
				// Blocked by a permissions policy: nothing to read.
			}
			const seen = new Set<number>();
			for (const pad of pads) {
				if (!pad || !pad.connected) continue;
				seen.add(pad.index);
				let info = known.get(pad.index);
				if (!info) {
					info = webInfo(pad);
					known.set(pad.index, info);
					listener({ kind: 'connected', pad: info });
				}
				// Pads without the standard mapping have buttons in any order; only sticks are safe.
				if (pad.mapping === 'standard') {
					pad.buttons.forEach((button, index) => {
						const name = STANDARD_BUTTONS[index];
						if (!name) return;
						const key = `${pad.index}:${index}`;
						const down = button.pressed;
						if (down !== (pressed.get(key) ?? false)) listener({ kind: down ? 'down' : 'up', button: name, pad: info });
						pressed.set(key, down);
					});
				}
				sticks.move(info, 'l', 'x', pad.axes[0] ?? 0);
				sticks.move(info, 'l', 'y', pad.axes[1] ?? 0);
			}
			for (const [index, info] of known) {
				if (seen.has(index)) continue;
				known.delete(index);
				listener({ kind: 'disconnected', pad: info });
			}
			frame = requestAnimationFrame(poll);
		};
		frame = requestAnimationFrame(poll);
		return () => cancelAnimationFrame(frame);
	}

	rumble(padId: string) {
		const pad = navigator.getGamepads?.()[Number(padId)];
		// Chromium's vibration actuator (https://w3c.github.io/gamepad/extensions.html); others skip it.
		const actuator = (pad as (Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: object) => Promise<unknown> } }) | null)
			?.vibrationActuator;
		void actuator?.playEffect?.('dual-rumble', { duration: 60, weakMagnitude: 0.4, strongMagnitude: 0 })?.catch(() => {});
	}
}

/**
 * The source for this page: native in the desktop app when it works, else the browser's.
 *
 * In the app on Linux the webview's own Gamepad API is still poked once. A WebKitGTK bug spins
 * the CPU when a controller event arrives before any page has called `getGamepads()`
 * (https://github.com/elripalda/RecompLauncher/issues/709); one call avoids that state.
 */
export async function pickPadSource(): Promise<ControllerSource | null> {
	if (await NativePadSource.available()) {
		try {
			navigator.getGamepads?.();
		} catch {
			// Not allowed here; nothing to work around.
		}
		return new NativePadSource();
	}
	return WebPadSource.available() ? new WebPadSource() : null;
}
