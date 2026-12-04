/**
 * The relay's own page, from the approved mockups (2026-12-04, "Enter a room code" and "No room
 * with that code" in https://claude.ai/artifact/Aeoz24yiM4fW6T8rxpesex): a phone with no room
 * types tonight's code. It works without JavaScript: the form goes to /?join=<code>, and the
 * Worker sends the phone on to /<CODE>.
 *
 * Its words come from messages/en.json like every other screen (docs/languages.md). English only
 * for now; other languages can be picked from Accept-Language once messages/<code>.json exist.
 */
import messages from '../../messages/en.json';

/** Why the phone is on this page. */
export type PageNote = 'wrong' | 'closed' | 'not-on' | 'busy' | null;

/** Where hosts get the desktop app (docs/releasing.md: releases are on GitHub). */
const DOWNLOAD = 'https://github.com/phauks/songbird/releases/latest';

const NOTES: Record<Exclude<PageNote, null>, string> = {
	wrong: messages.relay_wrong_code,
	closed: messages.relay_room_closed,
	'not-on': messages.relay_room_not_on,
	busy: messages.relay_too_many_tries
};

export function codePage(note: PageNote, status: number, headers: Record<string, string> = {}): Response {
	const problem = note ? NOTES[note] : null;
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#120a1f">
<title>${escape(messages.relay_page_title)}</title>
<style>
/* The same values as src/lib/ui/kit/tokens.css; the relay serves this page without the app's files. */
:root{--bg:#120a1f;--surface:#1d1230;--border:#3b2a5c;--accent:#ff4f9a;--text:#f6f0ff;--muted:#c9bce3;--bad:#ff8a8a;--tap:44px}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:var(--bg);color:var(--text);font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;justify-content:center}
main{width:100%;max-width:420px;padding:48px 20px 32px;display:flex;flex-direction:column;gap:20px}
.brand{text-align:center}
.brand b{display:block;font-size:2rem;letter-spacing:.01em}
.brand span{color:var(--muted)}
.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:20px;display:flex;flex-direction:column;gap:12px}
h1{margin:0;font-size:1.3rem}
p{margin:0;color:var(--muted)}
label{font-weight:700}
input{min-height:56px;width:100%;border-radius:12px;border:2px solid var(--border);background:var(--bg);color:var(--text);font:700 1.6rem/1 ui-monospace,monospace;letter-spacing:.3em;text-align:center;text-transform:uppercase;padding:0 12px}
input:focus{outline:none;border-color:var(--accent)}
input[aria-invalid=true]{border-color:var(--bad)}
.hint{font-size:.9rem}
.problem{color:var(--bad);font-weight:600}
button{min-height:var(--tap);border:0;border-radius:999px;background:var(--accent);color:#1a0a14;font:700 1.05rem system-ui,sans-serif;padding:0 24px}
.host{font-size:.95rem;text-align:center}
.host a{display:inline-flex;align-items:center;min-height:var(--tap);color:#ff8fbf}
</style>
</head>
<body>
<main>
<div class="brand"><b>Songbird</b><span>${escape(messages.relay_tagline)}</span></div>
<form class="card" method="get" action="/">
<h1>${escape(messages.relay_join_title)}</h1>
<p>${escape(messages.relay_join_note)}</p>
<label for="code">${escape(messages.relay_code_label)}</label>
<input id="code" name="join" required minlength="6" maxlength="8" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"${problem ? ' aria-invalid="true" aria-describedby="why"' : ' aria-describedby="why"'} autofocus>
${problem ? `<p id="why" class="problem" role="alert">${escape(problem)}</p>` : `<p id="why" class="hint">${escape(messages.relay_code_hint)}</p>`}
<button type="submit">${escape(note === 'wrong' ? messages.relay_try_again : messages.relay_join)}</button>
</form>
<p class="host">${escape(messages.relay_hosting)}<br><a href="${DOWNLOAD}">${escape(messages.relay_get_app)}</a></p>
</main>
</body>
</html>`;
	return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

function escape(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
