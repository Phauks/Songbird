/**
 * The relay's own page, from the approved mockups (2026-12-04, "Enter a room code" and "No room
 * with that code" in https://claude.ai/artifact/Aeoz24yiM4fW6T8rxpesex), restyled at Trevor's
 * ask (2026-12-04: the Songbird logo, Atkinson Hyperlegible, no letters hint, six letters at
 * most): a phone with no room types tonight's code. It works without JavaScript: the form goes
 * to /?join=<code>, and the Worker sends the phone on to /join/<CODE>. A host starts a night
 * from the button under it (POST /host), option B of the mockups Trevor picked on 2026-12-04
 * (/mnt/project-files/songbird/screens/start-room/options.png), without the note under it. A few
 * lines of script keep the box to letters, in capitals. The code reads as one word, with no
 * slots, gap or wide letter spacing (Trevor, 2026-12-10; mockup
 * https://claude.ai/artifact/Q6UcmYbHkgBiLWUykKh4JU).
 *
 * Under the button, small and quiet, the build this relay runs: version, build time and git commit,
 * as in Settings > About (Trevor, 2026-12-11: "Build info should appear on the first page, the join
 * page"; src/build-info.ts). The time is written in UTC and the script puts it in the device's
 * own time zone.
 * The page fits the screen with no scrolling, with the build at its foot (Trevor, 2026-12-11; see
 * FULL_HEIGHT below).
 *
 * Its words come from messages/<code>.json like every other screen (docs/languages.md), in the
 * language picked on this device, else the device's own (src/page-words.ts).
 * The logo is drawn from src/lib/brand/mark.ts, the same source as the app's.
 */
import { ChevronDown, CircleUserRound, Globe, PartyPopper, type IconNode } from 'lucide';
import { BRAND, markShapesSvg, MARK_VIEWBOX } from '../../src/lib/brand/mark.ts';
import { RELAY_CODE_LENGTH, RELAY_PAGE_HEADER } from '../../src/lib/core/joining/relay.ts';
import { DEVICE_LANGUAGE, LANGUAGE_STORAGE_KEY, languageCookie, nativeName } from '../../src/lib/core/languages/languages.ts';
import { builtDate, builtTextUtc, commitLink, shortCommit, type BuildInfo } from '../../src/lib/core/updates/build.ts';
import scrollbars from '../../src/lib/ui/kit/scrollbars.css';
import tokens from '../../src/lib/ui/kit/tokens.css';
import { FONT_PATH } from './fonts.ts';
import { APPLE_TOUCH_ICON_PATH, MANIFEST_PATH } from './home-screen.ts';
import { MESSAGES, type PageWords } from './page-words.ts';

/** Why the phone is on this page. */
export type PageNote = 'wrong' | 'closed' | 'busy' | null;

const NOTES = {
	wrong: 'relay_wrong_code',
	closed: 'relay_room_closed',
	busy: 'relay_too_many_tries'
} as const satisfies Record<Exclude<PageNote, null>, string>;

