/**
 * The script that makes the relay's room-code page smaller until it fits the screen, as this device
 * draws it (src/page.ts). It starts from the size the styles chose, and each round takes the size
 * down by as much as the page is too tall; the parts that do not get smaller (UNSCALED, the least
 * heights for a tap) need another round. It runs when the page opens, when its fonts arrive and
 * when the screen changes size. `smallest` is the least root font size, in pixels.
 *
 * It compares the height of the page's own content (the body, with its least height of 100dvh taken
 * off by the `fitting` class) with the page's box. Neither `scrollHeight` nor 100dvh can stand for
 * the content on a phone: Chrome sizes the page's box as if its bars show, but while they are hidden
 * 100dvh follows them, and the page's `scrollHeight` is never less than the screen really shown
 * ("The layout viewport can be larger than the document's scrollable overflow when top controls are
 * hidden. Expand the overflow here",
 * https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/paint/paint_layer_scrollable_area.cc,
 * UpdateScrollDimensions). Measured with either, the page is always one bar too tall however small
 * it gets, so every round shrinks it to `smallest` (Trevor, 2026-12-13: smaller after a reload;
 * 2026-12-31: "zoomed out" after going back from the account page).
 */
export const fitScript = (smallest: number) => `
const root=document.documentElement;
const fit=()=>{
root.style.fontSize='';
root.classList.add('fitting');
for(let round=0;round<6;round++){
const height=document.body.offsetHeight;
if(height<=root.clientHeight)break;
const size=parseFloat(getComputedStyle(root).fontSize);
const next=Math.max(${smallest},Math.floor(size*root.clientHeight/height*20)/20);
if(next>=size)break;
root.style.fontSize=next+'px';
}
root.classList.remove('fitting');
};
fit();
document.fonts.ready.then(fit);
addEventListener('resize',fit);
`;
