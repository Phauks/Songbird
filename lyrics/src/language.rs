//! Guess the language of lyrics so the aligner gets the right one.
//!
//! Qwen3-ForcedAligner handles 11 languages: Chinese, Cantonese, English, German, Spanish, French,
//! Italian, Portuguese, Russian, Korean and Japanese (audio.cpp README model table and the Qwen3-ASR
//! README, github.com/QwenLM/Qwen3-ASR). The guess below is our own heuristic: the writing system
//! first, then counts of very common short words for the Latin-script languages. The catalogue or
//! the host can always override it.

/// Languages the aligner takes, as the labels audio.cpp's `--language` accepts.
pub const SUPPORTED: &[&str] = &[
    "Chinese",
    "Cantonese",
    "English",
    "German",
    "Spanish",
    "French",
    "Italian",
    "Portuguese",
    "Russian",
    "Korean",
    "Japanese",
];

const STOPWORDS: &[(&str, &[&str])] = &[
    (
        "English",
        &[
            "the", "and", "you", "i", "to", "me", "my", "it", "is", "in", "of", "a", "that", "we",
            "your", "don't", "i'm", "on", "be",
        ],
    ),
    (
        "Spanish",
        &[
            "el", "la", "que", "de", "y", "yo", "tu", "te", "mi", "es", "en", "no", "me", "por",
            "los", "las", "un", "una", "con", "para",
        ],
    ),
    (
        "French",
        &[
            "le", "la", "les", "et", "je", "tu", "de", "un", "une", "est", "pas", "que", "qui",
            "dans", "mon", "ma", "moi", "toi", "nous", "vous",
        ],
    ),
    (
        "German",
        &[
            "der", "die", "das", "und", "ich", "du", "nicht", "ist", "ein", "eine", "mich", "dich",
            "mein", "wir", "sie", "es", "zu", "mit", "auf", "was",
        ],
    ),
    (
        "Italian",
        &[
            "il", "la", "che", "di", "e", "io", "tu", "non", "un", "una", "mi", "ti", "per",
            "sono", "come", "con", "del", "della", "ma", "se",
        ],
    ),
    (
        "Portuguese",
        &[
            "o", "a", "que", "de", "e", "eu", "você", "não", "um", "uma", "meu", "minha", "com",
            "para", "se", "do", "da", "em", "os", "as",
        ],
    ),
];

/// Best guess, or `None` when the words do not look like a supported language.
pub fn guess(text: &str) -> Option<&'static str> {
    let mut han = 0usize;
    let mut kana = 0usize;
    let mut hangul = 0usize;
    let mut cyrillic = 0usize;
    let mut letters = 0usize;
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        letters += 1;
        match c as u32 {
            0x3040..=0x30FF => kana += 1,
            0xAC00..=0xD7AF | 0x1100..=0x11FF => hangul += 1,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF => han += 1,
            0x0400..=0x04FF => cyrillic += 1,
            _ => {}
        }
    }
    if letters == 0 {
        return None;
    }
    let share = |n: usize| n as f64 / letters as f64;
    if share(kana) > 0.05 {
        return Some("Japanese");
    }
    if share(hangul) > 0.2 {
        return Some("Korean");
    }
    if share(han) > 0.2 {
        return Some("Chinese");
    }
    if share(cyrillic) > 0.2 {
        return Some("Russian");
    }
    let words: Vec<String> = text
        .split_whitespace()
        .map(|w| {
            w.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'')
                .to_lowercase()
        })
        .collect();
    let mut best: Option<(&str, usize)> = None;
    for (lang, list) in STOPWORDS {
        let hits = words.iter().filter(|w| list.contains(&w.as_str())).count();
        if hits > 0 && best.is_none_or(|b| hits > b.1) {
            best = Some((lang, hits));
        }
    }
    best.map(|b| b.0)
}

/// Turn a code or name ("en", "es-MX", "spanish") into the aligner's label, if supported.
pub fn normalize(lang: &str) -> Option<&'static str> {
    let l = lang.trim().to_lowercase();
    let code = l.split(['-', '_']).next().unwrap_or("");
    let by_code = match code {
        "zh" | "cmn" => Some("Chinese"),
        "yue" => Some("Cantonese"),
        "en" => Some("English"),
        "de" => Some("German"),
        "es" => Some("Spanish"),
        "fr" => Some("French"),
        "it" => Some("Italian"),
        "pt" => Some("Portuguese"),
        "ru" => Some("Russian"),
        "ko" => Some("Korean"),
        "ja" => Some("Japanese"),
        _ => None,
    };
    by_code.or_else(|| SUPPORTED.iter().copied().find(|s| s.to_lowercase() == l))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guesses() {
        assert_eq!(
            guess("I took all the blame while you cursed my last name"),
            Some("English")
        );
        assert_eq!(
            guess("que bueno que swipeaste a la derecha mamá"),
            Some("Spanish")
        );
        assert_eq!(
            guess("Ich kann dich nicht vergessen und du"),
            Some("German")
        );
        assert_eq!(guess("きみの名は"), Some("Japanese"));
        assert_eq!(guess("사랑해요"), Some("Korean"));
        assert_eq!(guess("我爱你"), Some("Chinese"));
        assert_eq!(guess("123"), None);
    }

    #[test]
    fn normalizes() {
        assert_eq!(normalize("es-MX"), Some("Spanish"));
        assert_eq!(normalize("english"), Some("English"));
        assert_eq!(normalize("nl"), None);
    }
}