const MARK = `<svg class="mark" viewBox="${MARK_VIEWBOX}" aria-hidden="true">${markShapesSvg()}</svg>`;
/** A Lucide icon (the app's icon pack, @lucide/svelte) drawn as plain SVG, since this page has no Svelte. */
export function icon(node: IconNode, className: string): string {
	const parts = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('');
	return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts}</svg>`;
}
const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}">${markShapesSvg()}</svg>`)}`;

/**
 * Colours, sizes and fonts come from the app's own src/lib/ui/kit/tokens.css, and scrollbars from
 * kit/scrollbars.css, bundled in as text, so a change there changes this page too. The logo's neon look is Logo.svelte's "glow".
 */
const glow = (percent: number) => `color-mix(in srgb,var(--accent) ${percent}%,transparent)`;

/**
 * The whole page fits the screen with no scrolling, the build at its foot (Trevor, 2026-12-11: "I
 * have to scroll to see the build code on mobile ... Should just be at bottom without scroll",
 * and later that day "I'm still scrolling to see build info when loading app on my phone").
 * Three things keep it so:
 *
 * 1. Every size is written in rem, and the root font size follows the height of the screen: at
 *    FULL_HEIGHT and taller the page has its designed sizes, and on a shorter screen everything
 *    gets smaller together, down to MIN_SCALE. `s(28)` is the designed 28px.
 * 2. The script then measures the page as this device really draws it and makes it smaller
 *    until it fits (FIT below). The device's text size, zoom and screen edges all change the
 *    height, and the styles cannot know them.
 * 3. The build stays at the bottom edge of the screen (`position:sticky`) on a screen too short
 *    for even the smallest page, where the rest scrolls under it.
 */
const s = (px: number) => `${px / 16}rem`;
/**
 * The page's height at its designed sizes with the build on two rows, and the same with a note
 * under the code box: measured in Chromium at widths from 340px to 440px (our own measurement,
 * 2026-12-11). A change to the page's sizes or words needs these measured again.
 */
const FULL_HEIGHT = 786;
const FULL_HEIGHT_NOTED = 900;
/**
 * On narrow screens the logo sits under the language list and Sign in (12px and a 44px button)
 * rather than between them: this far down, the same on every narrow screen.
 */
const CORNERS = 60;
/** Borders, the smallest build text and whole-pixel rounding do not get smaller with the rest: room for them. */
const UNSCALED = 8;
/**
 * Smallest the page gets: 12px for the note, and buttons stay at least `--tap` tall. A screen
 * this short is most often a phone set to larger text, which makes every page pixel larger, so
 * 12px there is drawn as large as 16px or more on a phone at its usual setting (our own reasoning).
 */
const MIN_SCALE = 0.68;
/** Space above and under the build. The space under is the same on every screen. */
const BUILD_TOP = 8;
const FOOT = 16;
/**
 * Space around the commit link that takes a tap but no room: with the line's height, at least
 * `--tap` (44px). Less than FOOT, so it never reaches past the end of the page.
 */
const LINK_REACH = 15;
const STYLE = `${tokens}
${scrollbars}
@font-face{font-family:'Atkinson Hyperlegible';font-weight:400;font-display:swap;src:url(${FONT_PATH}atkinson-400.woff2) format('woff2')}
@font-face{font-family:'Atkinson Hyperlegible';font-weight:700;font-display:swap;src:url(${FONT_PATH}atkinson-700.woff2) format('woff2')}
@font-face{font-family:'Pacifico';font-weight:400;font-display:swap;src:url(${FONT_PATH}pacifico-400.woff2) format('woff2')}
*{box-sizing:border-box}
html{--full:${FULL_HEIGHT};background:var(--bg);font-size:clamp(${MIN_SCALE * 16}px,calc((100dvh - ${UNSCALED}px) * 16 / var(--full)),16px)}
html.noted{--full:${FULL_HEIGHT_NOTED}}
@media(max-width:640px){html:has(.account){--full:${FULL_HEIGHT + CORNERS - 40}}html.noted:has(.account){--full:${FULL_HEIGHT_NOTED + CORNERS - 40}}}
body{margin:0;min-height:100dvh;color:var(--text);font:${s(18)}/1.45 var(--font-body);background:radial-gradient(120% 60% at 50% -10%,var(--accent-soft) 0%,transparent 70%),var(--bg);display:flex;justify-content:center}
html.fitting body{min-height:0}
main{width:100%;max-width:${s(440)};padding:max(${s(40)},env(safe-area-inset-top)) ${s(20)} 0;display:flex;flex-direction:column;gap:${s(28)}}
.brand{display:flex;flex-direction:column;align-items:center;gap:${s(10)};text-align:center}
@media(max-width:640px){.account+.brand{margin-top:calc(max(${CORNERS}px,env(safe-area-inset-top) + ${CORNERS - 12}px) - max(${s(40)},env(safe-area-inset-top)))}}
.logo{display:inline-flex;align-items:center;gap:.3em;font-size:${s(44)};line-height:1}
.mark{width:1.9em;height:1.9em;flex:none;filter:drop-shadow(0 0 .12em ${glow(50)})}
.name{font-family:'Pacifico','Brush Script MT',cursive;line-height:1.15;padding-bottom:.1em;color:var(--pink-soft);text-shadow:0 0 .1em var(--accent),0 0 .3em var(--accent),0 0 .6em ${glow(60)}}
.caption{font-weight:700;font-size:${s(13)};letter-spacing:.18em;text-transform:uppercase;color:var(--info);text-shadow:0 0 .5em color-mix(in srgb,var(--blue) 70%,transparent)}
.card{background:linear-gradient(180deg,var(--surface-2),var(--surface));border:1px solid var(--border);border-radius:var(--radius-card);padding:${s(24)} ${s(20)};display:flex;flex-direction:column;gap:${s(14)};box-shadow:0 18px 50px var(--scrim)}
h1{margin:0;font-size:${s(26)};font-weight:700}
p{margin:0;color:var(--muted)}
label{font-weight:700;margin-top:${s(4)}}
input{width:100%;min-height:max(var(--tap),${s(68)});border-radius:${s(16)};border:2px solid var(--border-strong);background:var(--bg);color:var(--text);font:700 ${s(34)}/1 var(--font-body);letter-spacing:.02em;text-align:center;text-transform:uppercase;padding:0 ${s(20)};caret-color:var(--accent)}
input::placeholder{color:var(--border-strong);font-weight:400;font-size:${s(24)};text-transform:none}
input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 4px ${glow(25)}}
input[aria-invalid=true]{border-color:var(--bad-border)}
.problem{padding:${s(10)} ${s(14)};border-radius:${s(12)};background:var(--bad-bg);border:1px solid var(--bad-border);color:var(--bad-text);font-weight:700}
button{cursor:pointer;min-height:max(var(--tap),${s(56)});border:0;border-radius:var(--radius-pill);background:var(--accent);color:var(--accent-ink);font:700 ${s(20)} var(--font-body);margin-top:${s(4)};box-shadow:0 8px 24px ${glow(35)}}
button:active{transform:translateY(1px)}
.or{display:flex;align-items:center;gap:${s(14)};margin:0;color:var(--muted);font-size:${s(15)};font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.or::before,.or::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,transparent,var(--border-strong),transparent)}
.host{display:flex;flex-direction:column}
.host button{display:flex;align-items:center;justify-content:center;gap:${s(10)};margin:0;padding:${s(8)} ${s(20)};background:var(--btn-fill);border:0;color:var(--text);font-size:${s(19)};box-shadow:none}
.host button:focus-visible{outline:none;box-shadow:0 0 0 4px ${glow(25)}}
@media(hover:hover){.host button:hover{background:var(--btn-fill-hover)}}
.host button svg{width:${s(24)};height:${s(24)};flex:none;color:var(--pink)}
.build{position:sticky;bottom:0;margin:auto -${s(20)} 0;padding:${BUILD_TOP}px ${s(20)} max(${FOOT}px,env(safe-area-inset-bottom));background:var(--bg);display:flex;flex-wrap:wrap;justify-content:center;align-items:baseline;gap:0 ${s(16)};color:var(--faint);font-size:max(11.5px,var(--text-small))}
.build div{display:flex;align-items:baseline;gap:${s(6)}}
.build dt,.build dd{margin:0}
.build dd{color:var(--muted)}
.build a{display:inline-block;padding:${LINK_REACH}px 8px;margin:-${LINK_REACH}px -8px;color:inherit}
.build code{font-family:var(--font-mono)}
.plain{font:400 ${s(20)}/1 var(--font-body);text-transform:none;text-align:left;letter-spacing:0}
.digits{letter-spacing:.2em}
.ghost{display:flex;align-items:center;justify-content:center;gap:${s(10)};background:var(--btn-fill);color:var(--text);font-size:${s(18)};box-shadow:none;text-decoration:none;border-radius:var(--radius-pill);min-height:max(var(--tap),${s(52)});font-weight:700}
@media(hover:hover){.ghost:hover{background:var(--btn-fill-hover)}}
.ghost svg{width:${s(22)};height:${s(22)};color:var(--pink)}
.row{display:flex;gap:${s(10)}}
.row>*{flex:1;margin:0}
.small{font-size:${s(15)}}
.row button{width:100%}
.who-line svg{width:1.1em;height:1.1em;vertical-align:-.15em;color:var(--pink)}
.who-line{color:var(--text);font-weight:700;overflow-wrap:anywhere}
.account{position:absolute;top:max(12px,env(safe-area-inset-top));right:max(12px,env(safe-area-inset-right));min-height:var(--tap);display:flex;align-items:center;gap:8px;padding:0 16px 0 10px;border-radius:var(--radius-pill);background:var(--btn-fill);color:var(--text);font-weight:700;font-size:16px;text-decoration:none;max-width:calc(100% - 96px)}
.account span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.account>:first-child{flex:none}
@media(hover:hover){.account:hover{background:var(--btn-fill-hover)}}
.account .who{width:22px;height:22px;color:var(--pink)}
.account .initial{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--accent);color:var(--accent-ink);font-size:15px}
.language{position:absolute;top:max(12px,env(safe-area-inset-top));inset-inline-start:max(12px,env(safe-area-inset-left));min-width:var(--tap);min-height:var(--tap);padding:0 12px;display:flex;align-items:center;gap:8px;border-radius:var(--radius-pill);background:var(--btn-fill);color:var(--text);font-weight:700;font-size:16px;overflow:hidden}
@media(hover:hover){.language:hover{background:var(--btn-fill-hover)}}
.language:focus-within{outline:2px solid var(--accent);outline-offset:2px}
.language svg{flex:none;width:16px;height:16px}
.language .globe{width:22px;height:22px;color:var(--pink)}
.language select{position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:16px;cursor:pointer}
@media(max-width:640px){.language{gap:2px}.language .current{display:none}}
@media(scripting:none){.language{display:none}}
`;

/**
 * Makes the page smaller until it fits the screen, as this device draws it. It starts from the
 * size the styles chose, and each round takes the size down by as much as the page is too tall;
 * the parts that do not get smaller (UNSCALED, the least heights for a tap) need another round.
 * It runs when the page opens, when its fonts arrive and when the screen changes size.
 *
 * A page still too tall at its smallest gives up the logo's room under the corner buttons (CORNERS).
 *
 * It measures the page's own content with the body's least height (100dvh) taken off: in a phone
 * browser 100dvh is taller than the page's box while the address bar is hidden, as it can be on a
 * reload. Chrome on Android sizes that box as if the address bar shows
 * (https://codereview.chromium.org/1573283002), while dvh follows the bar. Measured with it, the
 * page was always one bar too tall, however small it got, so every round shrank it and it ended at
 * MIN_SCALE (Trevor, 2026-12-13: the Join a room page looked smaller after a reload).
 */
const FIT = `
const root=document.documentElement;
const brand=document.querySelector('.brand');
const fit=()=>{
root.style.fontSize='';
brand.style.marginTop='';
root.classList.add('fitting');
for(let round=0;round<12&&root.scrollHeight>root.clientHeight;round++){
const size=parseFloat(getComputedStyle(root).fontSize);
const next=Math.max(${MIN_SCALE * 16},Math.floor(size*root.clientHeight/root.scrollHeight*20)/20);
if(next>=size)break;
root.style.fontSize=next+'px';
}
const over=root.scrollHeight-root.clientHeight;
if(over>0)brand.style.marginTop=Math.max(0,parseFloat(getComputedStyle(brand).marginTop)-over)+'px';
root.classList.remove('fitting');
};
fit();
document.fonts.ready.then(fit);
addEventListener('resize',fit);
`;

/**
 * Keeps the box to letters, in capitals, at most six, also when a code like "gar den" is pasted.
 * Joining opens the room in place of this page, so Back in the room never comes back here (Trevor,
 * 2026-12-11; src/lib/core/navigation/back.ts). The form works without it.
 *
 * The build's time is written as the device's region writes it, by the rule of `regionalTag`
 * (src/lib/core/languages/languages.ts).
 */
const SCRIPT = `
const box=document.getElementById('code');
const clean=(text)=>text.replace(/[^a-z]/gi,'').toUpperCase().slice(0,${RELAY_CODE_LENGTH});
box.addEventListener('input',()=>{const v=clean(box.value);if(v!==box.value)box.value=v;});
box.addEventListener('paste',(event)=>{event.preventDefault();box.value=clean(event.clipboardData.getData('text'));});
box.form.addEventListener('submit',(event)=>{event.preventDefault();location.replace('/?join='+encodeURIComponent(clean(box.value)));});
const built=document.querySelector('.build time');
const tags=(navigator.languages||[]).map((tag)=>{try{return new Intl.Locale(tag);}catch{return {};}}).filter((tag)=>tag.region);
const lang=document.documentElement.lang;
const region=(tags.find((tag)=>tag.language===lang)||tags[0]||{}).region;
if(built)built.textContent=new Intl.DateTimeFormat(region?lang+'-'+region:lang,{dateStyle:'medium',timeStyle:'short'}).format(new Date(built.dateTime));
${FIT}
`;

/**
 * Picking a language: saved where the app keeps it (src/lib/client/language.svelte.ts) and in the
 * cookie this page is made from, then the page opens again in that language, in place of itself so
 * Back does not return to the old one. Opening the address again, not reloading, also keeps a page
 * that answered a form (POST /host) from being sent twice. A pick whose cookie has run out (Safari
 * keeps it 7 days) is written again the same way; only once, and not where cookies are blocked.
 */
const LANGUAGE_SCRIPT = `
const cookies=${JSON.stringify(Object.fromEntries(['', ...Object.keys(MESSAGES)].map((code) => [code, languageCookie(code || null)])))};
const language=document.querySelector('.language select');
const picked=language.value;
const speak=(code)=>{document.cookie=cookies[code];location.replace(location.href);};
language.addEventListener('change',()=>{
try{localStorage.setItem('${LANGUAGE_STORAGE_KEY}',language.value||'${DEVICE_LANGUAGE}');}catch{}
speak(language.value);
});
try{
const saved=localStorage.getItem('${LANGUAGE_STORAGE_KEY}');
if(saved&&saved!==picked&&saved!=='${DEVICE_LANGUAGE}'&&Object.hasOwn(cookies,saved)){
document.cookie=cookies[saved];
if(document.cookie.includes(cookies[saved].split(';')[0]))location.replace(location.href);
}
}catch{}
`;

/** The build as a short list of labels and values, with the words of Settings > About. */
function buildLines({ lang, messages }: PageWords, build: BuildInfo): string {
	const rows = [`<div><dt>${escape(messages.about_version)}</dt><dd>${escape(build.version)}</dd></div>`];
	const built = builtDate(build);
	if (built) rows.push(`<div><dt>${escape(messages.about_built)}</dt><dd><time datetime="${escape(built.toISOString())}">${escape(builtTextUtc(built, lang))}</time></dd></div>`);
	const commit = shortCommit(build.commit);
	const link = commitLink(build.commit);
	if (commit && link) rows.push(`<div><dt>${escape(messages.about_commit)}</dt><dd><a href="${escape(link)}" target="_blank" rel="noreferrer"><code>${escape(commit)}</code></a></dd></div>`);
	return `<dl class="build">${rows.join('')}</dl>`;
}

/**
 * The relay's own page around `main`: the head, fonts, tokens and style every relay page shares
 * (this room-code page and the sign-in pages, src/sign-in-page.ts).
 */
export function relayDocument(lang: string, title: string, main: string, options: { noted?: boolean; script?: string } = {}): string {
	return `<!doctype html>
