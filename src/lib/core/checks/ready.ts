/**
 * "Ready to host?" (mockup approved by Trevor, 2026-12-04,
 * https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp): a short check of the device the host uses
 * and the host's account, before guests arrive. It replaces Device check, which measured a
 * desktop computer's hardware for song prep that now runs only on a rented GPU. Four parts:
 *
 *   sound       a test tune from this device; the host says whether they heard it
 *   mic         a microphone on this device moves a level bar; the host says whether it moved
 *   connection  how long the room takes to answer this device
 *   gpu         the rented GPU account: signed in, credit, machines for rent at the host's price
 *
 * Pure: the screen (src/lib/ui/ReadyCheck.svelte) plays, listens and asks the relay.
 */
import type { RentedGpuStatus } from '../prep/rented-gpu.ts';

export const READY_PARTS = ['sound', 'mic', 'connection', 'gpu'] as const;
export type ReadyPart = (typeof READY_PARTS)[number];

/**
 * `waiting`: not checked yet, or waiting for the host to answer. `checking`: running now.
 * `problem`: checked and something needs the host. `not-set-up`: the host has not set it up yet.
 */
export type ReadyState = 'waiting' | 'checking' | 'ready' | 'problem' | 'not-set-up';

export function readyCount(states: Readonly<Record<ReadyPart, ReadyState>>): number {
	return READY_PARTS.filter((part) => states[part] === 'ready').length;
}

/** Times the room is asked, to take the best answer: one slow answer is not the connection. */
export const CONNECTION_TRIES = 3;
/** Above this (our own choice), the host is told the connection is slow: guests' songs and taps lag. */
export const SLOW_CONNECTION_MS = 800;

export type ConnectionResult = { state: 'ready'; ms: number; slow: boolean } | { state: 'problem' };

/** The best of the round trips that answered; a problem when none did. */
export function connectionResult(tries: readonly (number | null)[]): ConnectionResult {
	const answered = tries.filter((ms): ms is number => ms !== null && Number.isFinite(ms) && ms >= 0);
	if (!answered.length) return { state: 'problem' };
	const ms = Math.round(Math.min(...answered));
	return { state: 'ready', ms, slow: ms > SLOW_CONNECTION_MS };
}

/** Credit below this, in dollars, is shown as a problem to fix before guests arrive (our own choice). */
export const LOW_CREDIT_DOLLARS = 1;

export type GpuReason = 'ready' | 'not-signed-in' | 'key-refused' | 'no-machines' | 'no-answer' | 'low-credit';

export interface GpuResult {
	state: ReadyState;
	reason: GpuReason;
	/** Prepaid credit in dollars, when the provider says. */
	credit?: number;
}

/**
 * The account from `GET /api/gpu`, and how many machines `GET /api/gpu/offers` found at the host's
 * price (null when that failed, or the status itself failed).
 */
export function gpuResult(status: Pick<RentedGpuStatus, 'keySaved' | 'account' | 'problem'> | null, machines: number | null): GpuResult {
	if (!status) return { state: 'problem', reason: 'no-answer' };
	if (!status.keySaved) return { state: 'not-set-up', reason: 'not-signed-in' };
	const credit = status.account?.balance;
	const withCredit = credit === undefined ? {} : { credit };
	if (status.problem?.code === 'key-refused') return { state: 'problem', reason: 'key-refused', ...withCredit };
	if (machines === null) return { state: 'problem', reason: 'no-answer', ...withCredit };
	if (machines === 0) return { state: 'problem', reason: 'no-machines', ...withCredit };
	if (credit !== undefined && credit < LOW_CREDIT_DOLLARS) return { state: 'problem', reason: 'low-credit', credit };
	return { state: 'ready', reason: 'ready', ...withCredit };
}

/**
 * How loud a stretch of mic samples is, 0 to 1, for the level bar: the RMS in decibels, with
 * -60 dBFS (quiet room) at 0 and 0 dBFS at 1.
 */
export function micLevel(samples: Float32Array): number {
	if (!samples.length) return 0;
	let sum = 0;
	for (const sample of samples) sum += sample * sample;
	const rms = Math.sqrt(sum / samples.length);
	if (rms <= 0) return 0;
	return Math.max(0, Math.min(1, (20 * Math.log10(rms) + 60) / 60));
}
