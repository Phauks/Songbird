/**
 * The host screen's calls for problems and help (docs/errors.md). Every call carries the host
 * key; the room server refuses them without it.
 */
import type { HelpAction } from '#lib/core/errors/help.ts';
import { language } from '#lib/client/language.svelte.ts';
import { refusalWords } from '#lib/client/problem-words.ts';
import { m } from '#lib/paraglide/messages.js';

export interface HelperStatus {
	id: 'room' | 'downloader' | 'separator' | 'relay';
	state: 'ready' | 'missing' | 'off' | 'reconnecting' | 'update';
	detail: string;
}

export interface HelpStatus {
	helpers: HelperStatus[];
	/** The help buttons this Songbird can do; the others show as words only. */
	actions: HelpAction[];
}

async function post(key: string, path: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
	try {
		const response = await fetch(path, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-songbird-key': key },
			body: JSON.stringify(body)
		});
		const data = (await response.json().catch(() => ({}))) as { reason?: unknown; code?: unknown };
		return response.ok ? { ok: true } : { ok: false, error: refusalWords(data) };
	} catch {
		return { ok: false, error: m.common_server_unreachable() };
	}
}

/** Try again, Dismiss, or try every failed song again. */
export function problemAction(key: string, action: 'retry' | 'dismiss' | 'retry-failed', id?: string) {
	return post(key, '/api/problems', { action, id });
}

export function updateDownloader(key: string) {
	return post(key, '/api/help/update-downloader', {});
}

export function reconnectRelay(key: string) {
	return post(key, '/api/remote', { again: true });
}

export async function helpStatus(key: string): Promise<HelpStatus | null> {
	try {
		const response = await fetch('/api/help', { headers: { 'x-songbird-key': key } });
		return response.ok ? ((await response.json()) as HelpStatus) : null;
	} catch {
		return null;
	}
}

/** Saves the diagnostics file to this computer's downloads. Nothing is sent anywhere else. */
export async function exportDiagnostics(key: string, includeNames: boolean): Promise<{ ok: boolean; error?: string }> {
	try {
		const response = await fetch(`/api/diagnostics${includeNames ? '?names=1' : ''}`, { headers: { 'x-songbird-key': key } });
		if (!response.ok) return { ok: false, error: m.problems_diagnostics_failed() };
		const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'songbird-diagnostics.json';
		const url = URL.createObjectURL(await response.blob());
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 10_000);
		return { ok: true };
	} catch {
		return { ok: false, error: m.common_server_unreachable() };
	}
}

/** "8:41 PM" in the host's own time. */
export function timeOfDay(ms: number): string {
	return new Date(ms).toLocaleTimeString(language(), { hour: 'numeric', minute: '2-digit' });
}
