export const SURAH_NAMES: Record<number, [string, string]> = {
  1: ["Al-Fatiha", "الفاتحة"],
  2: ["Al-Baqarah", "البقرة"],
  3: ["Al-Imran", "آل عمران"],
  4: ["An-Nisa", "النساء"],
  5: ["Al-Maidah", "المائدة"],
  6: ["Al-Anam", "الأنعام"],
  7: ["Al-Araf", "الأعراف"],
  8: ["Al-Anfal", "الأنفال"],
  9: ["At-Tawbah", "التوبة"],
  10: ["Yunus", "يونس"],
  11: ["Hud", "هود"],
  12: ["Yusuf", "يوسف"],
  13: ["Ar-Rad", "الرعد"],
  14: ["Ibrahim", "إبراهيم"],
  15: ["Al-Hijr", "الحجر"],
  16: ["An-Nahl", "النحل"],
  17: ["Al-Isra", "الإسراء"],
  18: ["Al-Kahf", "الكهف"],
  19: ["Maryam", "مريم"],
  20: ["Ta-Ha", "طه"],
  21: ["Al-Anbiya", "الأنبياء"],
  22: ["Al-Hajj", "الحج"],
  23: ["Al-Muminun", "المؤمنون"],
  24: ["An-Nur", "النور"],
  25: ["Al-Furqan", "الفرقان"],
  26: ["Ash-Shuara", "الشعراء"],
  27: ["An-Naml", "النمل"],
  28: ["Al-Qasas", "القصص"],
  29: ["Al-Ankabut", "العنكبوت"],
  30: ["Ar-Rum", "الروم"],
  31: ["Luqman", "لقمان"],
  32: ["As-Sajdah", "السجدة"],
  33: ["Al-Ahzab", "الأحزاب"],
  34: ["Saba", "سبأ"],
  35: ["Fatir", "فاطر"],
  36: ["Ya-Sin", "يس"],
  37: ["As-Saffat", "الصافات"],
  38: ["Sad", "ص"],
  39: ["Az-Zumar", "الزمر"],
  40: ["Ghafir", "غافر"],
  41: ["Fussilat", "فصلت"],
  42: ["Ash-Shura", "الشورى"],
  43: ["Az-Zukhruf", "الزخرف"],
  44: ["Ad-Dukhan", "الدخان"],
  45: ["Al-Jathiyah", "الجاثية"],
  46: ["Al-Ahqaf", "الأحقاف"],
  47: ["Muhammad", "محمد"],
  48: ["Al-Fath", "الفتح"],
  49: ["Al-Hujurat", "الحجرات"],
  50: ["Qaf", "ق"],
  51: ["Adh-Dhariyat", "الذاريات"],
  52: ["At-Tur", "الطور"],
  53: ["An-Najm", "النجم"],
  54: ["Al-Qamar", "القمر"],
  55: ["Ar-Rahman", "الرحمن"],
  56: ["Al-Waqiah", "الواقعة"],
  57: ["Al-Hadid", "الحديد"],
  58: ["Al-Mujadila", "المجادلة"],
  59: ["Al-Hashr", "الحشر"],
  60: ["Al-Mumtahanah", "الممتحنة"],
  61: ["As-Saf", "الصف"],
  62: ["Al-Jumuah", "الجمعة"],
  63: ["Al-Munafiqun", "المنافقون"],
  64: ["At-Taghabun", "التغابن"],
  65: ["At-Talaq", "الطلاق"],
  66: ["At-Tahrim", "التحريم"],
  67: ["Al-Mulk", "الملك"],
  68: ["Al-Qalam", "القلم"],
  69: ["Al-Haqqah", "الحاقة"],
  70: ["Al-Maarij", "المعارج"],
  71: ["Nuh", "نوح"],
  72: ["Al-Jinn", "الجن"],
  73: ["Al-Muzzammil", "المزمل"],
  74: ["Al-Muddaththir", "المدثر"],
  75: ["Al-Qiyamah", "القيامة"],
  76: ["Al-Insan", "الإنسان"],
  77: ["Al-Mursalat", "المرسلات"],
  78: ["An-Naba", "النبأ"],
  79: ["An-Naziat", "النازعات"],
  80: ["Abasa", "عبس"],
  81: ["At-Takwir", "التكوير"],
  82: ["Al-Infitar", "الانفطار"],
  83: ["Al-Mutaffifin", "المطففين"],
  84: ["Al-Inshiqaq", "الانشقاق"],
  85: ["Al-Buruj", "البروج"],
  86: ["At-Tariq", "الطارق"],
  87: ["Al-Ala", "الأعلى"],
  88: ["Al-Ghashiyah", "الغاشية"],
  89: ["Al-Fajr", "الفجر"],
  90: ["Al-Balad", "البلد"],
  91: ["Ash-Shams", "الشمس"],
  92: ["Al-Layl", "الليل"],
  93: ["Ad-Duha", "الضحى"],
  94: ["Ash-Sharh", "الشرح"],
  95: ["At-Tin", "التين"],
  96: ["Al-Alaq", "العلق"],
  97: ["Al-Qadr", "القدر"],
  98: ["Al-Bayyinah", "البينة"],
  99: ["Az-Zalzalah", "الزلزلة"],
  100: ["Al-Adiyat", "العاديات"],
  101: ["Al-Qariah", "القارعة"],
  102: ["At-Takathur", "التكاثر"],
  103: ["Al-Asr", "العصر"],
  104: ["Al-Humazah", "الهمزة"],
  105: ["Al-Fil", "الفيل"],
  106: ["Quraysh", "قريش"],
  107: ["Al-Maun", "الماعون"],
  108: ["Al-Kawthar", "الكوثر"],
  109: ["Al-Kafirun", "الكافرون"],
  110: ["An-Nasr", "النصر"],
  111: ["Al-Masad", "المسد"],
  112: ["Al-Ikhlas", "الإخلاص"],
  113: ["Al-Falaq", "الفلق"],
  114: ["An-Nas", "الناس"],
};

