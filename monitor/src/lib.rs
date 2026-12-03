//! Songbird's live mic monitoring: wired mics played through the speakers with echo, reverb,
//! tone and a howl guard, in native Rust for low delay (the proposal's budget is under about
//! 20 ms; browser audio is reported at 55 to 67 ms, https://jefftkaufman.substack.com/p/browser-audio-latency).
//!
//! [`fx`] holds the effects, pure and tested. [`engine`] runs them on the computer's audio
//! devices through cpal. The desktop app (`src-tauri`) exposes the engine to the admin window.
//! Pitch detection never hears these effects: it captures the mics separately, dry.

pub mod engine;
pub mod fx;
