/**
 * Runs the steps of a room's alarm one by one, so a step that throws never keeps the later ones
 * from running. Cloudflare tries a throwing alarm again only six times and then leaves it until
 * a new one is set (https://developers.cloudflare.com/durable-objects/api/alarms/), so an error
 * that repeats would otherwise stop everything the alarm does: following song prep, the rented
 * machines' time and money limits, and closing a room nobody has open.
 */
export type AlarmStep = readonly [name: string, work: () => Promise<unknown> | unknown];

/** Runs every step in order. `failed` hears each one that threw. True when none did. */
export async function runAlarmSteps(steps: readonly AlarmStep[], failed: (name: string, error: unknown) => void): Promise<boolean> {
	let clean = true;
	for (const [name, work] of steps) {
		try {
			await work();
		} catch (error) {
			clean = false;
			try {
				failed(name, error);
			} catch {
				// Telling about a failure must not stop the steps either.
			}
		}
	}
	return clean;
}
