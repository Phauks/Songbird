/**
 * Checks the licences of every installed npm package, in the app and in relay/, against the
 * allow-list in scripts/licenses.ts: `bun run licenses`, run in CI after `bun install`.
 * The Rust crates are checked by `cargo deny check licenses` (deny.toml).
 *
 * `bun run licenses --notice` also rewrites the package lists in THIRD_PARTY_NOTICES.md: the npm
 * packages the app ships (its `dependencies` and theirs) and every crate in Cargo.lock.
 */
import { $ } from 'bun';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { licenseOf, noticeList, problems, replaceBetween, type Package } from './licenses.ts';

const root = join(import.meta.dir, '..');

function readPackage(dir: string): Package & { dependencies: string[] } {
	const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	return {
		name: json.name,
		version: json.version,
		license: licenseOf(json),
		dependencies: Object.keys({ ...json.dependencies, ...json.optionalDependencies })
	};
}

/** Every package under `dir`/node_modules, nested ones included. */
function installed(dir: string, into = new Map<string, Package>()): Map<string, Package> {
	const modules = join(dir, 'node_modules');
	if (!existsSync(modules)) return into;
	for (const entry of readdirSync(modules)) {
		if (entry.startsWith('.')) continue;
		const dirs = entry.startsWith('@')
			? readdirSync(join(modules, entry)).map((name) => join(modules, entry, name))
			: [join(modules, entry)];
		for (const pkgDir of dirs) {
			if (!existsSync(join(pkgDir, 'package.json'))) continue;
			const pkg = readPackage(pkgDir);
			into.set(`${pkg.name}@${pkg.version}`, pkg);
			installed(pkgDir, into);
		}
	}
	return into;
}

/** Node's lookup: `name` in the nearest node_modules at or above `from`, up to the root. */
function resolve(name: string, from: string): string | null {
	for (let dir = from; ; dir = dirname(dir)) {
		const candidate = join(dir, 'node_modules', name);
		if (existsSync(join(candidate, 'package.json'))) return candidate;
		if (dir === root || dir === dirname(dir)) return null;
	}
}

/** The app's `dependencies` and everything they need, as installed: what the pages and room server ship. */
function shipped(): Package[] {
	const found = new Map<string, Package>();
	const visit = (name: string, from: string) => {
		const dir = resolve(name, from);
		if (!dir) return; // an optional package for another platform
		const pkg = readPackage(dir);
		const key = `${pkg.name}@${pkg.version}`;
		if (found.has(key)) return;
		found.set(key, pkg);
		for (const dependency of pkg.dependencies) visit(dependency, dir);
	};
	for (const name of readPackage(root).dependencies) visit(name, root);
	return [...found.values()];
}

async function crates(): Promise<Package[]> {
	const metadata = await $`cargo metadata --format-version 1 --locked`.cwd(root).quiet().json();
	return (metadata.packages as { name: string; version: string; license: string | null; source: string | null }[])
		.filter((crate) => crate.source !== null) // leave out our own workspace crates
		.map(({ name, version, license }) => ({ name, version, license }));
}

let failed = false;
for (const dir of [root, join(root, 'relay')]) {
	const packages = [...installed(dir).values()];
	if (!packages.length) {
		console.log(`${dir}: no node_modules, run bun install first`);
		failed = true;
		continue;
	}
	const found = problems(packages);
	console.log(`${dir}: ${packages.length} packages, ${found.length} licence problems`);
	for (const line of found) console.log(`  ${line}`);
	if (found.length) failed = true;
}

if (process.argv.includes('--notice')) {
	const path = join(root, 'THIRD_PARTY_NOTICES.md');
	let text = readFileSync(path, 'utf8');
	text = replaceBetween(text, '<!-- npm:start -->', '<!-- npm:end -->', noticeList(shipped()));
	text = replaceBetween(text, '<!-- cargo:start -->', '<!-- cargo:end -->', noticeList(await crates()));
	writeFileSync(path, text);
	console.log(`Updated ${path}`);
}

if (failed) process.exit(1);
