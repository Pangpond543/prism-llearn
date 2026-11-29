// English text → Kokoro (misaki) phonemes for the English voice.
// Why: sherpa-onnx ≥ 2.0 no longer has espeak-ng — a word that is not in lexicon-us-en.txt is silently skipped, and a
// single unknown word ("shortcuts") made the whole clip fail, so the page fell back to a Windows voice (a man's voice:
// the "man's voice now and then" the user heard). Here every word gets a pronunciation:
//   lexicon → numbers / contractions / hyphens → known word + suffix ("shortcut"+s) or prefix ("un"+happy) →
//   two known words glued ("youknow") → Wiktionary IPA (runtime\dict\en.json) → acronym letters → spelling rules.
// The result goes to SherpaOnnxOfflineTtsGenerateWithConfig as phoneme codepoints (tts.rs).
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

static LEX: OnceLock<HashMap<String, String>> = OnceLock::new();
static TOKS: OnceLock<HashSet<char>> = OnceLock::new();

fn lex() -> &'static HashMap<String, String> {
    LEX.get_or_init(|| {
        let t0 = std::time::Instant::now();
        let p = crate::util::runtime().join("tts").join("kokoro-en").join("lexicon-us-en.txt");
        let mut m = HashMap::with_capacity(180_000);
        if let Ok(s) = std::fs::read_to_string(&p) {
            for line in s.lines() {
                if let Some((w, ph)) = line.split_once(' ') { m.entry(w.to_string()).or_insert_with(|| ph.split(' ').collect::<String>()); }
            }
        }
        crate::util::log(&format!("g2p: lexicon {} words in {} ms", m.len(), t0.elapsed().as_millis()));
        m
    })
}
/// symbols the model knows (tokens.txt) — anything else is dropped
fn toks() -> &'static HashSet<char> {
    TOKS.get_or_init(|| {
        let p = crate::util::runtime().join("tts").join("kokoro-en").join("tokens.txt");
        let mut s: HashSet<char> = std::fs::read_to_string(&p).unwrap_or_default().lines()
            .filter_map(|l| { let mut c = l.chars(); let a = c.next()?; (c.next() == Some(' ')).then_some(a) }).collect();
        s.insert(' ');
        s
    })
}
pub fn ready() -> bool { !lex().is_empty() }

const VOWELS: &str = "AIOWYaeiouæɑɐɒɔəɚɛɜɪʊʌᵊᵻ";
fn is_vowel(c: char) -> bool { VOWELS.contains(c) }
fn last_sound(ph: &str) -> char { ph.chars().rev().find(|c| *c != 'ˈ' && *c != 'ˌ').unwrap_or(' ') }

/// -s / 's: "ᵻz" after hissing sounds, "s" after voiceless ones, else "z"
fn plural(ph: &str) -> String {
    let l = last_sound(ph);
    if "szʃʒʧʤ".contains(l) { format!("{ph}ᵻz") } else if "ptkfθ".contains(l) { format!("{ph}s") } else { format!("{ph}z") }
}
fn past(ph: &str) -> String {
    let l = last_sound(ph);
    if "td".contains(l) { format!("{ph}ᵻd") } else if "pkfsʃʧθ".contains(l) { format!("{ph}t") } else { format!("{ph}d") }
}
fn demote(ph: &str) -> String { ph.replace('ˈ', "ˌ") }

