// Sends mixer changes to the room. A fader fires many times a second, so changes are joined and
// only the last of them is sent, after a short pause.
import type { MixSettings } from '#lib/core/room/queue.ts';
import type { RoomConnection } from '#lib/client/room.svelte.ts';

const PAUSE_MS = 120;

/** A function that sends a change to the mix, joined with others made within a short pause. */
export function mixSender(room: () => RoomConnection | null): (change: Partial<MixSettings>) => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let pending: Partial<MixSettings> = {};
	return (change) => {
		pending = { ...pending, ...change };
		clearTimeout(timer);
		timer = setTimeout(() => {
			room()?.send({ type: 'mix', mix: pending });
			pending = {};
		}, PAUSE_MS);
	};
}
