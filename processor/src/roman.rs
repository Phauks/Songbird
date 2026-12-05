//! Romanization of non-Latin lyrics for the stage ("Lyrics and reading" card, approved mockup
//! 2026-12-03). Made when a song is prepared, from the song package's `lyrics.json`, and stored
//! beside it as `roman.json`, so re-aligning lyrics never throws it away (agreed with the lyrics
//! work, 2026-12-03).
//!
//! - Japanese: lindera (MIT, https://github.com/lindera/lindera) splits the line and reads each
//!   word with the IPADIC dictionary, then wana_kana (MIT) turns the kana reading into Hepburn
//!   romaji. The dictionary (about 10 MB, NAIST and ICOT licences in its NOTICE.txt) is
//!   downloaded on first use like a separation model, hash-checked, rather than built into the
//!   binary. Without it, kana is still romanized and kanji fall back to any_ascii.
//! - Chinese: the pinyin crate (MIT), with tone marks.
//! - Korean, Cyrillic, Greek and other scripts: any_ascii (ISC).
//!
//! Lines already in Latin letters get no entry.

use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use lindera::dictionary::load_dictionary;
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use serde::{Deserialize, Serialize};
use wana_kana::ConvertJapanese;

use crate::engine::{self, ModelInfo};

/// Changes when the output changes, so packages made before are romanized again.
pub const ROMAN_TAG: &str = "roman-1";

/// The Japanese dictionary, pinned like the separation models (sha256 checked on download).
pub fn ipadic() -> ModelInfo {
    ModelInfo {
        label: "IPADIC for lindera 7.3.0 (Japanese readings)".into(),
        family: "dictionary".into(),
        file: "lindera-ipadic-7.3.0.zip".into(),
        url: "https://github.com/lindera/lindera/releases/download/v7.3.0/lindera-ipadic-7.3.0.zip"
            .into(),
        sha256: "fdf5e04c40be2d49d98610d875ac575fac21ffc67463a8bf808ec717d72d6451".into(),
        license: "NAIST and ICOT (see NOTICE.txt)".into(),
        stems: Vec::new(),
        overlap: None,
        convert: None,
    }
}

/// The unpacked dictionary folder, downloading and unpacking it first if `download` is set.
pub fn dictionary_dir(models_dir: &Path, download: bool) -> Result<Option<PathBuf>> {
    let dir = models_dir.join("lindera-ipadic-7.3.0");
    if dir.join("metadata.json").exists() {
        return Ok(Some(dir));
    }
    let info = ipadic();
    let zip_path = match engine::installed_model(models_dir, &info)? {
        Some(path) => path,
        None if download => engine::install_model(models_dir, &info, |_, _| {})?,
        None => return Ok(None),
    };
    let tmp = models_dir.join("lindera-ipadic-7.3.0.part");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp)?;
    let mut archive = zip::ZipArchive::new(fs::File::open(&zip_path)?)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        // Only plain files directly inside the archive's one folder: never a path that climbs out.
        let Some(name) = entry
            .enclosed_name()
            .and_then(|p| p.file_name().map(|n| n.to_owned()))
        else {
            continue;
        };
        if entry.is_dir() {
            continue;
        }
        let mut out = fs::File::create(tmp.join(name))?;
        std::io::copy(&mut entry, &mut out)?;
    }
    if !tmp.join("metadata.json").exists() {
        bail!("the dictionary archive has no metadata.json");
    }
    fs::rename(&tmp, &dir)?;
    Ok(Some(dir))
}

