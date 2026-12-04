/**
 * The Device check screen's calls to the room server (box/device-check-api.ts). Every call
 * carries the host key.
 */
import type { CheckCost, CheckResult, DeviceCheckStatus } from '#lib/core/checks/device-check.ts';

const headers = (key: string) => ({ 'content-type': 'application/json', 'x-songbird-key': key });

async function call(key: string, path: string, body?: unknown): Promise<DeviceCheckStatus | null> {
	try {
		const response = await fetch(path, body === undefined ? { headers: headers(key) } : { method: 'POST', headers: headers(key), body: JSON.stringify(body) });
		if (!response.ok && response.status !== 409) return null;
		return (await response.json()) as DeviceCheckStatus;
	} catch {
		return null;
	}
}

export const deviceCheckStatus = (key: string) => call(key, '/api/device-check');
export const runDeviceChecks = (key: string, upTo: CheckCost, only?: string[]) => call(key, '/api/device-check/run', { upTo, only });
export const stopDeviceChecks = (key: string) => call(key, '/api/device-check/stop', {});
export const saveScreenResults = (key: string, results: CheckResult[]) => call(key, '/api/device-check/screen', { results });

/** Saves every result to this computer's downloads. Nothing is sent anywhere else. */
export async function exportDeviceCheck(key: string): Promise<boolean> {
	try {
		const response = await fetch('/api/device-check/export', { headers: { 'x-songbird-key': key } });
		if (!response.ok) return false;
		const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'songbird-device-check.json';
		const url = URL.createObjectURL(await response.blob());
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 10_000);
		return true;
	} catch {
		return false;
	}
}
