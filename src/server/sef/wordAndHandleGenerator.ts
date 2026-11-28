import crypto from 'crypto';

export type GeneratorPattern =
  | '3-Char'
  | '4-Letter Word'
  | '5-Letter Word'
  | 'CVCCV'
  | 'CDC'
  | 'Pronounceable'
  | 'Dictionary'
  | 'Custom';

const ALPHA = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const ALPHANUM = ALPHA + DIGITS;
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'y'];
const CORE_VOWELS = ['a', 'e', 'i', 'o', 'u'];
const CONSONANTS = [
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm',
  'n', 'p', 'q', 'r', 's', 't', 'v', 'w', 'x', 'z'
];

// Natural English/Latin/Greek phonetic syllables (algorithmic building blocks)
const ONSETS_SINGLE = [
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm',
  'n', 'p', 'r', 's', 't', 'v', 'w', 'x', 'z'
];
const ONSETS_CLUSTER = [
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr',
  'kl', 'kr', 'pl', 'pr', 'qu', 'sc', 'sh', 'sk', 'sl', 'sm',
  'sn', 'sp', 'st', 'sw', 'th', 'tr', 'tw', 'vr', 'wh', 'wr', 'zh'
];
const NUCLEI_SHORT = ['a', 'e', 'i', 'o', 'u'];
const NUCLEI_DIGRAPH = ['ae', 'ai', 'au', 'ea', 'ee', 'ei', 'eo', 'ia', 'ie', 'io', 'oa', 'oi', 'oo', 'ou'];
const CODAS_SINGLE = [
  'b', 'c', 'd', 'f', 'g', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'x', 'z'
];
const CODAS_CLUSTER = [
  'ch', 'ck', 'ct', 'ft', 'ld', 'lk', 'lm', 'ln', 'lp', 'lt',
  'mp', 'nd', 'ng', 'nk', 'nt', 'pt', 'rd', 'rk', 'rl', 'rm',
  'rn', 'rp', 'rt', 'sh', 'sk', 'sp', 'st', 'th', 'xt'
];

// Compact semantic roots & affixes for short brandable 3-5 letter word synthesis
const ROOTS_2 = [
  'ax', 'ex', 'ox', 'ix', 'ux', 'ar', 'er', 'or', 'ir', 'ur',
  'al', 'el', 'ol', 'il', 'ul', 'an', 'en', 'in', 'on', 'un',
  'ky', 'ny', 'vy', 'zy', 'ka', 'ko', 'ki', 'va', 've', 'vi',
  'vo', 'xa', 'xe', 'xi', 'xo', 'za', 'ze', 'zi', 'zo', 'ra',
  're', 'ri', 'ro', 'sa', 'se', 'si', 'so', 'ta', 'te', 'ti',
  'to', 'la', 'le', 'li', 'lo', 'ma', 'me', 'mi', 'mo', 'na',
  'ne', 'ni', 'no', 'pa', 'pe', 'pi', 'po', 'da', 'de', 'di',
  'do', 'ca', 'ce', 'ci', 'co', 'fa', 'fe', 'fi', 'fo', 'ga',
  'ge', 'gi', 'go', 'ha', 'he', 'hi', 'ho', 'ba', 'be', 'bi', 'bo'
];

const ROOTS_3 = [
  'aer', 'alg', 'alt', 'arc', 'ark', 'ast', 'aur', 'bit', 'bio', 'bot',
  'cad', 'cal', 'cap', 'cor', 'cry', 'cub', 'cyn', 'dat', 'dev', 'dex',
  'dyn', 'ech', 'eco', 'eth', 'exo', 'fen', 'fin', 'fix', 'flu', 'fyn',
  'gal', 'geo', 'hex', 'hol', 'hyd', 'hyp', 'ion', 'iso', 'jet', 'kai',
  'kal', 'kel', 'kin', 'kry', 'kvo', 'lax', 'lex', 'lin', 'log', 'lum',
  'lux', 'lyr', 'mag', 'mar', 'max', 'met', 'mir', 'mod', 'mon', 'myr',
  'nav', 'neb', 'neo', 'net', 'nex', 'nix', 'nor', 'nov', 'nox', 'nyx',
  'oct', 'ody', 'ole', 'omn', 'ony', 'opt', 'orb', 'ori', 'ost', 'oxi',
  'par', 'pax', 'pel', 'pho', 'pix', 'pod', 'pol', 'pro', 'pry', 'pul',
  'pyr', 'qua', 'qub', 'rad', 'ray', 'rex', 'riv', 'ron', 'run', 'rye',
  'sal', 'sap', 'ser', 'sil', 'sol', 'son', 'sor', 'sub', 'sun', 'syl',
  'syn', 'sys', 'tal', 'tek', 'tel', 'ter', 'tor', 'tri', 'ulx', 'uni',
  'val', 'van', 'vec', 'vel', 'ver', 'vex', 'vid', 'vir', 'vit', 'vol',
  'vor', 'vos', 'vox', 'vyr', 'xen', 'xyn', 'zen', 'zep', 'zer', 'zir',
  'zon', 'zor', 'zyr'
];