<html lang="${lang}"${options.noted ? ' class="noted"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${BRAND.colors.ink}">
<title>${escape(title)}</title>
<link rel="icon" href="${FAVICON}">
<link rel="manifest" href="${MANIFEST_PATH}">
<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_PATH}">
<meta name="apple-mobile-web-app-title" content="${escape(BRAND.name)}">
<link rel="preload" href="${FONT_PATH}atkinson-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${FONT_PATH}pacifico-400.woff2" as="font" type="font/woff2" crossorigin>
<style>${STYLE}</style>
</head>
<body>
<main>
${main}
</main>
${options.script ? `<script>${options.script}</script>` : ''}
</body>
</html>`;
}

/** The logo and caption at the top of every relay page. */
export function brandBlock({ messages }: PageWords): string {
	return `<div class="brand" role="img" aria-label="${escape(`${BRAND.name}: ${BRAND.caption}`)}">
<span class="logo" aria-hidden="true">${MARK}<span class="name">${escape(BRAND.name)}</span></span>
<span class="caption" aria-hidden="true">${escape(messages.relay_tagline)}</span>
</div>`;
}

/**
 * The account button in the page's top corner (Trevor approved the mockup 2026-12-11,
 * https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): Sign in, or the signed-in person's name.
 * Both open the sign-in page, which shows Sign out once signed in. It sits over the corner, so the
 * page's measured height (FULL_HEIGHT) does not change.
 */
function accountCorner({ messages }: PageWords, name: string | null): string {
	const label = name ?? messages.account_sign_in;
	return `<a class="account" href="/signin">${name ? `<span class="initial" aria-hidden="true">${escape([...name][0]?.toUpperCase() ?? '')}</span>` : icon(CircleUserRound, 'who')}<span>${escape(label)}</span></a>`;
}

/**
 * The language list in the page's other top corner (Trevor, 2026-12-22: "Allow changing language
 * from the start screen"), the same list as a guest's (src/lib/ui/LanguagePicker.svelte): "Device
 * default" first, then each language once in its own name. The real select covers the globe, so a
 * tap opens the device's own list. Wide screens also name the page's language. It needs script, so
 * it is hidden without.
 */
function languageCorner({ lang, picked, messages }: PageWords): string {
	const options = Object.keys(MESSAGES).map((code) => `<option value="${code}" lang="${code}"${code === picked ? ' selected' : ''}>${escape(nativeName(code))}</option>`);
	return `<div class="language">${icon(Globe, 'globe')}<span class="current" aria-hidden="true">${escape(nativeName(lang))}</span>${icon(ChevronDown, 'open')}