/* ------------------------------------------------------------ numbers */
const ONES: [&str; 20] = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: [&str; 10] = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
fn under1000(n: u64) -> String {
    let mut out = vec![];
    if n >= 100 { out.push(format!("{} hundred", ONES[(n / 100) as usize])); }
    let r = n % 100;
    if r >= 20 { out.push(if r % 10 > 0 { format!("{} {}", TENS[(r / 10) as usize], ONES[(r % 10) as usize]) } else { TENS[(r / 10) as usize].to_string() }); }
    else if r > 0 || n == 0 { out.push(ONES[r as usize].to_string()); }
    out.join(" ")
}
pub fn number_words(n: u64) -> String {
    if n == 0 { return "zero".into(); }
    let mut parts = vec![];
    let mut n = n;
    for (v, name) in [(1_000_000_000_000u64, "trillion"), (1_000_000_000, "billion"), (1_000_000, "million"), (1_000, "thousand")] {
        if n >= v { parts.push(format!("{} {name}", under1000(n / v))); n %= v; }
    }
    if n > 0 { parts.push(under1000(n)); }
    parts.join(" ")
}
fn year_words(n: u64) -> String {
    // 1999 → nineteen ninety nine, 2026 → twenty twenty six, 2005 → two thousand five, 1900 → nineteen hundred
    let (a, b) = (n / 100, n % 100);
    if (2000..2010).contains(&n) { return number_words(n); }
    if b == 0 { return format!("{} hundred", under1000(a)); }
    if b < 10 { return format!("{} oh {}", under1000(a), ONES[b as usize]); }
    format!("{} {}", under1000(a), under1000(b))
}
fn ordinal(words: &str) -> String {
    let (head, last) = words.rsplit_once(' ').map(|(a, b)| (format!("{a} "), b.to_string())).unwrap_or((String::new(), words.to_string()));
    let o = match last.as_str() {
        "one" => "first".into(), "two" => "second".into(), "three" => "third".into(), "five" => "fifth".into(), "eight" => "eighth".into(),
        "nine" => "ninth".into(), "twelve" => "twelfth".into(),
        x if x.ends_with('y') => format!("{}ieth", &x[..x.len() - 1]),
        x => format!("{x}th"),
    };
    format!("{head}{o}")
}
/// "2026" "3.5" "1,000" "21st" "90s" → words (None when it is not a number)
fn number_text(w: &str) -> Option<String> {
    let lw = w.to_lowercase();
    let (core, suf) = ["st", "nd", "rd", "th", "s"].iter().find_map(|s| lw.strip_suffix(s).filter(|c| !c.is_empty() && c.chars().all(|x| x.is_ascii_digit())).map(|c| (c.to_string(), *s)))
        .unwrap_or((lw.clone(), ""));
    let clean: String = core.chars().filter(|c| *c != ',').collect();
    if clean.is_empty() || !clean.chars().next()?.is_ascii_digit() { return None; }
    if let Some((a, b)) = clean.split_once('.') {
        let ia: u64 = a.parse().ok()?;
        if b.is_empty() || !b.chars().all(|c| c.is_ascii_digit()) { return None; }
        let digits: Vec<&str> = b.chars().map(|c| ONES[c.to_digit(10).unwrap_or(0) as usize]).collect();
        return Some(format!("{} point {}", number_words(ia), digits.join(" ")));
    }
    if !clean.chars().all(|c| c.is_ascii_digit()) || clean.len() > 15 { return None; }
    let n: u64 = clean.parse().ok()?;
    let plain = !core.contains(',') && clean.len() == 4 && (1100..=2099).contains(&n);
    let words = if plain { year_words(n) } else { number_words(n) };
    Some(match suf { "st" | "nd" | "rd" | "th" => ordinal(&words), "s" => { let (h, l) = words.rsplit_once(' ').map(|(a, b)| (format!("{a} "), b.to_string())).unwrap_or((String::new(), words.clone())); format!("{h}{}", if l.ends_with('y') { format!("{}ies", &l[..l.len() - 1]) } else { format!("{l}s") }) } _ => words })
}

