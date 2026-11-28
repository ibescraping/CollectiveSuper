import type { GeneratorPattern } from './wordAndHandleGenerator.ts';

export type ValuationTier = 'Mythic' | 'Ultra-Rare' | 'Premium' | 'Notable' | 'Standard';

export interface WebIntelligenceSignals {
  fetchedAt: string;
  sourcesSucceeded: number;
  sourcesTotal: number;
  githubRepoCount: number | null;
  githubTopRepoStars: number | null;
  githubUserVariants: number | null;
  npmExactExists: boolean | null;
  npmTotalResults: number | null;
  pypiExactExists: boolean | null;
  cratesTotal: number | null;
  cratesTopDownloads: number | null;
  rubygemsExactExists: boolean | null;
  rubygemsDownloads: number | null;
  domainTaken: {
    com: boolean | null;
    ai: boolean | null;
    io: boolean | null;
    dev: boolean | null;
    org: boolean | null;
  };
  stackoverflowTagCount: number | null;
  huggingfaceMatches: number | null;
  huggingfaceTopLikes: number | null;
  wikidataEntityCount: number | null;
  isWikipediaTopic: boolean | null;
  wikipediaDescription: string | null;
  isDictionaryWord: boolean | null;
  wiktionaryPosList: string[];
  hnStoryMentions: number | null;
  sourceDiagnostics: Record<string, string>;
}

export interface ValuationFactorBreakdown {
  factor: string;
  impact: string;
  multiplier: number;
  detail: string;
}

export interface HandleValuationReport {
  handle: string;
  smartRarityScore: number;
  estimatedWorthUsd: number;
  worthRangeUsd: { min: number; max: number };
  tier: ValuationTier;
  confidencePct: number;
  baseScarcityScore: number;
  webDemandScore: number;
  lexicalBrandScore: number;
  factors: ValuationFactorBreakdown[];
  webSignals: WebIntelligenceSignals;
}

const CORE_VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
const PREMIUM_CONSONANTS = new Set(['k', 'v', 'x', 'z', 'q', 'n', 'r', 's', 't', 'l', 'm']);
const AWKWARD_BIGRAMS = new Set([
  'qj', 'jq', 'qx', 'xq', 'qz', 'zq', 'vx', 'xv', 'zx', 'xz',
  'jj', 'qq', 'vv', 'ww', 'yy', 'kk', 'hh', 'fq', 'qf', 'pq', 'qp'
]);

