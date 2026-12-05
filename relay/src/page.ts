/**
 * The relay's own page, from the approved mockups (2026-12-04, "Enter a room code" and "No room
 * with that code" in https://claude.ai/artifact/Aeoz24yiM4fW6T8rxpesex), restyled at Trevor's
 * ask (2026-12-04: the Songbird logo, Atkinson Hyperlegible, no letters hint, six letters at
 * most): a phone with no room types tonight's code. It works without JavaScript: the form goes
 * to /?join=<code>, and the Worker sends the phone on to /join/<CODE>. A host starts a night
 * from the button under it (POST /host), option B of the mockups Trevor picked on 2026-12-04
 * (/mnt/project-files/songbird/screens/start-room/options.png), without the note under it. A few
 * lines of script keep the box to letters, in capitals, and show the code as six slots in two
 * halves of three, with the gap every screen shows (`showRelayCode`): letter n
 * takes the place of dot n.
 *
 * Its words come from messages/en.json like every other screen (docs/languages.md). English only
 * for now; other languages can be picked from Accept-Language once messages/<code>.json exist.
 * The logo is drawn from src/lib/brand/mark.ts, the same source as the app's.
 */
import { PartyPopper, type IconNode } from 'lucide';
import messages from '../../messages/en.json';
import { BRAND, markShapesSvg, MARK_VIEWBOX } from '../../src/lib/brand/mark.ts';
import { RELAY_CODE_LENGTH, RELAY_PAGE_HEADER, showRelayCode } from '../../src/lib/core/joining/relay.ts';
import scrollbars from '../../src/lib/ui/kit/scrollbars.css';
import tokens from '../../src/lib/ui/kit/tokens.css';
import { FONT_PATH } from './fonts.ts';
import { APPLE_TOUCH_ICON_PATH, MANIFEST_PATH } from './home-screen.ts';

/** Why the phone is on this page. */
export type PageNote = 'wrong' | 'closed' | 'busy' | null;

const NOTES: Record<Exclude<PageNote, null>, string> = {
	wrong: messages.relay_wrong_code,
	closed: messages.relay_room_closed,
	busy: messages.relay_too_many_tries
};

