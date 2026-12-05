/**
 * A message with links inside it, cut at its placeholders so a screen can draw each value as a
 * link while the message keeps its own word order in every language (docs/languages.md: values go
 * in with parameters, never by joining pieces). The message is asked once with a unique marker per
 * placeholder, then split at the markers; its own words are never cut. The markers are Unicode
 * private-use characters, which no message contains.
 */
export type TextPart = { text: string; key?: undefined } | { text: string; key: string };

const OPEN = '';
const CLOSE = '';

export function linkParts<K extends string>(message: (values: Record<K, string>) => string, values: Record<K, string>): TextPart[] {
	const keys = Object.keys(values) as K[];
	const marks = Object.fromEntries(keys.map((key, i) => [key, `${OPEN}${i}${CLOSE}`])) as Record<K, string>;
	const out: TextPart[] = [];
	let rest = message(marks);
	while (rest) {
		const open = rest.indexOf(OPEN);
		const close = open < 0 ? -1 : rest.indexOf(CLOSE, open);
		if (close < 0) {
			out.push({ text: rest });
			break;
		}
		if (open > 0) out.push({ text: rest.slice(0, open) });
		const key = keys[Number(rest.slice(open + 1, close))];
		if (key !== undefined) out.push({ text: values[key], key });
		rest = rest.slice(close + 1);
	}
	return out;
}