const SUFFIX_1 = ['a', 'e', 'i', 'o', 'u', 'y', 'x', 'z', 'n', 'r', 's', 'k', 'l', 'm', 't'];
const SUFFIX_2 = [
  'on', 'en', 'in', 'an', 'un', 'is', 'os', 'us', 'as', 'es',
  'or', 'ar', 'er', 'ir', 'ur', 'ax', 'ex', 'ix', 'ox', 'ux',
  'al', 'el', 'il', 'ol', 'ul', 'ic', 'id', 'um', 'ia', 'io',
  'ly', 'fy', 'ra', 're', 'ro', 'ta', 'te', 'va', 've', 'xa', 'za'
];

const RARE_HIGH_VALUE_CHARS = new Set(['x', 'z', 'q', 'k', 'v', 'j', 'y']);
const AWKWARD_BIGRAMS = new Set([
  'qj', 'jq', 'qx', 'xq', 'qz', 'zq', 'vx', 'xv', 'zx', 'xz',
  'jj', 'qq', 'vv', 'ww', 'yy', 'kk', 'hh', 'fq', 'qf', 'pq', 'qp'
]);

function randInt(maxExclusive: number): number {
  return crypto.randomInt(0, maxExclusive);
}

function pick<T>(arr: readonly T[]): T {
  return arr[randInt(arr.length)];
}

export function isValidGitHubHandleSyntax(handle: string): boolean {
  if (!handle || handle.length < 1 || handle.length > 39) return false;
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/.test(handle);
}

export function scoreHandleRarity(handle: string, pattern: GeneratorPattern = 'Custom'): number {
  const clean = handle.toLowerCase();
  const len = clean.length;
  let score = 48;

  // 1. Length scarcity (dominant factor)
  if (len <= 2) score += 50;
  else if (len === 3) score += 44.5;
  else if (len === 4) score += 36.5;
  else if (len === 5) score += 27.5;
  else if (len === 6) score += 19;
  else if (len <= 8) score += 12;
  else score += Math.max(0, 10 - (len - 8) * 1.5);

  // 2. Character purity
  const hasDigits = /\d/.test(clean);
  const hasHyphen = /-/.test(clean);
  if (!hasDigits) score += 4.2;
  if (!hasHyphen) score += 3.3;

  // 3. Pronounceability & vowel/consonant balance
  const vowels = [...clean].filter(c => VOWELS.includes(c)).length;
  const vowelRatio = len > 0 ? vowels / len : 0;
  if (len >= 3 && vowelRatio >= 0.2 && vowelRatio <= 0.6) {
    score += 2.6;
  }

  // 4. Aesthetic bonus for sharp consonants & clean bigrams (no awkward clashes)
  let awkwardCount = 0;
  for (let i = 0; i < clean.length - 1; i++) {
    if (AWKWARD_BIGRAMS.has(clean.slice(i, i + 2))) awkwardCount++;
  }
  score -= awkwardCount * 3.5;

  const uniqueChars = new Set([...clean]).size;
  if (len >= 3 && uniqueChars === len) {
    score += 1.2;
  }
  if ([...clean].some(c => RARE_HIGH_VALUE_CHARS.has(c)) && vowelRatio >= 0.2) {
    score += 0.9;
  }

  // 5. Pattern bonus
  if (pattern === '3-Char' && len === 3) score += 1.4;
  if ((pattern === '4-Letter Word' || pattern === '5-Letter Word' || pattern === 'Dictionary') && !hasDigits && !hasHyphen) {
    score += 1.8;
  }

  return Math.min(99.9, Math.max(10, Number(score.toFixed(1))));
}

