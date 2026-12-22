/**
 * Words for the rented GPU card (src/lib/ui/RentedGpuPanel.svelte): stop reasons, problem codes
 * and the machine's uptime. Core and the room send codes (src/lib/core/prep/rented-gpu.ts);
 * this file says them in the screen's language (docs/languages.md, rule 5). Kept apart from
 * words.ts so the rented GPU option can be taken out in one piece (docs/rented-gpu.md).
 */
import type { GpuProblem, RentedGpuSettings, RentedGpuStatus, StopReason } from '#lib/core/prep/rented-gpu.ts';
import type { DropReason, RentalEvent, StartStage, SwapReason } from '#lib/core/prep/rental-log.ts';
import { prepStepWords } from '#lib/client/words.ts';
import { wordsFor } from '#lib/client/problem-words.ts';
import { formatDecimal, formatDollars, language, regionalLanguage } from '#lib/client/language.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

/** "11:42 PM" in the screen's language. */
export function clockTime(ms: number): string {
	return new Intl.DateTimeFormat(regionalLanguage(), { timeStyle: 'short' }).format(new Date(ms));
}

/** "4 h", "1.5 h". */
export function hoursWords(hours: number): string {
	return m.gpu_hours_value({
		hours: formatDecimal(hours, Number.isInteger(hours) ? 0 : 1)
	});
}

/** "12 min", "1 h 12 min". */
export function uptimeWords(ms: number): string {
	const minutes = Math.max(0, Math.floor(ms / 60_000));
	return minutes < 60
		? m.gpu_up_minutes({ minutes })
		: m.gpu_up_hours({
				hours: Math.floor(minutes / 60),
				minutes: minutes % 60
			});
}

/** "RTX 3060 in Quebec, CA", or just the card, or nothing when the provider said neither. */
export function machineWords(machine: RentedGpuStatus['machine']): string | null {
	if (!machine?.gpu) return null;
	return machine.place ? m.gpu_machine({ gpu: machine.gpu, place: machine.place }) : machine.gpu;
}

/** "Stopped at 10:05 PM: no songs for 20 minutes." */
export function stopWords(stop: { reason: StopReason; at: number }, settings: RentedGpuSettings): string {
	const time = clockTime(stop.at);
	switch (stop.reason) {
		case 'max-hours':
			return m.gpu_stop_max_hours({
				time,
				hours: formatDecimal(settings.maxHours, Number.isInteger(settings.maxHours) ? 0 : 1)
			});
		case 'idle':
			return m.gpu_stop_idle({ time, minutes: settings.idleMinutes });
		case 'budget':
			return m.gpu_stop_budget({ time });
		case 'start-timeout':
			return m.gpu_stop_start_timeout({ time });
		case 'host':
			return m.gpu_stop_host({ time });
		case 'closing':
			return m.gpu_stop_closing({ time });
		case 'failed':
			return m.gpu_stop_failed({ time });
		case 'leftover':
			return m.gpu_stop_leftover({ time });
		case 'signed-out':
			return m.gpu_stop_signed_out({ time });
	}
}

/** Why no machine could be had, naming the rental site ("Vast.ai"). */
export function gpuProblemWords(code: GpuProblem, provider: string): string {
	switch (code) {
		case 'no-key':
			return m.gpu_problem_no_key({ provider });
		case 'key-refused':
			return m.gpu_problem_key_refused({ provider });
		case 'budget':
			return m.gpu_problem_budget();
		case 'no-offer':
			return m.gpu_problem_no_offer();
		case 'no-worker':
			return m.gpu_problem_no_worker();
		case 'start-failed':
			return m.gpu_problem_start_failed();
		case 'unreachable':
			return m.gpu_problem_unreachable();
		case 'keychain':
			return m.gpu_problem_keychain();
		case 'provider':
			return m.gpu_problem_provider({ provider });
		case 'search-limit':
			return m.gpu_problem_search_limit({ provider });
	}
}

const STAGE_WORDS: Record<StartStage, () => string> = {
	rented: m.gpu_stage_rented,
	machine: m.gpu_stage_machine,
	bundle: m.gpu_stage_bundle,
	setup: m.gpu_stage_setup,
	checks: m.gpu_stage_checks,
	ready: m.gpu_stage_ready
};

/** "Songbird download 62%", "Start-up checks". */
export function stageWords(stage: StartStage, percent?: number): string {
	return stage === 'bundle' && percent !== undefined ? m.gpu_stage_bundle_percent({ percent }) : STAGE_WORDS[stage]();
}

