//! Songbird's local audio processing, usable two ways: as the `songbird-processor` binary (a
//! Tauri sidecar or a child process of the room server, speaking JSON lines), or as a library
//! linked straight into the Tauri app's Rust side.
//!
//! Entry points: [`engine::Manifest`] for the pinned engine and models, [`engine::install_model`]
//! to download a model, and [`package::separate`] to turn a recording into a cached stem package.

pub mod audio;
pub mod engine;
pub mod mp4edit;
pub mod package;
