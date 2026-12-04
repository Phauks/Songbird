/** Spike A shortcut: the parts of a new room not yet ported to Rust, taken from emptyRoom (room/src/native/state.rs). */
import { emptyRoom } from '../../src/lib/core/room/queue.ts';
const { code: _code, nowPlaying: _n, playback: _p, queue: _q, history: _h, join: _j, ...rest } = emptyRoom('AAAA');
console.log(JSON.stringify(rest, null, '\t'));
