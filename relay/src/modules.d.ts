// Files Wrangler bundles by the `rules` in wrangler.jsonc.
declare module '*.woff2' {
	const data: ArrayBuffer;
	export default data;
}
declare module '*.css' {
	const text: string;
	export default text;
}
declare module '*.png' {
	const data: ArrayBuffer;
	export default data;
}