/* ------------------------------------------------------------ one word */
fn lex_get(w: &str) -> Option<String> { lex().get(w).cloned() }
/// a known word or one built from a known word (depth-limited)
fn known(w: &str, depth: u8) -> Option<String> {
    if let Some(p) = lex_get(w) { return Some(p); }
    if depth == 0 || w.chars().count() < 3 { return None; }
    affix(w, depth - 1)
}
fn affix(w: &str, depth: u8) -> Option<String> {
    let strip = |suf: &str| w.strip_suffix(suf).filter(|b| b.chars().count() >= 2).map(|b| b.to_string());
    // possessive / contractions
    for (suf, add) in [("'s", "S"), ("s'", ""), ("'ll", "əl"), ("'re", "əɹ"), ("'ve", "v"), ("'d", "d"), ("'m", "m"), ("n't", "ᵊnt")] {
        if let Some(b) = w.strip_suffix(suf).filter(|b| !b.is_empty()) {
            if let Some(p) = known(b, depth).or_else(|| word_ph(b, &b.to_string(), depth)) { return Some(if add == "S" { plural(&p) } else { format!("{p}{add}") }); }
        }
    }
    // suffixes: the base as written, + "e", doubled consonant, y → i
    let bases = |b: &str| { let mut v = vec![b.to_string(), format!("{b}e")]; let c: Vec<char> = b.chars().collect(); if c.len() > 2 && c[c.len() - 1] == c[c.len() - 2] { v.push(c[..c.len() - 1].iter().collect()); } if b.ends_with('i') { v.push(format!("{}y", &b[..b.len() - 1])); } v };
    let try_suf = |suf: &str, f: &dyn Fn(&str) -> String| -> Option<String> { let b = strip(suf)?; bases(&b).into_iter().find_map(|x| known(&x, depth)).map(|p| f(&p)) };
    if let Some(p) = strip("ies").and_then(|b| known(&format!("{b}y"), depth)) { return Some(format!("{p}z")); }
    if let Some(p) = strip("ied").and_then(|b| known(&format!("{b}y"), depth)) { return Some(format!("{p}d")); }
    for (suf, f) in [
        ("ings", &(|p: &str| format!("{p}ɪŋz")) as &dyn Fn(&str) -> String), ("ing", &|p: &str| format!("{p}ɪŋ")), ("ers", &|p: &str| format!("{p}əɹz")),
        ("er", &|p: &str| format!("{p}əɹ")), ("est", &|p: &str| format!("{p}ᵻst")), ("ed", &|p: &str| past(p)), ("es", &|p: &str| plural(p)), ("s", &|p: &str| plural(p)),
        ("ly", &|p: &str| format!("{p}li")), ("ness", &|p: &str| format!("{p}nəs")), ("ment", &|p: &str| format!("{p}mᵊnt")), ("ments", &|p: &str| format!("{p}mᵊnts")),
        ("ful", &|p: &str| format!("{p}fᵊl")), ("less", &|p: &str| format!("{p}ləs")), ("able", &|p: &str| format!("{p}əbᵊl")), ("ish", &|p: &str| format!("{p}ɪʃ")),
        ("d", &|p: &str| past(p)),
    ] { if let Some(p) = try_suf(suf, f) { return Some(p); } }
    // prefixes
    for (pre, ph) in [("un", "ˌʌn"), ("re", "ɹˌi"), ("pre", "pɹˌi"), ("dis", "dˌɪs"), ("mis", "mˌɪs"), ("non", "nˌɑn"), ("over", "ˌOvəɹ"), ("under", "ˌʌndəɹ"),
        ("out", "ˌWt"), ("sub", "sˌʌb"), ("super", "sˌupəɹ"), ("anti", "ˌæntI"), ("inter", "ˌɪntəɹ"), ("multi", "mˌʌlti"), ("semi", "sˌɛmi"), ("self", "sˌɛlf"), ("co", "kˌO"), ("e", "ˌi")] {
        if let Some(rest) = w.strip_prefix(pre).filter(|r| r.chars().count() >= 3) { if let Some(p) = known(rest, depth) { return Some(format!("{ph}{p}")); } }
    }
    // two known words glued together ("youknow", "forshortcuts") — longest first part that leaves a known word
    let cs: Vec<char> = w.chars().collect();
    if cs.len() >= 5 {
        for i in (2..=cs.len() - 2).rev() {
            let a: String = cs[..i].iter().collect(); let b: String = cs[i..].iter().collect();
            if a.chars().count() < 2 || b.chars().count() < 2 { continue; }
            if let (Some(pa), Some(pb)) = (lex_get(&a), known(&b, depth.min(1))) { return Some(format!("{pa}{}", demote(&pb))); }
        }
    }
    None
}