function synthesizeWordOfLength(targetLen: number, seed: string): string {
  if (seed.length >= targetLen) {
    return seed.slice(0, targetLen);
  }

  // Try structured root + suffix or phonotactic onset-nucleus-coda assembly
  const strategy = randInt(3);

  if (targetLen === 3) {
    if (seed.length === 2) {
      return seed + (CORE_VOWELS.includes(seed[1]) ? pick(CODAS_SINGLE) : pick(CORE_VOWELS));
    }
    if (seed.length === 1) {
      return CORE_VOWELS.includes(seed)
        ? seed + pick(CODAS_SINGLE) + pick(CORE_VOWELS)
        : seed + pick(CORE_VOWELS) + pick(CODAS_SINGLE);
    }
    if (strategy === 0) return pick(ROOTS_3);
    if (strategy === 1) return pick(ONSETS_SINGLE) + pick(NUCLEI_SHORT) + pick(CODAS_SINGLE);
    return pick(ROOTS_2) + pick(SUFFIX_1);
  }

  if (targetLen === 4) {
    if (strategy === 0) {
      const base = pick(ROOTS_3) + pick(SUFFIX_1);
      return seed ? (seed + base).slice(0, 4) : base;
    }
    if (strategy === 1) {
      const base = pick(ROOTS_2) + pick(ROOTS_2);
      return seed ? (seed + base).slice(0, 4) : base;
    }
    // Phonotactic: C V C V or C V V C or CC V C
    const shape = randInt(3);
    let w = '';
    if (shape === 0) {
      w = pick(ONSETS_SINGLE) + pick(NUCLEI_SHORT) + pick(CODAS_SINGLE) + pick(CORE_VOWELS);
    } else if (shape === 1) {
      w = pick(ONSETS_SINGLE) + pick(NUCLEI_DIGRAPH) + pick(CODAS_SINGLE);
    } else {
      w = pick(ONSETS_CLUSTER) + pick(NUCLEI_SHORT) + pick(CODAS_SINGLE);
    }
    return seed ? (seed + w).slice(0, 4) : w;
  }

  if (targetLen === 5) {
    if (strategy === 0) {
      const base = pick(ROOTS_3) + pick(SUFFIX_2);
      return seed ? (seed + base).slice(0, 5) : base;
    }
    if (strategy === 1) {
      // CVCVC or CVCCV
      const w =
        randInt(2) === 0
          ? pick(ONSETS_SINGLE) + pick(NUCLEI_SHORT) + pick(CONSONANTS) + pick(NUCLEI_SHORT) + pick(CODAS_SINGLE)
          : pick(ONSETS_SINGLE) + pick(NUCLEI_SHORT) + pick(CODAS_CLUSTER) + pick(CORE_VOWELS);
      return seed ? (seed + w).slice(0, 5) : w;
    }
    const w = pick(ONSETS_CLUSTER) + pick(NUCLEI_SHORT) + pick(CODAS_SINGLE) + pick(CORE_VOWELS);
    return seed ? (seed + w).slice(0, 5) : w;
  }

  // Generic phonotactic word for lengths >= 6
  let out = seed;
  let wantVowel = out.length > 0 && !CORE_VOWELS.includes(out[out.length - 1]);
  while (out.length < targetLen) {
    if (wantVowel) {
      out += targetLen - out.length >= 3 && randInt(3) === 0 ? pick(NUCLEI_DIGRAPH) : pick(NUCLEI_SHORT);
    } else {
      out += targetLen - out.length >= 2 && randInt(3) === 0 ? pick(ONSETS_CLUSTER) : pick(ONSETS_SINGLE);
    }
    wantVowel = !wantVowel;
  }
  return out.slice(0, targetLen);
}

/**
 * Generates up to thousands of unique, valid, rare usernames/words per call.
 * Supports exhaustive combinatorial 3-char enumeration + high-throughput phonotactic 4/5-letter word generation.
 */