<select aria-label="${escape(messages.phone_language_button)}" autocomplete="off"><option value="">${escape(messages.language_device_default)}</option>${options.join('')}</select></div>`;
}

/** `account` is the signed-in person's name, or null when this device is not signed in. */
export function codePage(words: PageWords, note: PageNote, status: number, build: BuildInfo, headers: Record<string, string> = {}, account: string | null = null): Response {
	const { lang, messages } = words;
	const problem = note ? messages[NOTES[note]] : null;
	const html = relayDocument(
		lang,
		messages.relay_page_title,
		`${languageCorner(words)}
${accountCorner(words, account)}
${brandBlock(words)}
<form class="card" method="get" action="/">
<h1>${escape(messages.relay_join_title)}</h1>
<p>${escape(messages.relay_join_note)}</p>
<label for="code">${escape(messages.relay_code_label)}</label>
<input id="code" name="join" required minlength="${RELAY_CODE_LENGTH}" maxlength="${RELAY_CODE_LENGTH}" pattern="[A-Za-z]{${RELAY_CODE_LENGTH}}" placeholder="${escape(messages.relay_code_label)}" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
${problem ? `<p id="why" class="problem" role="alert">${escape(problem)}</p>` : ''}
<button type="submit">${escape(note === 'wrong' ? messages.relay_try_again : messages.relay_join)}</button>
</form>
<p class="or">${escape(messages.relay_or)}</p>
<form class="host" method="post" action="/host">
<button type="submit">${icon(PartyPopper, 'party')}${escape(messages.relay_start_room)}</button>
</form>
${buildLines(words, build)}`,
		{ noted: !!note, script: SCRIPT + LANGUAGE_SCRIPT }
	);
	// Marked as the relay's own page, so a home screen icon shows it rather than the saved room page (src/service-worker/index.ts).
	return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', [RELAY_PAGE_HEADER]: note ?? 'code', ...headers } });
}

export function escape(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
