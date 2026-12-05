/**
 * The words of one alert in the top bar's list (src/lib/core/errors/alerts.ts). Most alerts are
 * worded as their problem (problem-words.ts). "Songbird can't rent a GPU machine" says the
 * rented GPU's own reason, so the host knows what to change (approved queue row mockup, Trevor
 * 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu).
 */
import type { Alert } from '#lib/core/errors/alerts.ts';
import { isGpuProblem, type GpuProblem } from '#lib/core/prep/rented-gpu.ts';
import { wordsFor } from '#lib/client/problem-words.ts';
import { m } from '#lib/paraglide/messages.js';

const GPU_CAUSE_WORDS: Record<GpuProblem, () => string> = {
	'no-key': m.gpu_cause_no_key,
	'key-refused': m.gpu_cause_key_refused,
	budget: m.gpu_cause_budget,
	'no-offer': m.gpu_cause_no_offer,
	'no-worker': m.gpu_cause_no_worker,
	'start-failed': m.gpu_cause_start_failed,
	unreachable: m.gpu_cause_unreachable,
	keychain: m.gpu_cause_keychain,
	provider: m.gpu_cause_provider,
	'search-limit': m.gpu_cause_search_limit
};

export function alertWords(alert: Alert): { title: string; fix: string } | null {
	const words = wordsFor(alert.problems[0], 'admin');
	if (!words) return null;
	if (alert.code === 'separator-missing' && isGpuProblem(alert.cause)) return { title: words.title, fix: GPU_CAUSE_WORDS[alert.cause]() };
	return words;
}

/** True when the fix is on the Rented GPU card, so the alert offers a button that opens it. */
export function opensRentedGpu(alert: Alert): boolean {
	return alert.code === 'separator-missing';
}

/** Why no GPU machine can be had, and what to change, without naming the rental site. */
export function gpuCauseWords(code: GpuProblem): string {
	return GPU_CAUSE_WORDS[code]();
}