/// Turns lyrics into Latin letters, word by word.
pub struct Romanizer {
    japanese: Option<Segmenter>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Script {
    Latin,
    Japanese,
    Chinese,
    Other,
}

fn is_kana(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{31f0}'..='\u{31ff}' | '\u{ff66}'..='\u{ff9f}')
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{4e00}'..='\u{9fff}' | '\u{3400}'..='\u{4dbf}' | '\u{f900}'..='\u{faff}')
}

/// What a line is written in. Kana anywhere in the line makes its Han characters Japanese.
fn script_of(line: &str) -> Script {
    if line.chars().any(is_kana) {
        Script::Japanese
    } else if line.chars().any(is_han) {
        Script::Chinese
    } else if line.chars().all(|c| {
        c.is_ascii() || !c.is_alphabetic() || any_ascii::any_ascii_char(c) == c.to_string()
    }) {
        Script::Latin
    } else if line
        .chars()
        .any(|c| c.is_alphabetic() && !c.is_ascii() && !is_latin_letter(c))
    {
        Script::Other
    } else {
        Script::Latin
    }
}

/// Accented Latin letters (é, ñ, ø) stay as they are: they are not another script.
fn is_latin_letter(c: char) -> bool {
    matches!(c, '\u{00c0}'..='\u{024f}' | '\u{1e00}'..='\u{1eff}')
}

impl Romanizer {
    /// With a dictionary folder, Japanese kanji get their readings; without, kana only.
    pub fn new(dictionary: Option<&Path>) -> Result<Self> {
        let japanese = match dictionary {
            Some(dir) => {
                let dict =
                    load_dictionary(dir.to_str().context("dictionary path is not UTF-8")?)
                        .map_err(|e| anyhow::anyhow!("load dictionary {}: {e}", dir.display()))?;
                Some(Segmenter::new(Mode::Normal, dict, None))
            }
            None => None,
        };
        Ok(Self { japanese })
    }

    /// The romanized words of a line, one for each of `words`, or None for a Latin line.
    pub fn line(&self, words: &[String]) -> Option<Vec<String>> {
        let text = words.join(" ");
        let script = script_of(&text);
        if script == Script::Latin {
            return None;
        }
        Some(words.iter().map(|w| self.word(w, script)).collect())
    }

    fn word(&self, word: &str, script: Script) -> String {
        match script {
            Script::Japanese => self.japanese_word(word),
            Script::Chinese => chinese(word),
            _ if word.chars().any(is_hangul) => korean(word),
            _ => any_ascii::any_ascii(word),
        }
    }

    fn japanese_word(&self, word: &str) -> String {
        let Some(segmenter) = &self.japanese else {
            return kana_or_ascii(word);
        };
        let Ok(mut tokens) = segmenter.segment(Cow::Borrowed(word)) else {
            return kana_or_ascii(word);
        };
        let mut parts: Vec<String> = Vec::new();
        for token in tokens.iter_mut() {
            let surface = token.surface.to_string();
            let details: Vec<String> = token.details().iter().map(|s| s.to_string()).collect();
            let particle = details.first().is_some_and(|p| p == "助詞");
            // Particles are sung as they sound: は "wa", へ "e", を "o" (Hepburn).
            let romaji = match (particle, surface.as_str()) {
                (true, "は") => "wa".to_string(),
                (true, "へ") => "e".to_string(),
                (true, "を") => "o".to_string(),
                _ => match details.get(7).filter(|r| r.as_str() != "*") {
                    Some(reading) => reading.to_romaji(),
                    None => kana_or_ascii(&surface),
                },
            };
            if romaji.chars().any(char::is_alphanumeric) {
                parts.push(romaji);
            } else if let Some(last) = parts.last_mut() {
                // Punctuation sticks to the word before it.
                last.push_str(&any_ascii::any_ascii(&surface));
            }
        }
        parts.join(" ")
    }
}

/// Kana to romaji, anything else (such as kanji without a dictionary) through any_ascii.
fn kana_or_ascii(text: &str) -> String {
    let mut out = String::new();
    let mut kana = String::new();
    for c in text.chars() {
        if is_kana(c) {
            kana.push(c);
            continue;
        }
        if !kana.is_empty() {
            out.push_str(&kana.to_romaji());
            kana.clear();
        }
        out.push_str(any_ascii::any_ascii_char(c));
    }
    if !kana.is_empty() {
        out.push_str(&kana.to_romaji());
    }
    out
}

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{ac00}'..='\u{d7a3}')
}

// Revised Romanization of Korean (South Korea, Ministry of Culture and Tourism, 2000; see
// https://en.wikipedia.org/wiki/Revised_Romanization_of_Korean). Letters only, plus the two sound rules
// a singer hears most: a final consonant carries over to a following vowel (사랑을 "sarangeul"),
// and ㄹㄹ is "ll". Other sound changes (such as 국물 "gungmul") are left out, our own choice to
// keep the table small; the spelling stays readable.
const INITIALS: [&str; 19] = [
    "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p",
    "h",
];
const VOWELS: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
    "wi", "yu", "eu", "ui", "i",
];
/// Each final as it sounds at the end of a syllable, and before a vowel.
const FINALS: [(&str, &str); 28] = [
    ("", ""),
    ("k", "g"),
    ("k", "kk"),
    ("k", "ks"),
    ("n", "n"),
    ("n", "nj"),
    ("n", "n"),
    ("t", "d"),
    ("l", "r"),
    ("k", "lg"),
    ("m", "lm"),
    ("l", "lb"),
    ("l", "ls"),
    ("l", "lt"),
    ("p", "lp"),
    ("l", "r"),
    ("m", "m"),
    ("p", "b"),
    ("p", "ps"),
    ("t", "s"),
    ("t", "ss"),
    ("ng", "ng"),
    ("t", "j"),
    ("t", "ch"),
    ("k", "k"),
    ("t", "t"),
    ("p", "p"),
    ("t", ""),
];