export function synthesizeUniqueBatch(params: {
  pattern: GeneratorPattern;
  minLength: number;
  maxLength: number;
  minRarity: number;
  count: number;
  seedPrefix: string;
  existingHandles: Set<string>;
  includeAlphanumeric3Char?: boolean;
}): Array<{ handle: string; length: number; rarityScore: number }> {
  const { pattern, minLength, maxLength, minRarity, count, seedPrefix, existingHandles } = params;
  const results: Array<{ handle: string; length: number; rarityScore: number }> = [];
  const seed = seedPrefix.toLowerCase().replace(/[^a-z0-9-]/g, '');

  const tryAccept = (raw: string): boolean => {
    const candidate = raw.toLowerCase();
    if (candidate.length < minLength || candidate.length > maxLength) return false;
    if (!isValidGitHubHandleSyntax(candidate)) return false;
    if (existingHandles.has(candidate)) return false;
    const rarity = scoreHandleRarity(candidate, pattern);
    if (rarity < minRarity) return false;
    existingHandles.add(candidate);
    results.push({ handle: candidate, length: candidate.length, rarityScore: rarity });
    return true;
  };

  // Fast combinatorial path for large 3-Char batches (can generate all 17,576 alpha or 46,656 alnum systematically)
  if (pattern === '3-Char' && minLength <= 3 && maxLength >= 3) {
    const charset = params.includeAlphanumeric3Char ? ALPHANUM : ALPHA;
    const n = charset.length;
    const totalSpace = n * n * n;
    // Coprime stride permutation over the entire 3-char space so thousands are unique with O(1) collision!
    let idx = randInt(totalSpace);
    const stride = 7919; // prime coprime to 26^3 (17576) and 36^3 (46656)
    let scanned = 0;

    // First favor CVC & clean alpha words if requested
    while (results.length < count && scanned < totalSpace) {
      const c1 = charset[Math.floor(idx / (n * n)) % n];
      const c2 = charset[Math.floor(idx / n) % n];
      const c3 = charset[idx % n];
      idx = (idx + stride) % totalSpace;
      scanned++;

      const raw = seed ? `${seed}${c2}${c3}`.slice(0, 3) : `${c1}${c2}${c3}`;
      if (seed && raw.length < 3) continue;
      if (seed && !raw.startsWith(seed.slice(0, 2))) continue;
      tryAccept(raw);
    }
    if (results.length >= count) return results;
  }

  // Deterministic/randomized combinatorial + phonotactic sweep for 4/5-letter words & general rare handles
  const maxAttempts = Math.min(250_000, Math.max(count * 35, 10_000));
  let attempts = 0;

  while (results.length < count && attempts < maxAttempts) {
    attempts++;
    const targetLen =
      pattern === '4-Letter Word'
        ? 4
        : pattern === '5-Letter Word'
          ? 5
          : minLength === maxLength
            ? minLength
            : minLength + randInt(maxLength - minLength + 1);

    let candidate = '';

    if (pattern === '3-Char') {
      const a = seed ? seed[0] : pick(ALPHA.split(''));
      const b = randInt(4) === 0 ? pick(DIGITS.split('')) : pick(ALPHA.split(''));
      const c = pick(ALPHA.split(''));
      candidate = `${a}${b}${c}`.slice(0, Math.max(3, targetLen));
    } else if (pattern === '4-Letter Word' || pattern === '5-Letter Word' || pattern === 'Dictionary') {
      candidate = synthesizeWordOfLength(targetLen, seed);
    } else if (pattern === 'CVCCV') {
      const base =
        pick(CONSONANTS) +
        pick(CORE_VOWELS) +
        pick(CONSONANTS) +
        pick(CONSONANTS) +
        pick(CORE_VOWELS) +
        (targetLen > 5 ? pick(CODAS_SINGLE) + pick(CORE_VOWELS) : '');
      candidate = (seed + base).slice(0, targetLen);
    } else if (pattern === 'CDC') {
      const base =
        pick(CONSONANTS) +
        pick(DIGITS.split('')) +
        pick(CONSONANTS) +
        (targetLen > 3 ? pick(CORE_VOWELS) : '') +
        (targetLen > 4 ? pick(CONSONANTS) : '') +
        (targetLen > 5 ? pick(CORE_VOWELS) : '');
      candidate = (seed + base).slice(0, targetLen);
    } else if (pattern === 'Pronounceable') {
      candidate = synthesizeWordOfLength(targetLen, seed);
    } else {
      let s = seed;
      while (s.length < targetLen) {
        s += ALPHANUM[randInt(ALPHANUM.length)];
      }
      candidate = s.slice(0, targetLen);
    }

    tryAccept(candidate);
  }

  return results;
}