/// Wiktionary IPA ("/ˈʃoɹtˌkʌt/") → misaki symbols
pub fn ipa_to_misaki(ipa: &str) -> Option<String> {
    let first = ipa.split([',', ';']).next()?.trim();
    let mut s: String = first.trim_matches(|c| c == '/' || c == '[' || c == ']').to_string();
    // optional sounds "(ɹ)" are left out; syllable dots, ties and ties-bars go
    while let (Some(a), Some(b)) = (s.find('('), s.find(')')) { if b > a { s.replace_range(a..=b, ""); } else { break; } }
    for (a, b) in [("t͡ʃ", "ʧ"), ("d͡ʒ", "ʤ"), ("tʃ", "ʧ"), ("dʒ", "ʤ"), ("oɹ", "ɔɹ"), ("oːɹ", "ɔɹ"), ("eɪ", "A"), ("aɪ", "I"), ("aʊ", "W"), ("ɔɪ", "Y"), ("oʊ", "O"), ("əʊ", "O"),
        ("ɛə", "ɛɹ"), ("ɪə", "ɪɹ"), ("ʊə", "ʊɹ"), ("ɝ", "ɜɹ"), ("ɚ", "əɹ"), ("ɫ", "l"), ("r", "ɹ"), ("ɐ", "ə"), ("g", "ɡ"), ("ɒ", "ɑ"), ("ɨ", "ᵻ"),
        ("ʍ", "w"), ("ɘ", "ə"), ("x", "k"), ("e", "ɛ"), ("o", "O"), ("a", "æ"), ("ʉ", "u"), ("ɵ", "O"), ("ɑː", "ɑ"), ("ː", ""), (".", ""), ("‿", ""), ("͡", "")] {
        s = s.replace(a, b);
    }
    // syllabic consonants "n̩" → "ᵊn"; other combining marks go
    let mut out = String::new();
    let cs: Vec<char> = s.chars().collect();
    for (i, c) in cs.iter().enumerate() {
        if ('\u{0300}'..='\u{036f}').contains(c) { continue; }
        if cs.get(i + 1) == Some(&'\u{0329}') { out.push('ᵊ'); }
        out.push(*c);
    }
    let t = toks();
    let out: Vec<char> = out.chars().filter(|c| t.contains(c) && *c != ' ').collect();
    // Wiktionary marks stress before the syllable, misaki right before its vowel
    let mut fixed = String::new();
    let mut pending: Option<char> = None;
    for c in out { if c == 'ˈ' || c == 'ˌ' { pending = Some(c); continue; } if is_vowel(c) { if let Some(m) = pending.take() { fixed.push(m); } } fixed.push(c); }
    (fixed.chars().any(is_vowel)).then_some(fixed)
}

/// last resort: English spelling rules (names, brand words)
fn spell_rules(w: &str) -> String {
    let w: Vec<char> = w.chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>().to_lowercase().chars().collect();
    let s: String = w.iter().collect();
    const RULES: [(&str, &str); 44] = [("tion", "ʃən"), ("sion", "ʒən"), ("ough", "O"), ("augh", "ɔ"), ("eigh", "A"), ("igh", "I"), ("tch", "ʧ"), ("dge", "ʤ"),
        ("ph", "f"), ("sh", "ʃ"), ("ch", "ʧ"), ("th", "θ"), ("wh", "w"), ("ck", "k"), ("ng", "ŋ"), ("qu", "kw"), ("ee", "i"), ("ea", "i"), ("oo", "u"),
        ("ou", "W"), ("ow", "O"), ("oa", "O"), ("ai", "A"), ("ay", "A"), ("oi", "Y"), ("oy", "Y"), ("ie", "i"), ("ey", "i"), ("au", "ɔ"), ("aw", "ɔ"),
        ("ar", "ɑɹ"), ("er", "əɹ"), ("ir", "ɜɹ"), ("ur", "ɜɹ"), ("or", "ɔɹ"), ("kn", "n"), ("wr", "ɹ"), ("gh", "ɡ"), ("ss", "s"), ("ll", "l"), ("tt", "t"), ("pp", "p"), ("ff", "f"), ("mm", "m")];
    let mut out = String::new();
    let mut i = 0;
    let n = w.len();
    // final silent e after a consonant makes the vowel before it long ("kate", "mike")
    let silent_e = n >= 3 && w[n - 1] == 'e' && !"aeiouy".contains(w[n - 2]) && "aeiou".contains(w[n - 3]);
    while i < n {
        if silent_e && i == n - 1 { break; }
        if let Some((a, b)) = RULES.iter().find(|(a, _)| s[i..].starts_with(a)) { out.push_str(b); i += a.len(); continue; }
        let c = w[i];
        let next = w.get(i + 1).copied().unwrap_or(' ');
        let long = silent_e && i == n - 3;
        let p = match c {
            'a' => if long { "A" } else { "æ" }, 'e' => if long { "i" } else { "ɛ" }, 'i' => if long { "I" } else { "ɪ" },
            'o' => if long { "O" } else { "ɑ" }, 'u' => if long { "u" } else { "ʌ" },
            'y' => if i == 0 { "j" } else if i == n - 1 { "i" } else { "ɪ" },
            'c' => if "eiy".contains(next) { "s" } else { "k" }, 'g' => if "eiy".contains(next) && i > 0 { "ʤ" } else { "ɡ" },
            'j' => "ʤ", 'x' => "ks", 'q' => "k", 'r' => "ɹ", 'b' => "b", 'd' => "d", 'f' => "f", 'h' => "h", 'k' => "k", 'l' => "l", 'm' => "m",
            'n' => "n", 'p' => "p", 's' => "s", 't' => "t", 'v' => "v", 'w' => "w", 'z' => "z", _ => "",
        };
        out.push_str(p);
        i += 1;
    }
    // primary stress before the first vowel
    if let Some(k) = out.char_indices().find(|(_, c)| is_vowel(*c)).map(|(k, _)| k) { out.insert(k, 'ˈ'); }
    out
}
fn letters(w: &str) -> String {
    w.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| { let l = c.to_ascii_lowercase().to_string(); if c.is_ascii_digit() { number_text(&l).map(|t| t.split(' ').filter_map(lex_get).collect::<String>()).unwrap_or_default() } else { lex_get(&l).unwrap_or_default() } })
        .collect::<Vec<_>>().iter().enumerate().map(|(i, p)| if i > 0 { demote(p) } else { p.clone() }).collect()
}

