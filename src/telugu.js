// Telugu text helpers: transliteration, normalisation, number words and fuzzy name matching.
// Speech-to-text gives Telugu script ("రమేష్"), people type romanised Telugu ("Ramesh"),
// and shopkeepers mix in English and Hindi. Everything is reduced to one comparable
// romanised form so the same word matches however it arrived.

const INDEPENDENT_VOWELS = {
  'అ': 'a', 'ఆ': 'aa', 'ఇ': 'i', 'ఈ': 'ee', 'ఉ': 'u', 'ఊ': 'oo', 'ఋ': 'ru',
  'ఎ': 'e', 'ఏ': 'e', 'ఐ': 'ai', 'ఒ': 'o', 'ఓ': 'o', 'ఔ': 'au',
};

const CONSONANTS = {
  'క': 'k', 'ఖ': 'kh', 'గ': 'g', 'ఘ': 'gh', 'ఙ': 'n',
  'చ': 'ch', 'ఛ': 'chh', 'జ': 'j', 'ఝ': 'jh', 'ఞ': 'n',
  'ట': 't', 'ఠ': 'th', 'డ': 'd', 'ఢ': 'dh', 'ణ': 'n',
  'త': 't', 'థ': 'th', 'ద': 'd', 'ధ': 'dh', 'న': 'n',
  'ప': 'p', 'ఫ': 'ph', 'బ': 'b', 'భ': 'bh', 'మ': 'm',
  'య': 'y', 'ర': 'r', 'ఱ': 'r', 'ల': 'l', 'ళ': 'l', 'వ': 'v',
  'శ': 'sh', 'ష': 'sh', 'స': 's', 'హ': 'h',
};

const VOWEL_SIGNS = {
  'ా': 'aa', 'ి': 'i', 'ీ': 'ee', 'ు': 'u', 'ూ': 'oo', 'ృ': 'ru',
  'ె': 'e', 'ే': 'e', 'ై': 'ai', 'ొ': 'o', 'ో': 'o', 'ౌ': 'au',
};

const VIRAMA = '్';
const ANUSVARA = 'ం';
const VISARGA = 'ః';
const LABIALS = new Set(['ప', 'ఫ', 'బ', 'భ', 'మ', 'వ']);

/** Convert Telugu script to a simple Latin spelling. Latin input passes through unchanged. */
function transliterate(text) {
  let out = '';
  const chars = Array.from(String(text || ''));
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];
    if (CONSONANTS[ch]) {
      out += CONSONANTS[ch];
      if (next === VIRAMA) { i++; continue; }
      if (VOWEL_SIGNS[next]) { out += VOWEL_SIGNS[next]; i++; continue; }
      out += 'a';
    } else if (INDEPENDENT_VOWELS[ch]) {
      out += INDEPENDENT_VOWELS[ch];
    } else if (ch === ANUSVARA) {
      // "ం" sounds like m before lip sounds and at the end, like n elsewhere (రెండు = rendu).
      out += (!next || LABIALS.has(next) || !CONSONANTS[next]) ? 'm' : 'n';
    } else if (ch === VISARGA) {
      out += 'h';
    } else if (ch >= '౦' && ch <= '౯') {
      out += String(ch.charCodeAt(0) - '౦'.charCodeAt(0));
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Reduce a word to a loose phonetic key so spelling and accent differences disappear:
 * "ఇచ్చాడు", "icchadu", "ichadu" and "ichhaadu" all become "icadu".
 */
function norm(word) {
  return transliterate(word)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/chh/g, 'c')
    .replace(/ch/g, 'c')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/ph/g, 'p')
    .replace(/jh/g, 'j')
    .replace(/aa/g, 'a')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/([a-z])\1+/g, '$1'); // collapse doubled letters, never digits (100 stays 100)
}