const USER_AGENT = 'SuperCollective-Username-Studio/2.0 (+intelligence-valuation)';

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs: number = 4200
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...headers
      },
      signal: controller.signal
    });
    let data: any = null;
    if (res.status === 200) {
      data = await res.json().catch(() => null);
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.name === 'AbortError' ? `${timeoutMs}ms timeout` : err?.message || 'network failure'
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveWebSignals(
  handleInput: string,
  githubToken?: string | null
): Promise<WebIntelligenceSignals> {
  const handle = handleInput.trim().toLowerCase();
  const encoded = encodeURIComponent(handle);
  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json'
  };
  if (githubToken) {
    ghHeaders.Authorization = `Bearer ${githubToken}`;
  }

  const [
    ghReposRes,
    ghUsersRes,
    npmExactRes,
    npmSearchRes,
    pypiRes,
    cratesRes,
    gemsRes,
    dnsComRes,
    dnsAiRes,
    dnsIoRes,
    dnsDevRes,
    dnsOrgRes,
    soTagRes,
    hfModelsRes,
    wikiRes,
    wiktRes,
    wikidataRes,
    hnRes
  ] = await Promise.all([
    fetchJsonWithTimeout(`https://api.github.com/search/repositories?q=${encoded}+in:name&per_page=3`, ghHeaders),
    fetchJsonWithTimeout(`https://api.github.com/search/users?q=${encoded}&per_page=1`, ghHeaders),
    fetchJsonWithTimeout(`https://registry.npmjs.org/${encoded}`),
    fetchJsonWithTimeout(`https://registry.npmjs.org/-/v1/search?text=${encoded}&size=3`),
    fetchJsonWithTimeout(`https://pypi.org/pypi/${encoded}/json`),
    fetchJsonWithTimeout(`https://crates.io/api/v1/crates?q=${encoded}&per_page=3`),
    fetchJsonWithTimeout(`https://rubygems.org/api/v1/gems/${encoded}.json`),
    fetchJsonWithTimeout(`https://dns.google/resolve?name=${encoded}.com&type=NS`),
    fetchJsonWithTimeout(`https://dns.google/resolve?name=${encoded}.ai&type=NS`),
    fetchJsonWithTimeout(`https://dns.google/resolve?name=${encoded}.io&type=NS`),
    fetchJsonWithTimeout(`https://dns.google/resolve?name=${encoded}.dev&type=NS`),
    fetchJsonWithTimeout(`https://dns.google/resolve?name=${encoded}.org&type=NS`),
    fetchJsonWithTimeout(`https://api.stackexchange.com/2.3/tags/${encoded}/info?site=stackoverflow`),
    fetchJsonWithTimeout(`https://huggingface.co/api/models?search=${encoded}&limit=5`),
    fetchJsonWithTimeout(`https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`),
    fetchJsonWithTimeout(`https://en.wiktionary.org/api/rest_v1/page/definition/${encoded}`),
    fetchJsonWithTimeout(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&format=json&limit=5`),
    fetchJsonWithTimeout(`https://hn.algolia.com/api/v1/search?query=${encoded}&tags=story&hitsPerPage=1`)
  ]);

  const diag: Record<string, string> = {};
  let succeeded = 0;
  const total = 12;

  // 1. GitHub Ecosystem
  let githubRepoCount: number | null = null;
  let githubTopRepoStars: number | null = null;
  let githubUserVariants: number | null = null;
  if (ghReposRes.status === 200 && ghReposRes.data) {
    githubRepoCount = Number(ghReposRes.data.total_count ?? 0);
    const items = Array.isArray(ghReposRes.data.items) ? ghReposRes.data.items : [];
    githubTopRepoStars = items.reduce((m: number, it: any) => Math.max(m, Number(it?.stargazers_count || 0)), 0);
    if (ghUsersRes.status === 200 && ghUsersRes.data) {
      githubUserVariants = Number(ghUsersRes.data.total_count ?? 0);
    }
    succeeded++;
    diag.github = `HTTP 200 (${githubRepoCount} repos)`;
  } else {
    diag.github = ghReposRes.error || `HTTP ${ghReposRes.status}`;
  }

  // 2. npm Registry
  let npmExactExists: boolean | null = null;
  let npmTotalResults: number | null = null;
  if (npmExactRes.status === 200 || npmExactRes.status === 404 || npmSearchRes.status === 200) {
    npmExactExists = npmExactRes.status === 200 ? true : npmExactRes.status === 404 ? false : null;
    npmTotalResults = npmSearchRes.status === 200 && npmSearchRes.data ? Number(npmSearchRes.data.total ?? 0) : null;
    succeeded++;
    diag.npm = `exact=${npmExactExists ?? 'n/a'}, matches=${npmTotalResults ?? 'n/a'}`;
  } else {
    diag.npm = npmSearchRes.error || `HTTP ${npmSearchRes.status}`;
  }

  // 3. PyPI Package Registry
  let pypiExactExists: boolean | null = null;
  if (pypiRes.status === 200 || pypiRes.status === 404) {
    pypiExactExists = pypiRes.status === 200;
    succeeded++;
    diag.pypi = pypiExactExists ? 'claimed package' : 'unclaimed';
  } else {
    diag.pypi = pypiRes.error || `HTTP ${pypiRes.status}`;
  }

  // 4. crates.io Rust Registry
  let cratesTotal: number | null = null;
  let cratesTopDownloads: number | null = null;
  if (cratesRes.status === 200 && cratesRes.data) {
    cratesTotal = Number(cratesRes.data?.meta?.total ?? 0);
    const crates = Array.isArray(cratesRes.data?.crates) ? cratesRes.data.crates : [];
    cratesTopDownloads = crates.reduce((m: number, c: any) => Math.max(m, Number(c?.downloads || 0)), 0);
    succeeded++;
    diag.crates = `${cratesTotal} crates (${cratesTopDownloads} max dl)`;
  } else {
    diag.crates = cratesRes.error || `HTTP ${cratesRes.status}`;
  }

  // 5. RubyGems Registry
  let rubygemsExactExists: boolean | null = null;
  let rubygemsDownloads: number | null = null;
  if (gemsRes.status === 200 && gemsRes.data) {
    rubygemsExactExists = true;
    rubygemsDownloads = Number(gemsRes.data.downloads ?? 0);
    succeeded++;
    diag.rubygems = `claimed (${rubygemsDownloads.toLocaleString()} dl)`;
  } else if (gemsRes.status === 404) {
    rubygemsExactExists = false;
    succeeded++;
    diag.rubygems = 'unclaimed';
  } else {
    diag.rubygems = gemsRes.error || `HTTP ${gemsRes.status}`;
  }

  // 6. Live Domain TLD Congestion (.com, .ai, .io, .dev, .org via DNS-over-HTTPS)
  const parseDnsTaken = (res: { status: number; data: any }): boolean | null => {
    if (res.status !== 200 || !res.data) return null;
    if (res.data.Status === 3) return false; // NXDOMAIN
    if (res.data.Status === 0) {
      return Array.isArray(res.data.Answer) || Array.isArray(res.data.Authority);
    }
    return null;
  };
  const domainTaken = {
    com: parseDnsTaken(dnsComRes),
    ai: parseDnsTaken(dnsAiRes),
    io: parseDnsTaken(dnsIoRes),
    dev: parseDnsTaken(dnsDevRes),
    org: parseDnsTaken(dnsOrgRes)
  };
  if (domainTaken.com !== null || domainTaken.ai !== null || domainTaken.io !== null || domainTaken.dev !== null || domainTaken.org !== null) {
    succeeded++;
    diag.domains = `.com=${domainTaken.com ? 'taken' : 'open'} .ai=${domainTaken.ai ? 'taken' : 'open'} .io=${domainTaken.io ? 'taken' : 'open'} .dev=${domainTaken.dev ? 'taken' : 'open'}`;
  } else {
    diag.domains = dnsComRes.error || 'DNS probe failed';
  }

  // 7. Stack Overflow Developer Tag Volume
  let stackoverflowTagCount: number | null = null;
  if (soTagRes.status === 200 && soTagRes.data) {
    const items = Array.isArray(soTagRes.data.items) ? soTagRes.data.items : [];
    stackoverflowTagCount = items.length > 0 ? Number(items[0]?.count ?? 0) : 0;
    succeeded++;
    diag.stackoverflow = `${stackoverflowTagCount.toLocaleString()} questions`;
  } else {
    diag.stackoverflow = soTagRes.error || `HTTP ${soTagRes.status}`;
  }

  // 8. Hugging Face AI/ML Ecosystem Signal
  let huggingfaceMatches: number | null = null;
  let huggingfaceTopLikes: number | null = null;
  if (hfModelsRes.status === 200 && Array.isArray(hfModelsRes.data)) {
    huggingfaceMatches = hfModelsRes.data.length;
    huggingfaceTopLikes = hfModelsRes.data.reduce((m: number, it: any) => Math.max(m, Number(it?.likes || 0)), 0);
    succeeded++;
    diag.huggingface = `${huggingfaceMatches} models (${huggingfaceTopLikes}★ top)`;
  } else {
    diag.huggingface = hfModelsRes.error || `HTTP ${hfModelsRes.status}`;
  }

  // 9. Wikipedia Topic Recognition
  let isWikipediaTopic: boolean | null = null;
  let wikipediaDescription: string | null = null;
  if (wikiRes.status === 200 && wikiRes.data) {
    isWikipediaTopic = true;
    wikipediaDescription = typeof wikiRes.data.description === 'string'
      ? wikiRes.data.description.slice(0, 140)
      : typeof wikiRes.data.title === 'string'
        ? wikiRes.data.title
        : null;
    succeeded++;
    diag.wikipedia = wikipediaDescription ? `topic: ${wikipediaDescription}` : 'notable topic';
  } else if (wikiRes.status === 404) {
    isWikipediaTopic = false;
    succeeded++;
    diag.wikipedia = 'no exact topic';
  } else {
    diag.wikipedia = wikiRes.error || `HTTP ${wikiRes.status}`;
  }

  // 10. Wiktionary Lexical Verification
  let isDictionaryWord: boolean | null = null;
  let wiktionaryPosList: string[] = [];
  if (wiktRes.status === 200 && wiktRes.data && typeof wiktRes.data === 'object') {
    const enEntries = Array.isArray(wiktRes.data.en) ? wiktRes.data.en : [];
    wiktionaryPosList = enEntries
      .map((e: any) => String(e?.partOfSpeech || '').trim())
      .filter(Boolean)
      .slice(0, 5);
    isDictionaryWord = enEntries.length > 0 || Object.keys(wiktRes.data).length > 0;
    succeeded++;
    diag.wiktionary = wiktionaryPosList.length > 0 ? wiktionaryPosList.join(', ') : isDictionaryWord ? 'multilingual entry' : 'none';
  } else if (wiktRes.status === 404) {
    isDictionaryWord = false;
    succeeded++;
    diag.wiktionary = 'non-dictionary';
  } else {
    diag.wiktionary = wiktRes.error || `HTTP ${wiktRes.status}`;
  }

  // 11. Wikidata Knowledge Graph Entities
  let wikidataEntityCount: number | null = null;
  if (wikidataRes.status === 200 && wikidataRes.data) {
    wikidataEntityCount = Array.isArray(wikidataRes.data.search) ? wikidataRes.data.search.length : 0;
    succeeded++;
    diag.wikidata = `${wikidataEntityCount} entities`;
  } else {
    diag.wikidata = wikidataRes.error || `HTTP ${wikidataRes.status}`;
  }

  // 12. Hacker News Tech Mindshare
  let hnStoryMentions: number | null = null;
  if (hnRes.status === 200 && hnRes.data) {
    hnStoryMentions = Number(hnRes.data.nbHits ?? 0);
    succeeded++;
    diag.hackernews = `${hnStoryMentions} stories`;
  } else {
    diag.hackernews = hnRes.error || `HTTP ${hnRes.status}`;
  }

  return {
    fetchedAt: new Date().toISOString(),
    sourcesSucceeded: succeeded,
    sourcesTotal: total,
    githubRepoCount,
    githubTopRepoStars,
    githubUserVariants,
    npmExactExists,
    npmTotalResults,
    pypiExactExists,
    cratesTotal,
    cratesTopDownloads,
    rubygemsExactExists,
    rubygemsDownloads,
    domainTaken,
    stackoverflowTagCount,
    huggingfaceMatches,
    huggingfaceTopLikes,
    wikidataEntityCount,
    isWikipediaTopic,
    wikipediaDescription,
    isDictionaryWord,
    wiktionaryPosList,
    hnStoryMentions,
    sourceDiagnostics: diag
  };
}

function analyzePhoneticsAndPurity(handle: string): {
  lexicalBrandScore: number;
  pronounceable: boolean;
  isPureAlpha: boolean;
  hasHyphen: boolean;
  hasDigits: boolean;
  awkwardCount: number;
  repeatingPenalty: number;
} {
  const clean = handle.toLowerCase();
  const len = clean.length;
  const isPureAlpha = /^[a-z]+$/.test(clean);
  const hasDigits = /\d/.test(clean);
  const hasHyphen = /-/.test(clean);

  let vowels = 0;
  let cvTransitions = 0;
  let prevVowel: boolean | null = null;
  let maxRun = 1;
  let curRun = 1;

  for (let i = 0; i < len; i++) {
    const ch = clean[i];
    const isV = CORE_VOWELS.has(ch);
    if (isV) vowels++;
    if (prevVowel !== null && prevVowel !== isV) cvTransitions++;
    prevVowel = isV;
    if (i > 0) {
      if (clean[i] === clean[i - 1]) {
        curRun++;
        if (curRun > maxRun) maxRun = curRun;
      } else {
        curRun = 1;
      }
    }
  }

  let awkwardCount = 0;
  for (let i = 0; i < len - 1; i++) {
    if (AWKWARD_BIGRAMS.has(clean.slice(i, i + 2))) awkwardCount++;
  }

  const vowelRatio = len > 0 ? vowels / len : 0;
  const pronounceable = len >= 2 && vowelRatio >= 0.2 && vowelRatio <= 0.65 && awkwardCount === 0;
  const repeatingPenalty = maxRun >= 3 ? (maxRun - 2) * 8 : 0;

  let lexicalBrandScore = 45;
  if (isPureAlpha) lexicalBrandScore += 22;
  else if (!hasHyphen) lexicalBrandScore += 10;
  else lexicalBrandScore -= 12;

  if (pronounceable) lexicalBrandScore += 16;
  if (len >= 3 && cvTransitions >= Math.floor(len / 2)) lexicalBrandScore += 7;
  if ([...clean].some(c => PREMIUM_CONSONANTS.has(c))) lexicalBrandScore += 4;
  if (new Set([...clean]).size === len && len >= 3) lexicalBrandScore += 6;
  lexicalBrandScore -= awkwardCount * 9;
  lexicalBrandScore -= repeatingPenalty;

  return {
    lexicalBrandScore: Math.max(5, Math.min(100, Number(lexicalBrandScore.toFixed(1)))),
    pronounceable,
    isPureAlpha,
    hasHyphen,
    hasDigits,
    awkwardCount,
    repeatingPenalty
  };
}

export function computeValuationFromSignals(
  handleInput: string,
  signals: WebIntelligenceSignals,
  pattern: GeneratorPattern = 'Custom'
): HandleValuationReport {
  const handle = handleInput.trim().toLowerCase();
  const len = handle.length;
  const phonetics = analyzePhoneticsAndPurity(handle);
  const factors: ValuationFactorBreakdown[] = [];

  // 1. Base combinatorial scarcity curve (USD anchor + 0-100 score)
  let baseUsd = 18;
  let baseScarcityScore = 30;
  if (len === 1) {
    baseUsd = 12000;
    baseScarcityScore = 99.5;
  } else if (len === 2) {
    baseUsd = phonetics.isPureAlpha ? 4200 : 1650;
    baseScarcityScore = phonetics.isPureAlpha ? 98 : 92;
  } else if (len === 3) {
    // 17,576 alpha vs 46,656 alnum namespace
    baseUsd = phonetics.isPureAlpha ? 680 : 210;
    baseScarcityScore = phonetics.isPureAlpha ? 92 : 82;
  } else if (len === 4) {
    // 456,976 4-letter alpha namespace
    baseUsd = phonetics.isPureAlpha ? 185 : 65;
    baseScarcityScore = phonetics.isPureAlpha ? 78 : 64;
  } else if (len === 5) {
    baseUsd = phonetics.isPureAlpha ? 58 : 28;
    baseScarcityScore = phonetics.isPureAlpha ? 64 : 52;
  } else if (len <= 7) {
    baseUsd = phonetics.isPureAlpha ? 32 : 16;
    baseScarcityScore = phonetics.isPureAlpha ? 52 : 42;
  } else {
    baseUsd = Math.max(8, 22 - (len - 7) * 2.5);
    baseScarcityScore = Math.max(20, 40 - (len - 7) * 3.5);
  }

  factors.push({
    factor: 'Namespace Scarcity',
    impact: `$${Math.round(baseUsd).toLocaleString()} base`,
    multiplier: 1,
    detail: `${len}-char ${phonetics.isPureAlpha ? 'pure alpha' : phonetics.hasHyphen ? 'hyphenated' : 'alphanumeric'} namespace (${pattern})`
  });

  let usdValue = baseUsd;

  // 2. Phonetics & Character Purity Multiplier
  let purityMult = 1.0;
  if (phonetics.pronounceable && phonetics.isPureAlpha) {
    purityMult = 1.45;
  } else if (!phonetics.isPureAlpha && phonetics.hasDigits) {
    purityMult = 0.78;
  }
  if (phonetics.hasHyphen) {
    purityMult *= 0.55;
  }
  if (phonetics.awkwardCount > 0) {
    purityMult *= Math.max(0.55, 1 - phonetics.awkwardCount * 0.18);
  }
  usdValue *= purityMult;
  factors.push({
    factor: 'Phonetic Brandability',
    impact: `${purityMult >= 1 ? '+' : ''}${((purityMult - 1) * 100).toFixed(0)}%`,
    multiplier: Number(purityMult.toFixed(2)),
    detail: phonetics.pronounceable
      ? 'Clean CV structure & crisp readability'
      : phonetics.awkwardCount > 0
        ? `${phonetics.awkwardCount} low-liquidity consonant cluster(s)`
        : 'Non-phonetic / synthetic character cadence'
  });

  // 3. Dictionary / Encyclopedia / Knowledge Graph Multiplier (Wiktionary + Wikipedia + Wikidata)
  let lexicalMult = 1.0;
  if (signals.isDictionaryWord === true && signals.isWikipediaTopic === true) {
    lexicalMult = len <= 4 ? 3.2 : len === 5 ? 2.6 : 1.9;
  } else if (signals.isDictionaryWord === true) {
    lexicalMult = len <= 4 ? 2.4 : len === 5 ? 1.95 : 1.5;
  } else if (signals.isWikipediaTopic === true) {
    lexicalMult = len <= 5 ? 1.75 : 1.4;
  } else if ((signals.wikidataEntityCount ?? 0) >= 3) {
    lexicalMult = 1.25;
  }
  usdValue *= lexicalMult;
  factors.push({
    factor: 'Lexical & Knowledge Graph',
    impact: `${lexicalMult >= 1 ? '+' : ''}${((lexicalMult - 1) * 100).toFixed(0)}%`,
    multiplier: Number(lexicalMult.toFixed(2)),
    detail: signals.isDictionaryWord
      ? `Dictionary word (${signals.wiktionaryPosList.join('/') || 'entry'})${signals.wikipediaDescription ? ` · ${signals.wikipediaDescription}` : ''}`
      : signals.isWikipediaTopic
        ? `Wikipedia entity (${signals.wikipediaDescription || 'notable topic'})`
        : `${signals.wikidataEntityCount ?? 0} Wikidata entities · neologism/brandable`
  });

  // 4. Live Domain Market Saturation (.com / .ai / .io / .dev / .org DNS)
  let domainScore = 0;
  if (signals.domainTaken?.com) domainScore += 26;
  if (signals.domainTaken?.ai) domainScore += 20;
  if (signals.domainTaken?.io) domainScore += 18;
  if (signals.domainTaken?.dev) domainScore += 18;
  if (signals.domainTaken?.org) domainScore += 12;
  const domainMult = Number((1 + domainScore / 100).toFixed(2));
  usdValue *= domainMult;
  factors.push({
    factor: 'Domain Saturation (5 TLDs)',
    impact: `+${((domainMult - 1) * 100).toFixed(0)}%`,
    multiplier: domainMult,
    detail: [
      signals.domainTaken?.com !== null ? `.com=${signals.domainTaken?.com ? 'taken' : 'open'}` : null,
      signals.domainTaken?.ai !== null ? `.ai=${signals.domainTaken?.ai ? 'taken' : 'open'}` : null,
      signals.domainTaken?.io !== null ? `.io=${signals.domainTaken?.io ? 'taken' : 'open'}` : null,
      signals.domainTaken?.dev !== null ? `.dev=${signals.domainTaken?.dev ? 'taken' : 'open'}` : null,
      signals.domainTaken?.org !== null ? `.org=${signals.domainTaken?.org ? 'taken' : 'open'}` : null
    ]
      .filter(Boolean)
      .join(' · ') || 'DNS probes unavailable'
  });

  // 5. Developer Ecosystem Registry Demand (npm + PyPI + crates.io + RubyGems)
  let pkgDemandScore = 0;
  if (signals.npmExactExists) pkgDemandScore += 22;
  if (signals.pypiExactExists) pkgDemandScore += 20;
  if (signals.rubygemsExactExists) pkgDemandScore += 14;
  if ((signals.npmTotalResults ?? 0) > 0) {
    pkgDemandScore += Math.min(18, Math.log10((signals.npmTotalResults ?? 0) + 1) * 6.0);
  }
  if ((signals.cratesTotal ?? 0) > 0) {
    pkgDemandScore += Math.min(16, Math.log10((signals.cratesTotal ?? 0) + 1) * 5.0);
  }
  if ((signals.cratesTopDownloads ?? 0) >= 10_000 || (signals.rubygemsDownloads ?? 0) >= 10_000) {
    pkgDemandScore += 10;
  }
  const pkgMult = Number((1 + Math.min(1.65, pkgDemandScore / 60)).toFixed(2));
  usdValue *= pkgMult;
  factors.push({
    factor: 'Package Registry Demand (npm/PyPI/Crates/Gems)',
    impact: `+${((pkgMult - 1) * 100).toFixed(0)}%`,
    multiplier: pkgMult,
    detail: [
      signals.npmExactExists !== null ? `npm=${signals.npmExactExists ? 'claimed' : 'open'} (${signals.npmTotalResults ?? 0})` : null,
      signals.pypiExactExists !== null ? `PyPI=${signals.pypiExactExists ? 'claimed' : 'open'}` : null,
      signals.cratesTotal !== null ? `crates=${signals.cratesTotal}` : null,
      signals.rubygemsExactExists !== null ? `gems=${signals.rubygemsExactExists ? 'claimed' : 'open'}` : null
    ]
      .filter(Boolean)
      .join(' · ') || 'Registry probes unavailable'
  });

  // 6. GitHub, Stack Overflow, HuggingFace & HN Tech Mindshare
  let ghScore = 0;
  if ((signals.githubRepoCount ?? 0) > 0) {
    ghScore += Math.min(26, Math.log10((signals.githubRepoCount ?? 0) + 1) * 7.0);
  }
  if ((signals.githubTopRepoStars ?? 0) > 0) {
    ghScore += Math.min(18, Math.log10((signals.githubTopRepoStars ?? 0) + 1) * 4.2);
  }
  if ((signals.githubUserVariants ?? 0) > 0) {
    ghScore += Math.min(12, Math.log10((signals.githubUserVariants ?? 0) + 1) * 3.8);
  }
  let soScore = 0;
  if ((signals.stackoverflowTagCount ?? 0) > 0) {
    soScore = Math.min(20, Math.log10((signals.stackoverflowTagCount ?? 0) + 1) * 5.2);
  }
  let hfScore = 0;
  if ((signals.huggingfaceTopLikes ?? 0) > 0 || (signals.huggingfaceMatches ?? 0) > 0) {
    hfScore = Math.min(14, (signals.huggingfaceMatches ?? 0) * 1.6 + Math.log10((signals.huggingfaceTopLikes ?? 0) + 1) * 3.5);
  }
  let hnScore = 0;
  if ((signals.hnStoryMentions ?? 0) > 0) {
    hnScore = Math.min(18, Math.log10((signals.hnStoryMentions ?? 0) + 1) * 5.2);
  }
  const webDemandScore = Number(
    Math.min(100, pkgDemandScore * 0.36 + domainScore * 0.32 + ghScore * 0.45 + soScore * 0.45 + hfScore * 0.4 + hnScore * 0.4).toFixed(1)
  );
  const ecoMult = Number((1 + Math.min(2.1, (ghScore + soScore + hfScore + hnScore) / 58)).toFixed(2));
  usdValue *= ecoMult;
  factors.push({
    factor: 'Dev, AI & Tech Mindshare',
    impact: `+${((ecoMult - 1) * 100).toFixed(0)}%`,
    multiplier: ecoMult,
    detail: [
      signals.githubRepoCount !== null ? `GH ${signals.githubRepoCount.toLocaleString()} repos` : null,
      signals.stackoverflowTagCount !== null ? `SO ${signals.stackoverflowTagCount.toLocaleString()} q` : null,
      signals.huggingfaceMatches !== null ? `HF ${signals.huggingfaceMatches} models` : null,
      signals.hnStoryMentions !== null ? `HN ${signals.hnStoryMentions.toLocaleString()}` : null
    ]
      .filter(Boolean)
      .join(' · ') || 'Tech ecosystem probes throttled'
  });

  // 7. Smart Rarity Composite (0 - 99.9)
  const compositeRarity =
    baseScarcityScore * 0.52 +
    phonetics.lexicalBrandScore * 0.24 +
    webDemandScore * 0.24 +
    (signals.isDictionaryWord ? 4.5 : 0) +
    (signals.isWikipediaTopic ? 2.5 : 0);
  const smartRarityScore = Number(Math.min(99.9, Math.max(12.0, compositeRarity)).toFixed(1));

  // Round estimated USD smoothly and build honest confidence interval based on real live sources succeeded
  const estimatedWorthUsd = Math.max(5, Math.round(usdValue));
  const confidencePct = Math.max(25, Math.round((signals.sourcesSucceeded / signals.sourcesTotal) * 100));
  const spreadRatio = confidencePct >= 85 ? 0.18 : confidencePct >= 60 ? 0.28 : 0.42;
  const worthRangeUsd = {
    min: Math.max(5, Math.round(estimatedWorthUsd * (1 - spreadRatio))),
    max: Math.round(estimatedWorthUsd * (1 + spreadRatio))
  };

  let tier: ValuationTier = 'Standard';
  if (estimatedWorthUsd >= 2500 || smartRarityScore >= 96) tier = 'Mythic';
  else if (estimatedWorthUsd >= 750 || smartRarityScore >= 90) tier = 'Ultra-Rare';
  else if (estimatedWorthUsd >= 220 || smartRarityScore >= 82) tier = 'Premium';
  else if (estimatedWorthUsd >= 75 || smartRarityScore >= 70) tier = 'Notable';

  return {
    handle,
    smartRarityScore,
    estimatedWorthUsd,
    worthRangeUsd,
    tier,
    confidencePct,
    baseScarcityScore: Number(baseScarcityScore.toFixed(1)),
    webDemandScore,
    lexicalBrandScore: phonetics.lexicalBrandScore,
    factors,
    webSignals: signals
  };
}

export async function valuateHandleWithLiveWebData(
  handleInput: string,
  options?: { pattern?: GeneratorPattern; githubToken?: string | null }
): Promise<HandleValuationReport> {
  const signals = await fetchLiveWebSignals(handleInput, options?.githubToken);
  return computeValuationFromSignals(handleInput, signals, options?.pattern || 'Custom');
}
