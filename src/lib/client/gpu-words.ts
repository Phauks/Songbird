/**
 * Words for the rented GPU card (src/lib/ui/RentedGpuPanel.svelte): stop reasons, problem codes
 * and the machine's uptime. Core and the room server send codes (src/lib/core/prep/rented-gpu.ts);
 * this file says them in the screen's language (docs/languages.md, rule 5). Kept apart from
 * words.ts so the rented GPU option can be taken out in one piece (docs/rented-gpu.md).
 */
import type {
  GpuProblem,
  RentedGpuSettings,
  RentedGpuStatus,
  StopReason,
} from "#lib/core/prep/rented-gpu.ts";
import { formatDecimal, language } from "#lib/client/language.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

/** "11:42 PM" in the screen's language. */
export function clockTime(ms: number): string {
  return new Intl.DateTimeFormat(language(), { timeStyle: "short" }).format(
    new Date(ms),
  );
}

/** "4 h", "1.5 h". */
export function hoursWords(hours: number): string {
  return m.gpu_hours_value({
    hours: formatDecimal(hours, Number.isInteger(hours) ? 0 : 1),
  });
}

/** "12 min", "1 h 12 min". */
export function uptimeWords(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes < 60
    ? m.gpu_up_minutes({ minutes })
    : m.gpu_up_hours({
        hours: Math.floor(minutes / 60),
        minutes: minutes % 60,
      });
}

/** "RTX 3060 in Quebec, CA", or just the card, or nothing when the provider said neither. */
export function machineWords(
  machine: RentedGpuStatus["machine"],
): string | null {
  if (!machine?.gpu) return null;
  return machine.place
    ? m.gpu_machine({ gpu: machine.gpu, place: machine.place })
    : machine.gpu;
}

/** "Stopped at 10:05 PM: no songs for 20 minutes." */
export function stopWords(
  stop: { reason: StopReason; at: number },
  settings: RentedGpuSettings,
): string {
  const time = clockTime(stop.at);
  switch (stop.reason) {
    case "max-hours":
      return m.gpu_stop_max_hours({
        time,
        hours: formatDecimal(
          settings.maxHours,
          Number.isInteger(settings.maxHours) ? 0 : 1,
        ),
      });
    case "idle":
      return m.gpu_stop_idle({ time, minutes: settings.idleMinutes });
    case "budget":
      return m.gpu_stop_budget({ time });
    case "start-timeout":
      return m.gpu_stop_start_timeout({ time });
    case "turned-off":
      return m.gpu_stop_turned_off({ time });
    case "host":
      return m.gpu_stop_host({ time });
    case "closing":
      return m.gpu_stop_closing({ time });
    case "failed":
      return m.gpu_stop_failed({ time });
    case "leftover":
      return m.gpu_stop_leftover({ time });
  }
}

/** Why no machine could be had, naming the rental site ("Vast.ai"). */
export function gpuProblemWords(code: GpuProblem, provider: string): string {
  switch (code) {
    case "no-key":
      return m.gpu_problem_no_key({ provider });
    case "budget":
      return m.gpu_problem_budget();
    case "no-offer":
      return m.gpu_problem_no_offer();
    case "no-worker":
      return m.gpu_problem_no_worker();
    case "start-failed":
      return m.gpu_problem_start_failed();
    case "unreachable":
      return m.gpu_problem_unreachable();
    case "keychain":
      return m.gpu_problem_keychain();
    case "provider":
      return m.gpu_problem_provider({ provider });
  }
}