/** Split a sentence into tokens, keeping the original text for display. */
function tokenize(text) {
  const cleaned = String(text || '')
    .replace(/(\d),(\d)/g, '$1$2') // 1,250 -> 1250
    .replace(/₹\s*/g, '₹ ')
    .replace(/(\d)([^\d\s.,])/g, '$1 $2') // 120rupees -> 120 rupees
    .replace(/([^\d\s₹])(\d)/g, '$1 $2');
  return cleaned
    .split(/[\s,.!?;:()"'“”‘’\-]+/)
    .filter(Boolean)
    .map((raw) => ({ raw, n: norm(raw) }));
}

// ---------- Numbers ----------
// Telugu, romanised Telugu and English number words, all keyed by their normalised form.
// Spellings are written naturally here and normalised once at load time.
const UNIT_SPELLINGS = {
  // Fractions, as quantities are said at the counter: "అర కిలో", "పావు కిలో".
  0.25: ['pavu', 'paavu', 'పావు', 'quarter', 'paav'],
  0.5: ['ara', 'అర', 'half', 'aadha', 'adha'],
  0.75: ['muppavu', 'ముప్పావు', 'threequarter'],
  1: ['okati', 'oka', 'one', 'ek', 'ఒకటి', 'ఒక'],
  2: ['rendu', 'two', 'do', 'రెండు'],
  3: ['moodu', 'three', 'teen', 'మూడు'],
  4: ['naalugu', 'four', 'chaar', 'నాలుగు'],
  5: ['aidu', 'five', 'paanch', 'ఐదు'],
  6: ['aaru', 'six', 'ఆరు'],
  7: ['edu', 'seven', 'ఏడు'],
  8: ['enimidi', 'eight', 'ఎనిమిది'],
  9: ['tommidi', 'nine', 'తొమ్మిది'],
  10: ['padi', 'ten', 'das', 'పది'],
  11: ['padakondu', 'eleven', 'పదకొండు'],
  12: ['pannendu', 'twelve', 'పన్నెండు'],
  13: ['padamoodu', 'thirteen', 'పదమూడు'],
  14: ['padnaalugu', 'fourteen', 'పద్నాలుగు'],
  15: ['padihenu', 'fifteen', 'పదిహేను'],
  16: ['padahaaru', 'sixteen', 'పదహారు'],
  17: ['padihedu', 'seventeen', 'పదిహేడు'],
  18: ['paddenimidi', 'eighteen', 'పద్దెనిమిది'],
  19: ['pandommidi', 'nineteen', 'పందొమ్మిది'],
  20: ['iravai', 'twenty', 'bees', 'ఇరవై'],
  30: ['muppai', 'thirty', 'ముప్పై', 'ముప్పయి'],
  40: ['nalabhai', 'forty', 'నలభై', 'నలబై'],
  50: ['yaabhai', 'fifty', 'యాభై', 'యాబై'],
  60: ['aravai', 'sixty', 'అరవై'],
  70: ['debbhai', 'seventy', 'డెబ్భై', 'డెబ్బై'],
  80: ['enabhai', 'eighty', 'ఎనభై', 'ఎనబై'],
  90: ['tombhai', 'ninety', 'తొంభై', 'తొంబై'],
};
const UNIT_WORDS = {};
for (const [value, spellings] of Object.entries(UNIT_SPELLINGS)) {
  for (const s of spellings) UNIT_WORDS[norm(s)] = Number(value);
}
const HUNDRED_WORDS = new Set(
  ['vanda', 'vandalu', 'vandala', 'nooru', 'noota', 'hundred', 'hundreds', 'sau', 'వంద', 'వందలు', 'వందల', 'నూరు', 'నూట'].map(norm),
);
const THOUSAND_WORDS = new Set(
  ['veyyi', 'velu', 'vela', 'thousand', 'hazaar', 'వెయ్యి', 'వేలు', 'వేల'].map(norm),
);

function numberValue(token) {
  if (/^\d+(\.\d+)?$/.test(token.n)) return { kind: 'digits', value: Number(token.n) };
  if (UNIT_WORDS[token.n] !== undefined) return { kind: 'unit', value: UNIT_WORDS[token.n] };
  if (HUNDRED_WORDS.has(token.n)) return { kind: 'hundred' };
  if (THOUSAND_WORDS.has(token.n)) return { kind: 'thousand' };
  return null;
}

/**
 * Find every number in the token list, including multi-word ones such as
 * "nuta iravai" (120), "rendu vandala yabai" (250) or "hundred iravai" (120).
 * Returns [{ value, start, end }] where end is exclusive.
 */
function findNumbers(tokens) {
  const found = [];
  let i = 0;
  while (i < tokens.length) {
    const first = numberValue(tokens[i]);
    if (!first) { i++; continue; }
    if (first.kind === 'digits') {
      found.push({ value: first.value, start: i, end: i + 1 });
      i++;
      continue;
    }
    let total = 0;
    let current = 0;
    const start = i;
    while (i < tokens.length) {
      const nv = numberValue(tokens[i]);
      if (!nv || nv.kind === 'digits') break;
      // "one twenty" / "two fifty" is how prices are often said: 1 then 20 means 120.
      if (nv.kind === 'unit' && current >= 1 && current <= 9 && nv.value >= 10 && i > start) {
        current = current * 100 + nv.value;
      } else if (nv.kind === 'unit') current += nv.value;
      else if (nv.kind === 'hundred') current = (current || 1) * 100;
      else if (nv.kind === 'thousand') { total += (current || 1) * 1000; current = 0; }
      i++;
    }
    found.push({ value: total + current, start, end: i });
  }
  return found;
}

// ---------- Fuzzy name matching ----------
function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Name key: normalised, without honorifics and a trailing helper vowel ("Rameshu garu" -> "rames"). */
function nameKey(name) {
  return String(name || '')
    .split(/\s+/)
    .map(norm)
    .filter((w) => w && !['garu', 'gari', 'anna', 'aka', 'amma', 'babu', 'ji', 'sir'].includes(w))
    .map((w) => (w.length > 4 ? w.replace(/[au]$/, '') : w))
    .join(' ');
}

/** True when two name keys are close enough to be the same spoken name. */
function similarNames(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const limit = Math.max(a.length, b.length) >= 7 ? 2 : 1;
  return levenshtein(a, b) <= limit;
}

module.exports = {
  transliterate,
  norm,
  tokenize,
  findNumbers,
  numberValue,
  levenshtein,
  nameKey,
  similarNames,
};
