/**
 * Words for the Device check screen. Checks send ids, verdicts and fact codes
 * (src/lib/core/checks/); this file turns them into the screen's language (docs/languages.md).
 * A new check adds its name here, and words for any new fact it reports.
 */
import type { CheckFact, CheckResult, Verdict } from '#lib/core/checks/device-check.ts';
import { language } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

const NAMES: Record<string, () => string> = {
	'rented-gpu': m.device_check_name_rented_gpu,
	'gpu-offers': m.device_check_name_gpu_offers,
	'gpu-worker': m.device_check_name_gpu_worker,
	'guests-anywhere': m.device_check_name_guests_anywhere,
	'stage-visuals': m.device_check_name_stage_visuals,
	'key-and-tempo': m.device_check_name_key_and_tempo
};

export function checkName(id: string): string {
	return NAMES[id]?.() ?? m.device_check_name_other({ id });
}

const CHIPS: Record<Verdict, () => string> = {
	ready: m.device_check_chip_ready,
	slow: m.device_check_chip_slow,
	cloud: m.device_check_chip_cloud,
	'not-here': m.device_check_chip_not_here,
	'not-set-up': m.device_check_chip_not_set_up,
	failed: m.device_check_chip_failed
};

export function verdictWord(verdict: Verdict): string {
	return CHIPS[verdict]();
}

function whole(n: number): string {
	return new Intl.NumberFormat(language(), { maximumFractionDigits: 0 }).format(n);
}

/** "$4.50" or "$0.065": rental prices are in US dollars. */
export function dollars(amount: number): string {
	return new Intl.NumberFormat(language(), { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: amount < 1 ? 3 : 2 }).format(amount);
}

/** "16 GB" or "512 MB", in the screen's language. */
export function size(bytes: number): string {
	const gb = bytes / 1e9;
	const [value, unit] = gb >= 1 ? [gb, 'gigabyte'] : [bytes / 1e6, 'megabyte'];
	return new Intl.NumberFormat(language(), { style: 'unit', unit, maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}

function fact(result: CheckResult, code: string): CheckFact['value'] | undefined {
	return result.facts.find((f) => f.code === code)?.value;
}

/** The line under a check's name. */
export function checkDetail(result: CheckResult): string {
	if (fact(result, 'stopped') === true) return m.device_check_detail_stopped();
	if (result.verdict === 'failed' && fact(result, 'error') !== undefined) return m.device_check_detail_failed();
	if (result.verdict === 'not-here') return m.device_check_detail_not_here();
	switch (result.id) {
		case 'rented-gpu': {
			const provider = String(fact(result, 'provider') ?? '');
			if (result.verdict === 'not-set-up') return m.device_check_detail_gpu_no_key();
			if (fact(result, 'key-refused') === true) return m.device_check_detail_gpu_key_refused({ provider });
			const balance = fact(result, 'balance');
			return typeof balance === 'number' ? m.device_check_detail_gpu_signed_in({ provider, balance: dollars(balance) }) : m.device_check_detail_gpu_signed_in_plain({ provider });
		}
		case 'gpu-offers': {
			if (result.verdict === 'not-set-up') return m.device_check_detail_offers_need_key();
			const count = fact(result, 'offers');
			const price = fact(result, 'cheapest-per-hour');
			if (typeof count !== 'number' || count === 0 || typeof price !== 'number') return m.device_check_detail_no_offers();
			return m.device_check_detail_offers({ count: whole(count), gpu: String(fact(result, 'cheapest-gpu') ?? ''), price: dollars(price) });
		}
		case 'gpu-worker':
			return result.verdict === 'ready' ? m.device_check_detail_worker_ready() : m.device_check_detail_no_worker();
		case 'guests-anywhere': {
			const relay = fact(result, 'relay');
			if (relay === 'reachable') return m.device_check_detail_relay_reachable();
			return relay === 'unreachable' ? m.device_check_detail_relay_unreachable() : m.device_check_detail_relay_off();
		}
		case 'stage-visuals': {
			const fps = fact(result, 'fps');
			if (typeof fps !== 'number') return m.device_check_detail_no_webgl();
			return result.verdict === 'slow' ? m.device_check_detail_fps_slow({ fps: whole(fps) }) : m.device_check_detail_fps({ fps: whole(fps) });
		}
		case 'key-and-tempo': {
			const speed = fact(result, 'faster-than-playing');
			return typeof speed === 'number' ? m.device_check_detail_stretch({ speed: whole(speed) }) : m.device_check_detail_no_worklet();
		}
	}
	return '';
}
