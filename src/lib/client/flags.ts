// Country flags for the charts (Trevor, 2026-12-05: "charts should include the flags for country
// ones"). Pictures, not flag emoji: Windows draws a flag emoji as two letters ("FR"). They come
// from flag-icons (MIT, https://github.com/lipis/flag-icons), only for the countries that have a
// chart (core/songs/charts.ts), each its own file loaded when it is shown.

const wide = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/{ae,ar,at,au,be,bg,bo,br,ca,ch,ci,cl,co,cr,cz,de,dk,dz,ec,ee,eg,es,fi,fr,gb,gt,hn,hr,hu,id,ie,il,it,jm,jo,jp,ke,kr,lb,lt,lv,ma,mx,my,ng,nl,no,pe,ph,pl,pt,py,ro,rs,sa,se,sg,si,sk,sn,sv,th,tn,tr,ua,us,ve,za}.svg', {
	eager: true,
	query: '?no-inline',
	import: 'default'
});
const square = import.meta.glob<string>('/node_modules/flag-icons/flags/1x1/{ae,ar,at,au,be,bg,bo,br,ca,ch,ci,cl,co,cr,cz,de,dk,dz,ec,ee,eg,es,fi,fr,gb,gt,hn,hr,hu,id,ie,il,it,jm,jo,jp,ke,kr,lb,lt,lv,ma,mx,my,ng,nl,no,pe,ph,pl,pt,py,ro,rs,sa,se,sg,si,sk,sn,sv,th,tn,tr,ua,us,ve,za}.svg', {
	eager: true,
	query: '?no-inline',
	import: 'default'
});

function find(files: Record<string, string>, code: string): string | undefined {
	if (!/^[A-Za-z]{2}$/.test(code)) return undefined;
	const name = `/${code.toLowerCase()}.svg`;
	for (const [path, url] of Object.entries(files)) if (path.endsWith(name)) return url;
	return undefined;
}

/** The flag of a country (ISO 3166 code such as "FR"), 4:3; undefined for the world or a code with no flag here. */
export function flagOf(code: string): string | undefined {
	return find(wide, code);
}

/** The same flag, square, for a chart's picture. */
export function squareFlagOf(code: string): string | undefined {
	return find(square, code);
}
