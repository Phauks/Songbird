import { describe, expect, it } from 'vitest';
import {
	buildReport,
	compactLogLine,
	isCrash,
	ISSUE_URL_LIMIT,
	issueLink,
	parseReportInput,
	REPORT_LOG_LINES,
	REPORT_REPO,
	reportText,
	scrub,
	type ReportContext,
	type ReportInput
} from './report.ts';

const context: ReportContext = {
	app: { version: '0.1.0', protocol: 1, mode: 'web' },
	system: { browser: 'Chrome 131', os: 'Windows' },
	problems: [{ code: 'server-restarted', at: Date.UTC(2026, 11, 4, 19, 41, 2) }],
	log: ['19:41:02 error room: The room server hit an unexpected error and will restart.']
};

const problem: ReportInput = {
	kind: 'problem',
	title: 'Song stopped halfway through',
	details: 'The TV showed Back in a moment.',
	include: { system: true, problems: true, log: true }
};

function params(url: string) {
	return new URL(url).searchParams;
}

describe('scrubbing a report', () => {
	it('hides known secrets, long ones anywhere and short ones as whole words', () => {
		const vast = 'a'.repeat(10) + 'Zk93kd';
		expect(scrub(`key ${vast} used`, { secrets: [vast] })).toBe('key [hidden] used');
		expect(scrub('room KMBT is open, KMBTX is not', { secrets: ['KMBT'] })).toBe('room [hidden] is open, KMBTX is not');
	});

	it('hides keys and tokens it was not told about', () => {
		expect(scrub('api_key=sk-live-123')).toBe('api_key=[hidden]');
		expect(scrub('{"apiKey": "abc123def"}')).toBe('{"apiKey": "[hidden]"}');
		expect(scrub('Authorization: Bearer abc.def')).not.toContain('abc.def');
		expect(scrub('password: hunter22')).toBe('password: [hidden]');
		expect(scrub('TUNNEL_TOKEN=eyJhIjoiMTIzIn0abc')).not.toContain('eyJ');
		expect(scrub('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe('token [hidden]');
		expect(scrub('push with ghp_' + 'A'.repeat(36))).toBe('push with [hidden]');
	});

	it('hides API keys written as long runs of hex digits, such as a Vast.ai key', () => {
		const key = '0123456789abcdef'.repeat(4);
		expect(scrub(`vast key ${key} failed`)).toBe('vast key [hidden] failed');
		expect(scrub('exit code 1234')).toBe('exit code 1234');
	});

	it('keeps the host key rules of the log', () => {
		expect(scrub('GET /api/socket?key=zzz&role=admin')).toBe('GET /api/socket?key=[hidden]&role=admin');
	});

	it('hides the user name in home folders on every system', () => {
		expect(scrub('Loaded C:\\Users\\trevor\\AppData\\songbird')).toBe('Loaded C:\\Users\\[you]\\AppData\\songbird');
		expect(scrub('"C:\\\\Users\\\\trevor\\\\AppData"')).toBe('"C:\\\\Users\\\\[you]\\\\AppData"');
		expect(scrub('/Users/trevor/Library/Songbird')).toBe('/Users/[you]/Library/Songbird');
		expect(scrub('/home/trevor/.local/share')).toBe('/home/[you]/.local/share');
	});

	it('hides email addresses and singers names, but not words that only contain a name', () => {
		expect(scrub('mail me at sam@example.com')).toBe('mail me at [email]');
		expect(scrub('Sam and Alex sang, then sam again; same song', { names: ['Sam', 'Alex'] })).toBe(
			'[singer] and [singer] sang, then [singer] again; same song'
		);
		expect(scrub('Zoë sang', { names: ['Zoë', ' '] })).toBe('[singer] sang');
	});
});

describe('log lines in a report', () => {
	it('are short: time, level, area, message and code, without tool output', () => {
		const line = JSON.stringify({ t: '2026-12-04T19:41:02.123Z', level: 'error', area: 'prep', msg: 'Download failed', code: 'download-failed', detail: 'x'.repeat(500) });
		expect(compactLogLine(line)).toBe('19:41:02 error prep: Download failed [download-failed]');
	});

	it('do not repeat a code the message already starts with, and keep lines that are not JSON', () => {
		expect(compactLogLine(JSON.stringify({ t: '2026-12-04T19:41:02Z', level: 'warn', area: 'prep', msg: 'lyrics-missing: Valerie', code: 'lyrics-missing' }))).toBe(
			'19:41:02 warn prep: lyrics-missing: Valerie'
		);
		expect(compactLogLine('plain text')).toBe('plain text');
	});
});

describe('building a report', () => {
	it('fills the bug form fields by their ids', () => {
		const report = buildReport(problem, context);
		expect(report.template).toBe('bug_report.yml');
		expect(report.fields.map(([id]) => id)).toEqual(['what-happened', 'version', 'problems', 'log']);
		expect(report.fields[1][1]).toBe('0.1.0 (protocol 1) · web · Chrome 131 · Windows');
		expect(report.fields[2][1]).toBe('- server-restarted (19:41:02)');
	});

	it('leaves out what the host unticked', () => {
		const report = buildReport({ ...problem, include: { system: false, problems: false, log: false } }, context);
		expect(report.fields.map(([id]) => id)).toEqual(['what-happened']);
	});

	it('names the problem a crash report started from, and uses the crash form', () => {
		const report = buildReport({ ...problem, kind: 'crash', problemCode: 'server-restarted', include: { system: true, problems: false, log: false } }, context);
		expect(report.template).toBe('crash_report.yml');
		expect(report.fields.find(([id]) => id === 'problems')?.[1]).toBe('Reported from: server-restarted');
	});

	it('sends only the version and system with an idea', () => {
		const report = buildReport({ ...problem, kind: 'idea', title: 'Let phones vote', details: 'Long queues' }, context);
		expect(report.template).toBe('feature_request.yml');
		expect(report.fields.map(([id]) => id)).toEqual(['why', 'version']);
	});

	it('scrubs the host words and the log with the same list', () => {
		const secret = 'very-secret-value-99';
		const report = buildReport(
			{ ...problem, title: 'Sam crashed it', details: `pasted ${secret}` },
			{ ...context, log: [`19:41 info gpu: key ${secret}`] },
			{ secrets: [secret], names: ['Sam'] }
		);
		expect(JSON.stringify(report)).not.toContain(secret);
		expect(report.title).toBe('[singer] crashed it');
	});

	it('offers at most the last REPORT_LOG_LINES log lines', () => {
		const log = Array.from({ length: 100 }, (_, index) => `line ${index}`);
		const report = buildReport(problem, { ...context, log });
		const lines = report.fields.find(([id]) => id === 'log')![1].split('\n');
		expect(lines).toHaveLength(REPORT_LOG_LINES);
		expect(lines.at(-1)).toBe('line 99');
	});
});

describe('the GitHub link', () => {
	it('opens the issue form with the title and fields, and no labels parameter', () => {
		const link = issueLink(buildReport(problem, context));
		expect(link.url.startsWith(`https://github.com/${REPORT_REPO}/issues/new?`)).toBe(true);
		const query = params(link.url);
		expect(query.get('template')).toBe('bug_report.yml');
		expect(query.get('title')).toBe('Song stopped halfway through');
		expect(query.get('what-happened')).toBe('The TV showed Back in a moment.');
		expect(query.has('labels')).toBe(false);
		expect(link).toMatchObject({ logLines: 1, logTotal: 1, detailsCut: false });
	});

	it('keeps the newest log lines that fit when the log is too long', () => {
		const log = Array.from({ length: 40 }, (_, index) => `19:41:${String(index).padStart(2, '0')} info room: ${'something happened '.repeat(12)}${index}`);
		const link = issueLink(buildReport(problem, { ...context, log }));
		expect(link.url.length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
		expect(link.logTotal).toBe(40);
		expect(link.logLines).toBeGreaterThan(0);
		expect(link.logLines).toBeLessThan(40);
		expect(params(link.url).get('log')!.split('\n').at(-1)).toContain(' 39');
	});

	it('shortens very long details to fit, and says so', () => {
		const link = issueLink(buildReport({ ...problem, details: 'é'.repeat(9000) }, context));
		expect(link.url.length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
		expect(link.detailsCut).toBe(true);
		expect(params(link.url).get('what-happened')!.endsWith('…')).toBe(true);
	});
});

describe('the text version', () => {
	it('has every field under the form headings, with the log as a code block', () => {
		const text = reportText(buildReport(problem, context));
		expect(text.startsWith('# Song stopped halfway through')).toBe(true);
		expect(text).toContain('### What happened\nThe TV showed Back in a moment.');
		expect(text).toContain('### Recent log lines\n```\n19:41:02 error room');
	});
});

describe('crash codes', () => {
	it('are the problems that come from something stopping', () => {
		expect(isCrash('server-restarted')).toBe(true);
		expect(isCrash('tool-crashed')).toBe(true);
		expect(isCrash('download-failed')).toBe(false);
	});
});

describe('parseReportInput', () => {
	it('keeps what the panel sent', () => {
		expect(parseReportInput({ kind: 'crash', title: 'T', details: 'D', include: { log: false }, problemCode: 'prep-slow' })).toEqual({
			kind: 'crash',
			title: 'T',
			details: 'D',
			include: { system: true, problems: true, log: false },
			problemCode: 'prep-slow'
		});
	});

	it('falls back to safe defaults for anything missing or wrong', () => {
		expect(parseReportInput({ kind: 'spam', title: 5, problemCode: 'not-a-code' })).toEqual({
			kind: 'problem',
			title: '',
			details: '',
			include: { system: true, problems: true, log: true },
			problemCode: undefined
		});
		expect(parseReportInput(null).kind).toBe('problem');
		expect(parseReportInput({ title: 'x'.repeat(500) }).title).toHaveLength(200);
	});
});