const DROP_WORDS: Record<DropReason, () => string> = {
	'no-hello': m.gpu_drop_no_hello,
	'no-gpu': m.gpu_drop_no_gpu,
	'wrong-gpu': m.gpu_drop_wrong_gpu,
	'small-gpu': m.gpu_drop_small_gpu,
	'gpu-busy': m.gpu_drop_gpu_busy,
	'too-slow': m.gpu_drop_too_slow,
	'checks-failed': m.gpu_drop_checks_failed,
	'machine-failed': m.gpu_drop_machine_failed,
	'lost-race': m.gpu_drop_lost_race,
	stopped: m.gpu_drop_stopped,
	host: m.gpu_drop_host
};

const countryList = (codes: readonly string[]) => {
	const names = new Intl.DisplayNames([language()], { type: 'region' });
	return new Intl.ListFormat(language(), { type: 'conjunction' }).format(codes.map((code) => names.of(code) ?? code));
};

/** One console line's words; the machine's card is shown beside it, so lines about one machine leave it out. */
export function rentalEventWords(event: RentalEvent, onlyCountries: boolean): string {
	switch (event.code) {
		case 'search': {
			const price = formatDollars(event.price);
			if (!event.countries.length) return m.gpu_log_search_any({ price });
			const countries = countryList(event.countries);
			return onlyCountries ? m.gpu_log_search_only({ price, countries }) : m.gpu_log_search_in({ price, countries });
		}
		case 'found':
			return m.gpu_log_found({ count: event.count });
		case 'none-found':
			return m.gpu_log_none();
		case 'rented':
			return m.gpu_log_rented({ place: event.place, price: formatDollars(event.price, 3) });
		case 'rent-failed':
			return m.gpu_log_rent_failed({ gpu: event.gpu, place: event.place });
		case 'hello':
			return event.freeGb === undefined ? m.gpu_log_hello_plain() : m.gpu_log_hello({ free: event.freeGb });
		case 'step':
			if (event.step === 'bundle') return event.percent === undefined ? m.gpu_log_step_bundle() : m.gpu_log_step_bundle_percent({ percent: event.percent });
			return event.step === 'tools' ? m.gpu_log_step_tools() : event.step === 'models' ? m.gpu_log_step_models() : m.gpu_log_step_worker();
		case 'dropped':
			return m.gpu_log_dropped({ why: DROP_WORDS[event.why](), cost: formatDollars(event.cost, 3) });
		case 'ready':
			return m.gpu_log_ready({ seconds: event.seconds });
		case 'check': {
			const name = CHECK_WORDS[event.check]?.() ?? event.check;
			const seconds = formatDecimal(event.seconds, 1);
			return event.ok ? m.gpu_log_check_ok({ name, seconds }) : m.gpu_log_check_failed({ name, seconds });
		}
		case 'song': {
			if (event.step !== 'failed') return m.gpu_log_song({ title: event.title, step: prepStepWords(event.step) });
			const why = event.problem ? wordsFor({ id: '', code: event.problem, at: 0 }, 'admin')?.title : undefined;
			return why ? m.gpu_log_song_failed({ title: event.title, why }) : m.gpu_log_song({ title: event.title, step: prepStepWords('failed') });
		}
		case 'no-answer':
			return m.gpu_log_no_answer({ times: event.times });
		case 'swap':
			return m.gpu_log_swap({ why: SWAP_WORDS[event.why]() });
		case 'stopped':
			return m.gpu_log_dropped({ why: STOP_LOG_WORDS[event.reason](), cost: formatDollars(event.cost, 3) });
	}
}

/** The worker's start-up checks and downloads (processor/src/worker.rs), by name. */
const CHECK_WORDS: Record<string, () => string> = {
	engine: m.gpu_check_engine,
	'lead-model': m.gpu_check_lead_model,
	'beat-models': m.gpu_check_beat_models,
	youtube: m.gpu_check_youtube,
	'lyrics-models': m.gpu_check_lyrics_models
};

const SWAP_WORDS: Record<SwapReason, () => string> = {
	'no-answer': m.gpu_swap_no_answer,
	youtube: m.gpu_swap_youtube,
	stalled: m.gpu_swap_stalled,
	host: m.gpu_swap_host
};

/** Why the machine at work stopped, as one short sentence in the console. */
const STOP_LOG_WORDS: Record<StopReason, () => string> = {
	'max-hours': m.gpu_log_stop_max_hours,
	idle: m.gpu_log_stop_idle,
	budget: m.gpu_log_stop_budget,
	'start-timeout': m.gpu_log_stop_start_timeout,
	host: m.gpu_log_stop_host,
	closing: m.gpu_log_stop_closing,
	failed: m.gpu_log_stop_failed,
	leftover: m.gpu_log_stop_leftover,
	'signed-out': m.gpu_log_stop_signed_out
};