/// one written word (as in the text, any case) → phonemes (may contain spaces for "3.5" / "co-op")
fn word_ph(lw: &str, orig: &str, depth: u8) -> Option<String> {
    if let Some(p) = lex_get(lw) { return Some(p); }
    if let Some(t) = number_text(lw) { return Some(t.split(' ').map(|x| lex_get(x).unwrap_or_else(|| spell_rules(x))).collect::<Vec<_>>().join(" ")); }
    if lw.contains(['-', '/']) || (lw.contains('.') && !lw.ends_with('.')) {
        let parts: Vec<String> = lw.split(['-', '/', '.']).filter(|p| !p.is_empty()).map(|p| word_ph(p, p, depth).unwrap_or_default()).filter(|p| !p.is_empty()).collect();
        if !parts.is_empty() { return Some(parts.join(" ")); }
    }
    let lw = lw.trim_end_matches('.');
    if let Some(p) = lex_get(lw) { return Some(p); }
    // all capitals, short: an initialism ("GPU", "NASA" is in the lexicon already)
    let caps = orig.chars().filter(|c| c.is_ascii_alphabetic()).all(|c| c.is_ascii_uppercase()) && orig.chars().filter(|c| c.is_ascii_alphabetic()).count() >= 2;
    if caps && orig.chars().count() <= 5 { return Some(letters(orig)); }
    if let Some(p) = affix(lw, depth) { return Some(p); }
    if let Some(p) = crate::dict::ipa_en(lw).and_then(|i| ipa_to_misaki(&i)) { return Some(p); }
    if orig.chars().count() <= 3 && lw.chars().all(|c| c.is_ascii_alphabetic()) && !lw.chars().any(|c| "aeiouy".contains(c)) { return Some(letters(lw)); }
    let r = spell_rules(lw);
    (!r.is_empty()).then_some(r)
}

/// weak forms inside a sentence (misaki says "ðə", "ə", "tə"; the lexicon has the citation forms)
fn weak(w: &str, next_vowel: bool) -> Option<&'static str> {
    Some(match w { "a" => "ə", "the" => if next_vowel { "ði" } else { "ðə" }, "to" => "tə", "of" => "əv", "and" => "ənd", "an" => "ən", "for" => "fəɹ", _ => return None })
}