const MARK = `<svg class="mark" viewBox="${MARK_VIEWBOX}" aria-hidden="true">${markShapesSvg()}</svg>`;
/** A Lucide icon (the app's icon pack, @lucide/svelte) drawn as plain SVG, since this page has no Svelte. */
function icon(node: IconNode, className: string): string {
	const parts = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('');
	return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts}</svg>`;
}
const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}">${markShapesSvg()}</svg>`)}`;

/**
 * Colours, sizes and fonts come from the app's own src/lib/ui/kit/tokens.css, and scrollbars from
 * kit/scrollbars.css, bundled in as text, so a change there changes this page too. The logo's neon look is Logo.svelte's "glow".
 */
/** The slots show the code's gap after this many letters, like every other screen (`showRelayCode`). */
const HALF = RELAY_CODE_LENGTH / 2;
const glow = (percent: number) => `color-mix(in srgb,var(--accent) ${percent}%,transparent)`;
const STYLE = `${tokens}
${scrollbars}
@font-face{font-family:'Atkinson Hyperlegible';font-weight:400;font-display:swap;src:url(${FONT_PATH}atkinson-400.woff2) format('woff2')}
@font-face{font-family:'Atkinson Hyperlegible';font-weight:700;font-display:swap;src:url(${FONT_PATH}atkinson-700.woff2) format('woff2')}
@font-face{font-family:'Pacifico';font-weight:400;font-display:swap;src:url(${FONT_PATH}pacifico-400.woff2) format('woff2')}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;min-height:100dvh;color:var(--text);font:18px/1.45 var(--font-body);background:radial-gradient(120% 60% at 50% -10%,var(--accent-soft) 0%,transparent 70%),var(--bg);display:flex;justify-content:center}
main{width:100%;max-width:440px;padding:max(40px,env(safe-area-inset-top)) 20px max(28px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:28px}
.brand{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.logo{display:inline-flex;align-items:center;gap:.3em;font-size:44px;line-height:1}
.mark{width:1.9em;height:1.9em;flex:none;filter:drop-shadow(0 0 .12em ${glow(50)})}
.name{font-family:'Pacifico','Brush Script MT',cursive;line-height:1.15;padding-bottom:.1em;color:var(--pink-soft);text-shadow:0 0 .1em var(--accent),0 0 .3em var(--accent),0 0 .6em ${glow(60)}}
.caption{font-weight:700;font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:var(--info);text-shadow:0 0 .5em color-mix(in srgb,var(--blue) 70%,transparent)}
.card{background:linear-gradient(180deg,var(--surface-2),var(--surface));border:1px solid var(--border);border-radius:var(--radius-card);padding:24px 20px;display:flex;flex-direction:column;gap:14px;box-shadow:0 18px 50px var(--scrim)}
h1{margin:0;font-size:26px;font-weight:700}
p{margin:0;color:var(--muted)}
label{font-weight:700;margin-top:4px}
input{width:100%;min-height:68px;border-radius:16px;border:2px solid var(--border-strong);background:var(--bg);color:var(--text);font:700 34px/1 var(--font-body);letter-spacing:.42em;text-align:left;text-transform:uppercase;padding:0 20px;caret-color:var(--accent)}
input::placeholder{color:var(--border-strong);letter-spacing:.42em}
input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 4px ${glow(25)}}
input[aria-invalid=true]{border-color:var(--bad-border)}
.code{position:relative}
.slots{display:none}
.slotted input,.slotted input::placeholder{color:transparent;-webkit-text-fill-color:transparent;caret-color:transparent}
.slotted input::selection{background:transparent}
.slotted .slots{display:grid;grid-template-columns:repeat(${HALF},1fr) .5fr repeat(${HALF},1fr);position:absolute;inset:2px 10px;pointer-events:none}
.slot:nth-child(${HALF + 1}){grid-column-start:${HALF + 2}}
.slot{position:relative;display:flex;align-items:center;justify-content:center;font:700 min(34px,9vw)/1 var(--font-body);color:var(--border-strong)}
.slot.filled{color:var(--text)}
.code:focus-within .slot.next::after{content:"";position:absolute;left:28%;right:28%;bottom:12px;height:3px;border-radius:2px;background:var(--accent)}
.problem{padding:10px 14px;border-radius:12px;background:var(--bad-bg);border:1px solid var(--bad-border);color:var(--bad-text);font-weight:700}
button{cursor:pointer;min-height:56px;border:0;border-radius:var(--radius-pill);background:var(--accent);color:var(--accent-ink);font:700 20px var(--font-body);margin-top:4px;box-shadow:0 8px 24px ${glow(35)}}
button:active{transform:translateY(1px)}
.or{display:flex;align-items:center;gap:14px;margin:0;color:var(--muted);font-size:15px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.or::before,.or::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,transparent,var(--border-strong),transparent)}
.host{display:flex;flex-direction:column}
.host button{min-height:56px;display:flex;align-items:center;justify-content:center;gap:10px;margin:0;padding:8px 20px;background:linear-gradient(180deg,var(--surface-3),var(--surface-2));border:2px solid var(--border-strong);color:var(--text);font-size:19px;box-shadow:none}
.host button:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 4px ${glow(25)}}
.host button svg{width:24px;height:24px;flex:none;color:var(--pink)}
@media (max-height:640px){main{gap:18px;padding-top:24px}.logo{font-size:36px}}
`;

/**
 * Keeps the box to letters, in capitals, at most six, also when a code like "kxp trm" is pasted.
 * It also hides the box's own text and shows six slots over it, each one a dot until its letter is
 * typed; the cursor is kept at the end, so letters fill the slots from left to right and Backspace
 * takes the last one away. The form works without it: the box then shows its own text and dots.
 */
const SCRIPT = `
const box=document.getElementById('code');
const slots=[...document.querySelectorAll('.slot')];
const clean=(text)=>text.replace(/[^a-z]/gi,'').toUpperCase().slice(0,${RELAY_CODE_LENGTH});
const show=()=>{const v=box.value;slots.forEach((slot,i)=>{slot.textContent=v[i]??'·';slot.classList.toggle('filled',i<v.length);slot.classList.toggle('next',i===v.length);});};
const toEnd=()=>{const n=box.value.length;if(document.activeElement===box&&(box.selectionStart!==n||box.selectionEnd!==n))box.setSelectionRange(n,n);};
box.addEventListener('input',()=>{const v=clean(box.value);if(v!==box.value)box.value=v;show();toEnd();});
box.addEventListener('paste',(event)=>{event.preventDefault();box.value=clean(event.clipboardData.getData('text'));show();toEnd();});
for(const name of ['click','keyup','select'])box.addEventListener(name,toEnd);
box.addEventListener('keydown',(event)=>{if(/^(Arrow|Home$|End$|Page)/.test(event.key))event.preventDefault();});
box.addEventListener('focus',()=>setTimeout(toEnd));
document.addEventListener('selectionchange',toEnd);
addEventListener('pageshow',()=>{box.value=clean(box.value);show();});
box.parentElement.classList.add('slotted');
show();
`;

export function codePage(note: PageNote, status: number, headers: Record<string, string> = {}): Response {
	const problem = note ? NOTES[note] : null;
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${BRAND.colors.ink}">
<title>${escape(messages.relay_page_title)}</title>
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
<div class="brand" role="img" aria-label="${escape(`${BRAND.name}: ${BRAND.caption}`)}">
<span class="logo" aria-hidden="true">${MARK}<span class="name">${escape(BRAND.name)}</span></span>
<span class="caption" aria-hidden="true">${escape(messages.relay_tagline)}</span>
</div>
<form class="card" method="get" action="/">
<h1>${escape(messages.relay_join_title)}</h1>
<p>${escape(messages.relay_join_note)}</p>
<label for="code">${escape(messages.relay_code_label)}</label>
<div class="code">
<input id="code" name="join" required minlength="${RELAY_CODE_LENGTH}" maxlength="${RELAY_CODE_LENGTH + 1}" pattern="[A-Za-z]{${HALF}} ?[A-Za-z]{${HALF}}" placeholder="${showRelayCode('·'.repeat(RELAY_CODE_LENGTH))}" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
<span class="slots" aria-hidden="true">${'<span class="slot">·</span>'.repeat(RELAY_CODE_LENGTH)}</span>
</div>
${problem ? `<p id="why" class="problem" role="alert">${escape(problem)}</p>` : ''}
<button type="submit">${escape(note === 'wrong' ? messages.relay_try_again : messages.relay_join)}</button>
</form>
<p class="or">${escape(messages.relay_or)}</p>
<form class="host" method="post" action="/host">
<button type="submit">${icon(PartyPopper, 'party')}${escape(messages.relay_start_room)}</button>
</form>
</main>
<script>${SCRIPT}</script>
</body>
</html>`;
	// Marked as the relay's own page, so a home screen icon shows it rather than the saved room page (src/service-worker/index.ts).
	return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', [RELAY_PAGE_HEADER]: note ?? 'code', ...headers } });
}

function escape(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
