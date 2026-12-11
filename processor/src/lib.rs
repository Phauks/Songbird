//! Songbird's song prep, run as the `songbird-processor` binary on a rented GPU machine
//! (`gpu-worker`, src/worker.rs; docs/rented-gpu.md). Its other commands print JSON lines and are
//! for trying one step by hand. `songbird-lyrics` links it as a library.
//!
//! Entry points: [`engine::Manifest`] for the pinned engine and models, [`engine::install_model`]
//! to download a model, [`package::separate`] to turn a recording into a cached stem package,
//! [`melody::melody_for_package`] to read the sung melody from its vocal stem (pitch guide and scoring),
//! [`envelope::envelopes_for_package`] to measure each stem's loudness for the stage visuals,
//! and [`loudness::loudness_for_package`] to measure how loud the song is (even volume across songs).

pub mod audio;
pub mod beats;
pub mod cores;
pub mod engine;
pub mod engine_lib;
pub mod envelope;
pub mod gpu_use;
pub mod http;
pub mod jobs;
pub mod loudness;
pub mod melody;
pub mod mp4edit;
pub mod opus_in;
pub mod opus_out;
pub mod package;
pub mod pitch;
pub mod roman;
pub mod text_model;
pub mod tools;
pub mod tunnel;
pub mod worker;
pub mod youtube;
