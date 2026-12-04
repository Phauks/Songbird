/**
 * QuickJS has no Intl (room/src/js.rs). languages/text.ts builds an Intl.Segmenter when it loads,
 * so the bundle brings a stand-in that splits by code point. That is close to graphemes for most
 * names, but an emoji with skin tone or a letter with a combining accent counts as two here:
 * one of the gaps an embedded engine leaves (see the spike report).
 */
const g = globalThis as unknown as { Intl?: unknown };
if (!g.Intl) {
	class Segmenter {
		segment(text: string) {
			let index = 0;
			return Array.from(text, (segment) => {
				const item = { segment, index, input: text };
				index += segment.length;
				return item;
			});
		}
	}
	g.Intl = { Segmenter };
}

/**
 * QuickJS has no URL or URLSearchParams either; `admit` (room/hub.ts) reads the socket's query
 * with them. This stand-in only understands what `admit` needs: the path and the query.
 */
const u = globalThis as unknown as { URL?: unknown; URLSearchParams?: unknown };
if (!u.URLSearchParams) {
	class SearchParams {
		private readonly pairs: [string, string][];
		constructor(query = '') {
			const decode = (text: string) => decodeURIComponent(text.replace(/\+/g, ' '));
			this.pairs = query
				.replace(/^\?/, '')
				.split('&')
				.filter(Boolean)
				.map((pair) => {
					const at = pair.indexOf('=');
					return at < 0 ? [decode(pair), ''] : [decode(pair.slice(0, at)), decode(pair.slice(at + 1))];
				});
		}
		get(name: string): string | null {
			return this.pairs.find(([key]) => key === name)?.[1] ?? null;
		}
	}
	class Url {
		readonly pathname: string;
		readonly search: string;
		readonly searchParams: SearchParams;
		constructor(href: string) {
			const at = href.indexOf('?');
			this.pathname = at < 0 ? href : href.slice(0, at);
			this.search = at < 0 ? '' : href.slice(at);
			this.searchParams = new SearchParams(this.search);
		}
	}
	u.URLSearchParams = SearchParams;
	u.URL = Url;
}
