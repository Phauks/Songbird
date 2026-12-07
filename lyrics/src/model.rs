//! The pinned alignment model (`aligner.toml`) and its download.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::Deserialize;
use songbird_processor::engine::{self, ModelInfo};

#[derive(Debug, Deserialize)]
struct File {
    model: AlignModel,
    asr: AlignModel,
}

#[derive(Debug, Deserialize, Clone)]
pub struct AlignModel {
    pub id: String,
    pub label: String,
    pub family: String,
    pub file: String,
    pub url: String,
    pub sha256: String,
    pub license: String,
}

pub const BUILTIN: &str = include_str!("../aligner.toml");

/// Version of the timing method in `pipeline.rs`. Raise it when a change should re-time songs
/// already prepared. 2 (2026-12-04): tighter line windows, settling the shift, transcripts for
/// plain lyrics (docs/lyrics.md, "Second round"). 3 (2026-12-05): each line follows its
/// neighbours' shift where part of the recording sits off the rest (docs/lyrics.md, "Fourth round").
/// 4 (2026-12-05): lines the aligner bunched take LRCLIB's own word starts when they pass the
/// checks (docs/lyrics.md, "Fifth round"). 5 (2026-12-06): that repair is on by default after a
/// blind listening test (docs/lyrics.md, "Sixth round"). 6 (2026-12-07): every Word timing choice
/// is kept, so the host can change it for songs already prepared (docs/lyrics.md, "Ninth round").
pub const TIMING_METHOD: u32 = 6;

impl AlignModel {
    pub fn builtin() -> Result<Self> {
        let f: File = toml::from_str(BUILTIN).context("parse aligner.toml")?;
        Ok(f.model)
    }

    /// The pinned speech recogniser used for transcript anchors.
    pub fn builtin_asr() -> Result<Self> {
        let f: File = toml::from_str(BUILTIN).context("parse aligner.toml")?;
        Ok(f.asr)
    }

    /// Recorded as `ModelSet.alignment` (src/lib/core/updates/version.ts): engine, model and hash prefix,
    /// and the timing method's version, so songs timed by an older method are timed again.
    pub fn tag(&self) -> Result<String> {
        let m = engine::Manifest::load(None)?;
        Ok(format!(
            "{}@{}/{}@{}/timing-{}",
            m.engine.name,
            m.engine.version,
            self.id,
            &self.sha256[..8],
            TIMING_METHOD
        ))
    }

    /// The processor's download code checks hashes the same way; reuse it.
    fn as_model_info(&self) -> ModelInfo {
        ModelInfo {
            label: self.label.clone(),
            family: self.family.clone(),
            file: self.file.clone(),
            url: self.url.clone(),
            sha256: self.sha256.clone(),
            license: self.license.clone(),
            stems: Vec::new(),
            overlap: None,
            convert: None,
        }
    }

    pub fn installed(&self, models_dir: &Path) -> Result<Option<PathBuf>> {
        engine::installed_model(models_dir, &self.as_model_info())
    }

    pub fn install(
        &self,
        models_dir: &Path,
        progress: impl FnMut(u64, Option<u64>),
    ) -> Result<PathBuf> {
        engine::install_model(models_dir, &self.as_model_info(), progress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_parses_and_tags() {
        let m = AlignModel::builtin().unwrap();
        assert_eq!(m.sha256.len(), 64);
        assert!(m.tag().unwrap().starts_with("audio.cpp@"));
    }
}