/// Korean in Revised Romanization; anything else in the word passes through any_ascii.
fn korean(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let split = |c: char| {
        let n = c as u32 - 0xac00;
        (
            (n / 588) as usize,
            ((n % 588) / 28) as usize,
            (n % 28) as usize,
        )
    };
    let mut out = String::new();
    // Whether this syllable's initial was already written by the final before it.
    let mut carried = false;
    for (i, &c) in chars.iter().enumerate() {
        if !is_hangul(c) {
            out.push_str(any_ascii::any_ascii_char(c));
            carried = false;
            continue;
        }
        let (initial, vowel, last) = split(c);
        let next = chars
            .get(i + 1)
            .copied()
            .filter(|&n| is_hangul(n))
            .map(|n| split(n).0);
        if !carried {
            out.push_str(INITIALS[initial]);
        }
        out.push_str(VOWELS[vowel]);
        carried = false;
        match next {
            // ㅇ (index 11) starts the next syllable with a vowel: the final moves over.
            Some(11) if last != 0 && last != 21 => out.push_str(FINALS[last].1),
            // ㄹ final then ㄹ initial (index 5) reads "ll".
            Some(5) if last == 8 => {
                out.push_str("ll");
                carried = true;
            }
            _ => out.push_str(FINALS[last].0),
        }
    }
    out
}

/// Pinyin with tone marks, a space between syllables; other characters pass through any_ascii.
fn chinese(text: &str) -> String {
    use pinyin::ToPinyin;
    let mut parts: Vec<String> = Vec::new();
    for c in text.chars() {
        match c.to_pinyin() {
            Some(p) => parts.push(p.with_tone().to_string()),
            None => {
                let s = any_ascii::any_ascii_char(c);
                match parts.last_mut() {
                    Some(last) if !c.is_alphanumeric() => last.push_str(s),
                    _ => parts.push(s.to_string()),
                }
            }
        }
    }
    parts.join(" ")
}

/// One line of the song's lyrics, as `lyrics.json` stores it (TimedLyrics in ports.ts).
#[derive(Debug, Deserialize)]
struct LyricsFile {
    lines: Vec<LyricsLine>,
}

#[derive(Debug, Deserialize)]
struct LyricsLine {
    words: Vec<LyricsWord>,
}

#[derive(Debug, Deserialize)]
struct LyricsWord {
    text: String,
}

/// `roman.json`: one entry per lyric line, null for lines that need none (RomanLine in look.ts).
#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RomanFile {
    pub version: u32,
    pub tag: String,
    /// Whether Japanese kanji had a dictionary; false means kanji fell back to any_ascii.
    pub japanese_dictionary: bool,
    pub lines: Vec<Option<RomanLine>>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct RomanLine {
    /// The line's words joined by spaces, so the stage can check it still matches.
    pub line: String,
    pub words: Vec<String>,
}

pub fn romanize_lyrics(lyrics_json: &str, romanizer: &Romanizer) -> Result<RomanFile> {
    let lyrics: LyricsFile = serde_json::from_str(lyrics_json).context("read lyrics.json")?;
    let lines = lyrics
        .lines
        .iter()
        .map(|line| {
            let words: Vec<String> = line.words.iter().map(|w| w.text.clone()).collect();
            romanizer.line(&words).map(|roman| RomanLine {
                line: words.join(" "),
                words: roman,
            })
        })
        .collect();
    Ok(RomanFile {
        version: 1,
        tag: ROMAN_TAG.to_string(),
        japanese_dictionary: romanizer.japanese.is_some(),
        lines,
    })
}

