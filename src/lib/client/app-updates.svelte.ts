/**
 * The admin screen's view of the desktop app's updates.
 *
 * - `TauriAppUpdater`: the AppUpdater port (src/lib/core/ports.ts) over the commands in
 *   src-tauri/src/updates.rs. Only the app's admin window may call them
 *   (src-tauri/capabilities/updates.json).
 * - `AppUpdates`: keeps the latest status as Svelte state for the header and the Updates card,
 *   asking often while something is happening and rarely otherwise.
 */
import type { AppUpdater } from '#lib/core/ports.ts';
import type { UpdateSettings, UpdateStatus } from '#lib/core/updates/updates.ts';

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

function tauriInvoke(): Invoke | null {
	if (typeof window === 'undefined') return null;
	const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
	return internals?.invoke ? internals.invoke.bind(internals) : null;
}

export class TauriAppUpdater implements AppUpdater {
	readonly #invoke: Invoke;

	constructor(invoke: Invoke) {
		this.#invoke = invoke;
	}

	/** The desktop app's updater, or null in a plain browser. */
	static create(): TauriAppUpdater | null {
		const invoke = tauriInvoke();
		return invoke ? new TauriAppUpdater(invoke) : null;
	}

	status(): Promise<UpdateStatus> {
		return this.#invoke('update_status');
	}
	check(): Promise<UpdateStatus> {
		return this.#invoke('update_check');
	}
	setSettings(settings: UpdateSettings): Promise<UpdateStatus> {
		return this.#invoke('update_settings', { settings });
	}
	install(): Promise<UpdateStatus> {
		return this.#invoke('update_install');
	}
	cancel(): Promise<UpdateStatus> {
		return this.#invoke('update_cancel');
	}
}

/** How often to ask, in ms: quickly while checking or downloading, otherwise once a minute. */
const BUSY_MS = 700;
const QUIET_MS = 60_000;

export class AppUpdates {
	status = $state<UpdateStatus | null>(null);
	/** "Not now": the header button stays hidden for this version until the app restarts. */
	dismissed = $state<string | null>(null);
	readonly #updater: AppUpdater;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;

	constructor(updater: AppUpdater) {
		this.#updater = updater;
	}

	start(): void {
		void this.#poll();
	}

	close(): void {
		this.#closed = true;
		clearTimeout(this.#timer);
	}

	async #poll(): Promise<void> {
		try {
			this.status = await this.#updater.status();
		} catch {
			// The app is restarting or the command is missing; the next poll tries again.
		}
		this.#schedule();
	}

	#schedule(): void {
		if (this.#closed) return;
		clearTimeout(this.#timer);
		const phase = this.status?.phase ?? 'idle';
		const busy = phase === 'checking' || phase === 'downloading' || phase === 'preparing' || phase === 'restarting';
		this.#timer = setTimeout(() => void this.#poll(), busy ? BUSY_MS : QUIET_MS);
	}

	async #run(job: () => Promise<UpdateStatus>): Promise<void> {
		try {
			this.status = await job();
		} catch (error) {
			if (this.status) this.status = { ...this.status, error: String(error) };
		}
		this.#schedule();
	}

	check(): Promise<void> {
		if (this.status) this.status = { ...this.status, phase: 'checking', error: null };
		return this.#run(() => this.#updater.check());
	}

	setSettings(settings: Partial<UpdateSettings>): Promise<void> {
		if (!this.status) return Promise.resolve();
		const next = { ...this.status.settings, ...settings };
		this.status = { ...this.status, settings: next };
		return this.#run(() => this.#updater.setSettings(next));
	}

	install(): Promise<void> {
		return this.#run(() => this.#updater.install());
	}

	cancel(): Promise<void> {
		return this.#run(() => this.#updater.cancel());
	}
}
