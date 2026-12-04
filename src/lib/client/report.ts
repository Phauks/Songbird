/**
 * The report panel's calls to the relay (relay/src/help.ts). The relay builds and scrubs
 * the report; this screen shows it and opens the link. Nothing is sent to GitHub from here.
 */
import type { ReportContext, ReportInput } from '#lib/core/errors/report.ts';

/** What POST /api/report answers (relay/src/help.ts). */
export interface PreparedReport {
	url: string;
	text: string;
	logLines: number;
	logTotal: number;
	detailsCut: boolean;
}

export async function reportContext(key: string): Promise<ReportContext | null> {
	try {
		const response = await fetch('/api/report', { headers: { 'x-songbird-key': key } });
		return response.ok ? ((await response.json()) as ReportContext) : null;
	} catch {
		return null;
	}
}

export async function prepareReport(key: string, input: ReportInput): Promise<PreparedReport | null> {
	try {
		const response = await fetch('/api/report', {
			method: 'POST',
			headers: { 'x-songbird-key': key, 'content-type': 'application/json' },
			body: JSON.stringify(input)
		});
		return response.ok ? ((await response.json()) as PreparedReport) : null;
	} catch {
		return null;
	}
}
