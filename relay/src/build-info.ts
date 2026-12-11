/**
 * The build this relay runs, for the room-code page (src/page.ts). The pages and the Worker ship
 * together, and the build saves its stamp (version, time, git commit) as a file among the pages
 * (vite.config.ts, `BUILD_INFO_PATH`). The Worker reads that file once and keeps it: a new build
 * is a new Worker, so the stamp never changes while this one runs.
 */
import { BUILD_INFO_PATH, readBuildInfo, type BuildInfo } from '../../src/lib/core/updates/build.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';

let known: BuildInfo | null = null;

/** The stamp of this build, or the version alone when the pages carry no stamp. */
export async function runningBuild(assets: Fetcher): Promise<BuildInfo> {
	if (known) return known;
	try {
		const response = await assets.fetch(new Request(`https://assets.invalid${BUILD_INFO_PATH}`));
		known = readBuildInfo(await response.json());
	} catch {
		// Not a stamp, such as the app's page answering for a missing file: the version alone.
	}
	return known ?? { version: APP_VERSION, builtAt: '', commit: '' };
}