/// Make (or read from the package) `roman.json` next to the package's `lyrics.json`. With
/// `models_dir`, the Japanese dictionary is used from there, and downloaded into it the first time
/// the lyrics hold Japanese.
pub fn roman_for_package(
    dir: &Path,
    models_dir: Option<&Path>,
    force: bool,
) -> Result<(RomanFile, PathBuf)> {
    let out = dir.join("roman.json");
    let lyrics_path = dir.join("lyrics.json");
    let lyrics = fs::read_to_string(&lyrics_path)
        .with_context(|| format!("read {}", lyrics_path.display()))?;
    // The dictionary is downloaded only for lyrics with Japanese in them.
    let japanese = lyrics.chars().any(is_kana);
    let dictionary = match models_dir {
        Some(models) => dictionary_dir(models, japanese)?,
        None => None,
    };
    if !force
        && out.exists()
        && let Ok(r) = serde_json::from_str::<RomanFile>(&fs::read_to_string(&out)?)
        && r.tag == ROMAN_TAG
        && r.japanese_dictionary == dictionary.is_some()
        && r.lines.len()
            == serde_json::from_str::<LyricsFile>(&lyrics)
                .map(|l| l.lines.len())
                .unwrap_or(0)
    {
        return Ok((r, out));
    }
    let romanizer = Romanizer::new(dictionary.as_deref())?;
    let roman = romanize_lyrics(&lyrics, &romanizer)?;
    let tmp = dir.join("roman.json.tmp");
    fs::write(&tmp, serde_json::to_vec(&roman)?)?;
    fs::rename(&tmp, &out)?;
    Ok((roman, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<String> {
        text.split(' ').map(String::from).collect()
    }

    #[test]
    fn latin_lines_need_nothing() {
        let r = Romanizer::new(None).unwrap();
        assert_eq!(r.line(&words("Calling out the harbor names")), None);
        assert_eq!(r.line(&words("Déjà vu, señor")), None);
    }

    #[test]
    fn kana_without_a_dictionary() {
        let r = Romanizer::new(None).unwrap();
        assert_eq!(
            r.line(&words("ありがとう さようなら")).unwrap(),
            vec!["arigatou", "sayounara"]
        );
        assert_eq!(r.line(&words("カラオケ")).unwrap(), vec!["karaoke"]);
    }

    #[test]
    fn chinese_gets_pinyin_with_tones() {
        let r = Romanizer::new(None).unwrap();
        assert_eq!(
            r.line(&words("月亮 代表")).unwrap(),
            vec!["yuè liàng", "dài biǎo"]
        );
    }

    #[test]
    fn korean_russian_and_greek() {
        let r = Romanizer::new(None).unwrap();
        assert_eq!(r.line(&words("사랑해")).unwrap(), vec!["saranghae"]);
        // A final carries over to a following vowel; ㄹㄹ is "ll".
        assert_eq!(
            r.line(&words("사랑을 있어 서울 달려")).unwrap(),
            vec!["sarangeul", "isseo", "seoul", "dallyeo"]
        );
        assert_eq!(r.line(&words("Привет мир")).unwrap(), vec!["Privet", "mir"]);
        assert_eq!(r.line(&words("Καλημέρα")).unwrap(), vec!["Kalimera"]);
    }

    #[test]
    fn keeps_one_entry_per_line_and_word() {
        let r = Romanizer::new(None).unwrap();
        let lyrics = r#"{"lines":[{"words":[{"text":"Hello","start":0,"end":1}]},{"words":[{"text":"こんにちは","start":1,"end":2},{"text":"世界","start":2,"end":3}]}],"source":"test"}"#;
        let roman = romanize_lyrics(lyrics, &r).unwrap();
        assert_eq!(roman.lines.len(), 2);
        assert!(roman.lines[0].is_none());
        let line = roman.lines[1].as_ref().unwrap();
        assert_eq!(line.line, "こんにちは 世界");
        assert_eq!(line.words.len(), 2);
        assert_eq!(line.words[0], "konnichiha");
    }

    /// Needs the IPADIC dictionary, downloaded once: run with
    /// `SONGBIRD_TEST_DICT=<unpacked folder> cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn japanese_with_the_dictionary() {
        let dir = std::env::var("SONGBIRD_TEST_DICT").expect("set SONGBIRD_TEST_DICT");
        let r = Romanizer::new(Some(Path::new(&dir))).unwrap();
        assert_eq!(
            r.line(&words("夜の港で名前を呼んで")).unwrap(),
            vec!["yoru no minato de namae o yon de"]
        );
        assert_eq!(
            r.line(&words("君は 東京へ")).unwrap(),
            vec!["kimi wa", "toukyou e"]
        );
    }
}