export function getSurahName(surahNum: number): [string, string] {
  return SURAH_NAMES[surahNum] ?? [`Surah ${surahNum}`, `سورة ${surahNum}`];
}

// Strips the transliteration prefixes ("Al-", "An-", "Ash-", "Ar-", …),
// separated by either a hyphen or a space, and any non-letter characters so
// "kahf", "rad", and "Al Kahf" all normalize the same as "Al-Kahf"/"Ar-Rad".
function normalizeSurahName(name: string, stripArticle = true): string {
  const lowered = name.toLowerCase();
  const withoutArticle = stripArticle
    ? lowered.replace(/^(adh|ath|ash|al|an|as|at|ad|az|ar)[-\s]/, "")
    : lowered;
  return withoutArticle.replace(/[^a-z]/g, "");
}

// Script-agnostic normalizer for the Arabic name, any localized name, and the
// non-English side of query matching: lowercase (locale-aware, so Turkish's
// dotted/dotless I lowercases correctly) and keep only Unicode letters — NOT
// `[a-z]`, which would silently discard Cyrillic/Arabic/accented text and is
// why non-English matching didn't work at all before this existed. No
// transliteration-prefix stripping here; translated/localized names don't
// carry an "Al-"-style prefix to strip.
function normalizeGeneric(text: string): string {
  return text.toLocaleLowerCase().replace(/[^\p{L}]/gu, "");
}

const MIN_QUERY_LENGTH = 2;

/**
 * Matches a search query against every surah's English name, Arabic name,
 * and (if provided) localized name — as a prefix, not just a full exact
 * match, so "ba" lists Al-Baqarah/Al-Balad/Al-Bayyinah, and "Bakara" (Turkish)
 * or "Пещера" (Russian, "the cave") match Al-Kahf when `localizedNames` (see
 * lib/quran/chapters.ts) is passed. Returns surah numbers in ascending order.
 */
export function matchSurahsByQuery(query: string, localizedNames?: Map<number, string>): number[] {
  const genericQuery = normalizeGeneric(query);
  if (genericQuery.length < MIN_QUERY_LENGTH) {
    // Below the general prefix-matching minimum, only allow an exact hit
    // against a surah's canonical Arabic name — two surahs (Sad "ص", Qaf "ق")
    // have single-character canonical Arabic names, which the two-character
    // minimum would otherwise make permanently unsearchable by their own name.
    const exactSingleCharMatch = Object.entries(SURAH_NAMES).find(
      ([, [, arabicName]]) =>
        genericQuery.length > 0 && normalizeGeneric(arabicName) === genericQuery
    );
    return exactSingleCharMatch ? [parseInt(exactSingleCharMatch[0], 10)] : [];
  }
  // Empty when the query is pure non-Latin script (e.g. Arabic/Cyrillic) —
  // skip the English-side check entirely rather than let an empty prefix
  // match every surah.
  const englishQuery = normalizeSurahName(query);
  const englishQueryLetters = normalizeSurahName(query, false);
  // Keep queries like "ad", "at", "adh", "adh-" and "adhdhariyat" matching
  // after Adh-/Ath- joined the stripped articles.
  const preserveAdhAth =
    englishQueryLetters.startsWith("ad") || englishQueryLetters.startsWith("at");

  const matches: number[] = [];
  for (const [numStr, [englishName, arabicName]] of Object.entries(SURAH_NAMES)) {
    const num = parseInt(numStr, 10);
    const normalizedEnglishName = normalizeSurahName(englishName);
    const englishHit =
      (englishQuery.length > 0 && normalizedEnglishName.startsWith(englishQuery)) ||
      (preserveAdhAth && normalizeSurahName(englishName, false).startsWith(englishQueryLetters));
    const arabicHit = normalizeGeneric(arabicName).startsWith(genericQuery);
    const localizedName = localizedNames?.get(num);
    const localizedHit =
      !!localizedName && normalizeGeneric(localizedName).startsWith(genericQuery);

    if (englishHit || arabicHit || localizedHit) matches.push(num);
  }
  return matches;
}

/**
 * True if `query` exactly equals (not just prefixes) the English, Arabic, or
 * localized name of at least one of `matchedNumbers` — the "kahf" / "Al-Fatiha"
 * case where the user's intent is unambiguous, vs. a short prefix like "sa"
 * that merely starts several names and shouldn't suppress verse search.
 */
export function isExactSurahNameMatch(
  query: string,
  matchedNumbers: number[],
  localizedNames?: Map<number, string>
): boolean {
  const genericQuery = normalizeGeneric(query);
  const englishQuery = normalizeSurahName(query);
  const englishQueryLetters = normalizeSurahName(query, false);
  // Keep "adhdhariyat" an exact match while "adh" and "adh-" stay partial.
  const preserveAdhAth =
    englishQueryLetters.startsWith("adh") || englishQueryLetters.startsWith("ath");

  return matchedNumbers.some((num) => {
    const [englishName, arabicName] = SURAH_NAMES[num] ?? ["", ""];
    const localizedName = localizedNames?.get(num);
    return (
      (englishQuery.length > 0 && normalizeSurahName(englishName) === englishQuery) ||
      (preserveAdhAth && normalizeSurahName(englishName, false) === englishQueryLetters) ||
      normalizeGeneric(arabicName) === genericQuery ||
      (!!localizedName && normalizeGeneric(localizedName) === genericQuery)
    );
  });
}
