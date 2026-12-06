/**
 * The rented GPU's status from the room (`GET /api/gpu`, host only), shared by everything on the
 * host screen that shows it: the top bar's GPU button (GpuButton.svelte) and Settings' Rented GPU
 * card (RentedGpuPanel.svelte). One poll for both, kept close to the truth: every 2 s while
 * machines start, 5 s while one works, else 10 s (the card's cadence since PR 160). The room
 * reads the credit left again each minute, and at once (`fresh`) when the GPU details open or the
 * screen comes back into view, say after adding credit on the rental site (Trevor, 2026-12-05:
 * "i added credit but app doesn't reflect new balance").
 */
import type { RentedGpuStatus } from '#lib/core/prep/rented-gpu.ts';

class GpuFeed {
	status = $state<RentedGpuStatus | null>(null);
	/** This device's clock when the last status came, to keep clocks ticking between updates. */
	receivedAt = $state(Date.now());
	/** The last poll got no answer. */
	failed = $state(false);
	#users = 0;
	#key = '';
	#timer: ReturnType<typeof setTimeout> | undefined;

	/** Takes any answer that carries the status, such as one from a Stop or a sign-in. */
	accept(answer: unknown): void {
		if (answer && typeof answer === 'object' && 'settings' in answer) {
			this.status = answer as RentedGpuStatus;
			this.receivedAt = Date.now();
		}
	}

	/** Asks the room now; `fresh` has it ask the rental site about the account (credit) again too. */
	async refresh(fresh = false): Promise<void> {
		if (!this.#key) return;
		try {
			const response = await fetch(fresh ? '/api/gpu?fresh=1' : '/api/gpu', { headers: { 'x-songbird-key': this.#key } });
			this.accept(await response.json().catch(() => null));
			this.failed = !response.ok;
		} catch {
			this.failed = true;
		}
	}

	/** Polls while at least one part follows; returns the call that stops following. */
	follow(hostKey: string): () => void {
		if (!hostKey) return () => undefined;
		this.#key = hostKey;
		if (this.#users++ === 0) {
			void this.#poll();
			document.addEventListener('visibilitychange', this.#shown);
		}
		return () => {
			if (--this.#users === 0) {
				clearTimeout(this.#timer);
				this.#timer = undefined;
				document.removeEventListener('visibilitychange', this.#shown);
			}
		};
	}

	/** Back on the screen, maybe from the rental site's billing page: the credit may have changed. */
	#shown = () => {
		if (document.visibilityState === 'visible') void this.refresh(true);
	};

	async #poll(): Promise<void> {
		await this.refresh();
		if (this.#users === 0) return;
		const phase = this.status?.phase;
		this.#timer = setTimeout(() => void this.#poll(), phase === 'starting' ? 2000 : phase === 'ready' ? 5000 : 10_000);
	}
}

export const gpuFeed = new GpuFeed();
