/**
 * Licence rules for the JavaScript packages (docs/licenses.md). The Rust side is checked by
 * cargo-deny against deny.toml; this file keeps the same allow-list for npm packages, so one
 * policy covers both. Pure functions only; scripts/check-licenses.ts reads the disk.
 */

/** Licences any package may carry (SPDX ids, https://spdx.org/licenses/). Kept in step with deny.toml. */
export const ALLOWED = new Set([
	'0BSD',
	'Apache-2.0',
	'Apache-2.0 WITH LLVM-exception',
	'BlueOak-1.0.0',
	'BSD-2-Clause',
	'BSD-3-Clause',
	'BSL-1.0',
	'CC0-1.0',
	'CC-BY-4.0',
	'ISC',
	'MIT',
	'MIT-0',
	'MPL-2.0',
	// SIL Open Font License: the @fontsource fonts the pages ship.
	'OFL-1.1',
	// argparse, a port of Python's module under the Python licence (permissive).
	'Python-2.0',
	'Unicode-3.0',
	'Unlicense',
	'Zlib'
]);

/**
 * Packages allowed a licence outside the list, by name prefix, each with the reason. Each one is a
 * decision: remove it once the package is gone.
 */
export const EXCEPTIONS: { prefix: string; license: string; reason: string }[] = [
	{
		prefix: '@img/sharp-libvips-',
		license: 'LGPL-3.0-or-later',
		reason: 'libvips, pulled in by wrangler for local image tools in relay/ development; never deployed or shipped'
	}
];

export interface Package {
	name: string;
	version: string;
	/** The SPDX expression from package.json, or null when it has none. */
	license: string | null;
}

/** package.json's licence as an SPDX expression: the string form, or the old object and array forms. */
export function licenseOf(json: { license?: unknown; licenses?: unknown }): string | null {
	const one = (value: unknown): string | null =>
		typeof value === 'string' ? value : value && typeof value === 'object' && 'type' in value ? String(value.type) : null;
	const main = one(json.license);
	if (main) return main;
	if (Array.isArray(json.licenses)) {
		const all = json.licenses.map(one).filter((value): value is string => !!value);
		if (all.length) return all.length === 1 ? all[0] : `(${all.join(' OR ')})`;
	}
	return null;
}

type Node = { id: string } | { and: Node[] } | { or: Node[] };

/** Parses an SPDX expression: ids, `WITH` exceptions, AND, OR and brackets (AND binds tighter). */
export function parseSpdx(expression: string): Node {
	const tokens = expression.replace(/[()]/g, ' $& ').trim().split(/\s+/);
	let at = 0;
	const peek = () => tokens[at]?.toUpperCase();
	const term = (): Node => {
		const token = tokens[at++];
		if (token === undefined) throw new Error(`SPDX expression ends early: ${expression}`);
		if (token === '(') {
			const inner = or();
			if (tokens[at++] !== ')') throw new Error(`SPDX expression lacks ")": ${expression}`);
			return inner;
		}
		if (peek() === 'WITH') {
			at++;
			return { id: `${token} WITH ${tokens[at++]}` };
		}
		return { id: token.replace(/\+$/, '') };
	};
	const and = (): Node => {
		const parts = [term()];
		while (peek() === 'AND') {
			at++;
			parts.push(term());
		}
		return parts.length === 1 ? parts[0] : { and: parts };
	};
	const or = (): Node => {
		const parts = [and()];
		while (peek() === 'OR') {
			at++;
			parts.push(and());
		}
		return parts.length === 1 ? parts[0] : { or: parts };
	};
	const node = or();
	if (at !== tokens.length) throw new Error(`SPDX expression has extra words: ${expression}`);
	return node;
}

/** Whether an SPDX expression can be met using only licences in `allowed`. */
export function satisfies(expression: string, allowed: ReadonlySet<string>): boolean {
	const ok = (node: Node): boolean =>
		'id' in node ? allowed.has(node.id) : 'and' in node ? node.and.every(ok) : node.or.some(ok);
	try {
		return ok(parseSpdx(expression));
	} catch {
		return false;
	}
}

/** The packages that break the policy, each with why. */
export function problems(packages: Package[]): string[] {
	const found: string[] = [];
	for (const pkg of packages) {
		const label = `${pkg.name}@${pkg.version}`;
		if (!pkg.license) {
			found.push(`${label}: no licence in package.json`);
			continue;
		}
		if (satisfies(pkg.license, ALLOWED)) continue;
		const exception = EXCEPTIONS.find((rule) => pkg.name.startsWith(rule.prefix) && rule.license === pkg.license);
		if (!exception) found.push(`${label}: ${pkg.license} is not on the allow-list (scripts/licenses.ts)`);
	}
	return found;
}

/** Markdown list of packages grouped by licence, most common first, versions left out so it changes rarely. */
export function noticeList(packages: Package[]): string {
	const groups = new Map<string, Set<string>>();
	for (const pkg of packages) {
		const license = pkg.license ?? 'No licence given';
		if (!groups.has(license)) groups.set(license, new Set());
		groups.get(license)!.add(pkg.name);
	}
	return [...groups]
		.sort(([a, x], [b, y]) => y.size - x.size || a.localeCompare(b))
		.map(([license, names]) => `- **${license}** (${names.size}): ${[...names].sort().join(', ')}`)
		.join('\n');
}

/** Puts `body` between the start and end markers in `text`, keeping the rest of the file as it is. */
export function replaceBetween(text: string, start: string, end: string, body: string): string {
	const from = text.indexOf(start);
	const to = text.indexOf(end);
	if (from < 0 || to < from) throw new Error(`Markers ${start} and ${end} not found`);
	return `${text.slice(0, from + start.length)}\n${body}\n${text.slice(to)}`;
}
