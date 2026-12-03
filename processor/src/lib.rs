//! Songbird's local audio processing, usable two ways: as the `songbird-processor` binary (a
//! Tauri sidecar or a child process of the room server, speaking JSON lines), or as a library
//! linked straight into the Tauri app's Rust side.
//!
//! Entry points: [`engine::Manifest`] for the pinned engine and models, [`engine::install_model`]
//! to download a model, [`package::separate`] to turn a recording into a cached stem package, and
//! [`melody::melody_for_package`] to read the sung melody from its vocal stem (pitch guide and scoring),
//! and [`envelope::envelopes_for_package`] to measure each stem's loudness for the stage visuals.

pub mod audio;
pub mod engine;
pub mod envelope;
pub mod melody;
pub mod mp4edit;
pub mod package;
pub mod pitch;
pub mod roman;
pub mod youtube;