pub struct Out { pub sentences: Vec<String>, pub marks: Vec<(usize, usize, f32)> }
/// text → sentences of phonemes (each ≤ ~380 symbols, Kokoro takes at most 510) + per-word weights for karaoke:
/// marks = (char start, char end, weight) in the original text
pub fn phonemize(text: &str) -> Out {
    let cs: Vec<char> = text.chars().collect();
    let mut items: Vec<(usize, usize, String, bool)> = vec![]; // (start, end, word or punctuation, is_word)
    let mut i = 0;
    let word_ch = |c: char| c.is_alphanumeric() || c == '\'' || c == '’';
    while i < cs.len() {
        let c = cs[i];
        if word_ch(c) || (c == '$' && cs.get(i + 1).map_or(false, |x| x.is_ascii_digit())) {
            let st = i; i += 1;
            while i < cs.len() && (word_ch(cs[i]) || ((cs[i] == '-' || cs[i] == '.' || cs[i] == ',' || cs[i] == '/') && cs.get(i + 1).map_or(false, |x| x.is_alphanumeric()) && !(cs[i] == ',' && !cs[i - 1].is_ascii_digit()))) { i += 1; }
            items.push((st, i, cs[st..i].iter().collect(), true));
        } else {
            let p = match c { ',' | ';' | ':' | '.' | '!' | '?' | '…' | '—' | '(' | ')' | '"' | '“' | '”' => Some(c.to_string()), '–' | '-' => Some("—".into()), '&' => Some("&".into()), '%' => Some("%".into()), '+' => Some("+".into()), '=' => Some("=".into()), '@' => Some("@".into()), _ => None };
            if let Some(p) = p { items.push((i, i + 1, p, false)); }
            i += 1;
        }
    }
    let n_words = items.iter().filter(|x| x.3).count();
    let mut sentences = vec![];
    let mut marks = vec![];
    let mut cur = String::new();
    let flush = |cur: &mut String, out: &mut Vec<String>| { let t = cur.trim().to_string(); if t.chars().any(is_vowel) { out.push(t); } cur.clear(); };
    for k in 0..items.len() {
        let (st, en, ref t, is_w) = items[k];
        if is_w {
            let (t, lead): (String, Option<String>) = if let Some(rest) = t.strip_prefix('$') { (rest.to_string(), Some("dollars".into())) } else { (t.clone(), None) };
            let lw = t.to_lowercase().replace('’', "'");
            let next_vowel = items.get(k + 1).map_or(false, |x| x.3 && x.2.to_lowercase().starts_with(['a', 'e', 'i', 'o', 'u']));
            let mut ph = if n_words > 1 { weak(&lw, next_vowel).map(|s| s.to_string()) } else { None }.or_else(|| word_ph(&lw, &t, 2)).unwrap_or_default();
            if let Some(l) = lead { if let Some(d) = lex_get(&l) { ph = format!("{ph} {d}"); } }
            if ph.is_empty() { continue; }
            if !cur.is_empty() && !cur.ends_with(' ') { cur.push(' '); }
            let w = ph.chars().filter(|c| *c != 'ˈ' && *c != 'ˌ' && *c != ' ').count() as f32;
            marks.push((st, en, w.max(1.0)));
            cur.push_str(&ph);
        } else {
            let word = match t.as_str() { "&" => Some("and"), "%" => Some("percent"), "+" => Some("plus"), "=" => Some("equals"), "@" => Some("at"), _ => None };
            if let Some(wd) = word { if let Some(p) = lex_get(wd) { if !cur.is_empty() && !cur.ends_with(' ') { cur.push(' '); } cur.push_str(&p); } continue; }
            let tt = cur.trim_end().to_string(); cur = tt;
            cur.push_str(t);
            cur.push(' ');
            if let Some(m) = marks.last_mut() { if ",;:—".contains(t.as_str()) { m.2 += 2.5; } else if ".!?…".contains(t.as_str()) { m.2 += 4.0; } }
            if ".!?…".contains(t.as_str()) { flush(&mut cur, &mut sentences); }
        }
        // a very long sentence is cut at the next pause / word so the model never gets more than it can take
        if cur.chars().count() > 380 { flush(&mut cur, &mut sentences); }
    }
    flush(&mut cur, &mut sentences);
    let t = toks();
    let sentences = sentences.into_iter().map(|s| s.chars().filter(|c| t.contains(c)).collect::<String>()).filter(|s| s.chars().any(is_vowel)).collect();
    Out { sentences, marks }
}

#[cfg(test)]
mod tests {
    #[test]
    fn numbers() {
        assert_eq!(super::number_text("2026").unwrap(), "twenty twenty six");
        assert_eq!(super::number_text("1,500").unwrap(), "one thousand five hundred");
        assert_eq!(super::number_text("3.5").unwrap(), "three point five");
        assert_eq!(super::number_text("21st").unwrap(), "twenty first");
        assert_eq!(super::number_text("90s").unwrap(), "nineties");
    }
    #[test]
    fn ipa() { assert_eq!(super::ipa_to_misaki("/ˈʃoɹtˌkʌt/").unwrap_or_default(), "ʃˈɔɹtkˌʌt"); }
}
