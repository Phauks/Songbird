//! Guess the language of lyrics so the aligner gets the right one.
//!
//! Cohere Transcribe 2.0 handles 14 languages: Arabic, Chinese, Dutch, English, French, German,
//! Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish and Vietnamese (audio.cpp
//! docs/models/cohere_asr2.md at v0.9.8, "Languages"), and takes them as codes such as `en`
//! (the same doc, "Request options"). Russian and Cantonese, which the earlier Qwen model took,
//! are not among them. The guess below is our own heuristic: the writing system first, then
//! counts of very common short words for the Latin-script languages. The catalogue or the host
//! can always override it.

/// Languages the aligner takes, as the codes audio.cpp's `--language` accepts.
pub const SUPPORTED: &[&str] = &[
    "ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh",
];

/// English names for the codes above, for `--language spanish`.
const NAMES: &[(&str, &str)] = &[
    ("arabic", "ar"),
    ("german", "de"),
    ("greek", "el"),
    ("english", "en"),
    ("spanish", "es"),
    ("french", "fr"),
    ("italian", "it"),
    ("japanese", "ja"),
    ("korean", "ko"),
    ("dutch", "nl"),
    ("polish", "pl"),
    ("portuguese", "pt"),
    ("vietnamese", "vi"),
    ("chinese", "zh"),
];

const STOPWORDS: &[(&str, &[&str])] = &[
    (
        "en",
        &[
            "the", "and", "you", "i", "to", "me", "my", "it", "is", "in", "of", "a", "that", "we",
            "your", "don't", "i'm", "on", "be",
        ],
    ),
    (
        "es",
        &[
            "el", "la", "que", "de", "y", "yo", "tu", "te", "mi", "es", "en", "no", "me", "por",
            "los", "las", "un", "una", "con", "para",
        ],
    ),
    (
        "fr",
        &[
            "le", "la", "les", "et", "je", "tu", "de", "un", "une", "est", "pas", "que", "qui",
            "dans", "mon", "ma", "moi", "toi", "nous", "vous",
        ],
    ),
    (
        "de",
        &[
            "der", "die", "das", "und", "ich", "du", "nicht", "ist", "ein", "eine", "mich", "dich",
            "mein", "wir", "sie", "es", "zu", "mit", "auf", "was",
        ],
    ),
    (
        "it",
        &[
            "il", "la", "che", "di", "e", "io", "tu", "non", "un", "una", "mi", "ti", "per",
            "sono", "come", "con", "del", "della", "ma", "se",
        ],
    ),
    (
        "pt",
        &[
            "o", "a", "que", "de", "e", "eu", "você", "não", "um", "uma", "meu", "minha", "com",
            "para", "se", "do", "da", "em", "os", "as",
        ],
    ),
    (
        "nl",
        &[
            "het", "een", "en", "ik", "je", "niet", "is", "dat", "van", "mijn", "jij", "we",
            "zijn", "op", "voor", "maar", "met", "wat", "ook", "naar",
        ],
    ),
    (
        "pl",
        &[
            "nie", "się", "to", "jest", "na", "że", "ja", "ty", "jak", "mnie", "mi", "co", "tak",
            "już", "tylko", "dla", "czy", "bo", "być", "moje",
        ],
    ),
];

/// Best guess, or `None` when the words do not look like a supported language.
pub fn guess(text: &str) -> Option<&'static str> {
    let mut han = 0usize;
    let mut kana = 0usize;
    let mut hangul = 0usize;
    let mut cyrillic = 0usize;
    let mut arabic = 0usize;
    let mut greek = 0usize;
    let mut vietnamese = 0usize;
    let mut letters = 0usize;
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        letters += 1;
        match c as u32 {
            0x3040..=0x30FF => kana += 1,
            0xAC00..=0xD7AF | 0x1100..=0x11FF => hangul += 1,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF => han += 1,
            0x0400..=0x04FF => cyrillic += 1,
            0x0600..=0x06FF | 0x0750..=0x077F => arabic += 1,
            0x0370..=0x03FF | 0x1F00..=0x1FFF => greek += 1,
            // Letters Vietnamese has and the other Latin-script languages here do not: the
            // Unicode block of its toned vowels, and the horned and barred letters.
            0x1EA0..=0x1EF9 | 0x01A0 | 0x01A1 | 0x01AF | 0x01B0 | 0x0110 | 0x0111 => {
                vietnamese += 1
            }
            _ => {}
        }
    }
    if letters == 0 {
        return None;
    }
    let share = |n: usize| n as f64 / letters as f64;
    if share(kana) > 0.05 {
        return Some("ja");
    }
    if share(hangul) > 0.2 {
        return Some("ko");
    }
    if share(han) > 0.2 {
        return Some("zh");
    }
    if share(arabic) > 0.2 {
        return Some("ar");
    }
    if share(greek) > 0.2 {
        return Some("el");
    }
    // Russian and the other Cyrillic-script languages are not ones the aligner takes.
    if share(cyrillic) > 0.2 {
        return None;
    }
    if share(vietnamese) > 0.05 {
        return Some("vi");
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

/// Turn a code or name ("en", "es-MX", "spanish") into the aligner's code, if supported.
pub fn normalize(lang: &str) -> Option<&'static str> {
    let l = lang.trim().to_lowercase();
    let code = l.split(['-', '_']).next().unwrap_or("");
    // Mandarin's own code; Cantonese (`yue`) is left out on purpose.
    let code = if code == "cmn" { "zh" } else { code };
    SUPPORTED
        .iter()
        .copied()
        .find(|s| *s == code)
        .or_else(|| NAMES.iter().find(|(name, _)| *name == l).map(|(_, c)| *c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guesses() {
        assert_eq!(
            guess("I took all the blame while you cursed my last name"),
            Some("en")
        );
        assert_eq!(
            guess("que bueno que swipeaste a la derecha mamá"),
            Some("es")
        );
        assert_eq!(guess("Ich kann dich nicht vergessen und du"), Some("de"));
        assert_eq!(guess("Ik hou van jou en je weet dat het niet"), Some("nl"));
        assert_eq!(guess("Nie wiem jak to jest że ty już nie"), Some("pl"));
        assert_eq!(guess("Em ơi đừng khóc nữa, anh vẫn ở đây"), Some("vi"));
        assert_eq!(guess("きみの名は"), Some("ja"));
        assert_eq!(guess("사랑해요"), Some("ko"));
        assert_eq!(guess("我爱你"), Some("zh"));
        assert_eq!(guess("حبيبي يا نور العين"), Some("ar"));
        assert_eq!(guess("Σ' αγαπώ πολύ"), Some("el"));
        assert_eq!(guess("123"), None);
    }

    #[test]
    fn russian_is_not_guessed_as_something_else() {
        assert_eq!(guess("Я тебя люблю, а ты меня нет"), None);
    }

    #[test]
    fn normalizes() {
        assert_eq!(normalize("es-MX"), Some("es"));
        assert_eq!(normalize("english"), Some("en"));
        assert_eq!(normalize("EN"), Some("en"));
        assert_eq!(normalize("cmn"), Some("zh"));
        assert_eq!(normalize("nl"), Some("nl"));
        assert_eq!(normalize("ru"), None);
        assert_eq!(normalize("yue"), None);
    }

    #[test]
    fn every_name_is_a_supported_code() {
        for (_, code) in NAMES {
            assert!(SUPPORTED.contains(code), "{code}");
        }
        assert_eq!(NAMES.len(), SUPPORTED.len());
    }
}
