import { normalizeText } from './recipeCostEngine.js';

const TRIVIAL_NON_SINGULAR = new Set([
  'gas',
  'mas',
  'dos',
  'tres',
  'seis',
  'gris',
  'mes',
  'res',
  'luz',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'antes',
  'despues',
  'menos',
  'lejos',
  'cerca',
  'simple',
  'simples',
  'biss',
]);

const FAMILY_STOP_WORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'con',
  'sin',
  'por',
  'para',
  'al',
  'y',
  'e',
  'o',
  'en',
  'x',
  'marca',
  'tipo',
  'estilo',
  'presentacion',
  'aprox',
  'neto',
  'contenido',
  'peso',
  'paquete',
  'paquetes',
  'bulto',
  'bultos',
  'saco',
  'sacos',
  'bolsa',
  'bolsas',
  'pote',
  'potes',
  'lata',
  'latas',
  'botella',
  'botellas',
  'frasco',
  'frascos',
  'caja',
  'cajas',
  'carton',
  'cartones',
  'envase',
  'envases',
  'unidad',
  'unidades',
  'pieza',
  'piezas',
  'pza',
  'pzas',
]);

export const FUZZY_SIMILARITY_THRESHOLD = 0.65;

export function normalizeFuzzyText(text: string): string {
  return normalizeText(text || '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function singularizeSpanishWord(token: string): string {
  if (!token || token.length < 4 || TRIVIAL_NON_SINGULAR.has(token)) {
    return token;
  }
  if (/(?:on|an|in|en)es$/.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/ces$/.test(token) && token.length >= 5) {
    return `${token.slice(0, -3)}z`;
  }
  if (/(?:ar|er|ir|or|ur|al|el|il|ol|ul|ad|ed|id|od|ud)es$/.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/[aeiou]s$/.test(token) && token.length >= 4) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Extracts semantic product tokens ignoring pack weights/volumes/containers and filler prepositions,
 * singularizing each token so "Margarina Mavesa 1KG", "Margarina Mavesa de 500g", and "mavesa margarina"
 * share the exact same family token set.
 */
export function extractProductFamilyTokens(text: string): string[] {
  if (!text) return [];
  let cleaned = normalizeText(text);

  // Strip parenthetical pure weight/pack notes e.g. "(1 kg)", "(Bulto 50kg)"
  cleaned = cleaned.replace(/\(([^)]*)\)/g, (_full, inner: string) => {
    const stripped = inner
      .replace(
        /\b\d+(?:[.,]\d+)?\s*(?:kg|g|gr|gramos?|kilos?|kilogramos?|mg|l|lt|litros?|ml|mililitros?|cc|oz|lb|cm|mm|u|ud|uds|unid|unidades?|pzas?|piezas?)\b/g,
        ' '
      )
      .trim();
    return ` ${stripped} `;
  });

  // Strip explicit weight/volume/dimension tokens ("1kg", "500 g", "1.5 L", "24cm")
  cleaned = cleaned
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:kg|g|gr|gramos?|kilos?|kilogramos?|mg|l|lt|litros?|ml|mililitros?|cc|oz|lb|cm|mm|pulgadas?|u|ud|uds|unid|unidades?|pzas?|piezas?)\b/g,
      ' '
    )
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const tokens = cleaned
    .split(' ')
    .map((t) => singularizeSpanishWord(t))
    .filter((t) => t.length >= 2 && !FAMILY_STOP_WORDS.has(t));

  return Array.from(new Set(tokens));
}

/**
 * Order-insensitive canonical family key:
 * "mavesa margarina" -> "margarina mavesa"
 * "Margarina Mavesa 1KG" -> "margarina mavesa"
 * "Margarina Mavesa 500g" -> "margarina mavesa"
 */
export function extractProductFamilyKey(text: string): string {
  return [...extractProductFamilyTokens(text)].sort().join(' ');
}

/**
 * Clean human-readable family name without trailing weight/pack suffix,
 * e.g. "Margarina Mavesa 1KG" -> "Margarina Mavesa"
 */
export function extractProductFamilyDisplay(name: string): string {
  const clean = (name || '')
    .replace(/\((?:\d+(?:[.,]\d+)?\s*(?:kg|g|gr|gramos?|kilos?|l|lt|litros?|ml|cc|u|unid|unidades?)|bulto[^)]*|paquete[^)]*)\)/gi, ' ')
    .replace(/\b(?:x|de)?\s*\d+(?:[.,]\d+)?\s*(?:kg|g|gr|gramos?|kilos?|kilogramos?|mg|l|lt|litros?|ml|mililitros?|cc|oz|lb|u|ud|uds|unid|unidades?|pzas?|piezas?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || (name || '').trim();
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function levenshteinSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

function tokensMatchFuzzy(queryToken: string, candidateToken: string): number {
  if (!queryToken || !candidateToken) return 0;
  if (queryToken === candidateToken) return 1;
  if (
    queryToken.length >= 4 &&
    candidateToken.length >= 4 &&
    (candidateToken.startsWith(queryToken) || queryToken.startsWith(candidateToken))
  ) {
    return 0.92;
  }
  if (queryToken.length >= 4 && candidateToken.length >= 4) {
    const sim = levenshteinSimilarity(queryToken, candidateToken);
    if (sim >= 0.8) return sim * 0.9;
  }
  return 0;
}

export interface FuzzyProductScore {
  score: number; // 0..1
  exactFamilyMatch: boolean;
  queryFamilyKey: string;
  candidateFamilyKey: string;
  matchedTokens: number;
  totalQueryTokens: number;
}

/**
 * Scores similarity (0..1) between a user query/hint and a catalog/expense product name.
 * Order-insensitive, accent-insensitive, trivial-plural-insensitive, and family-aware.
 */
export function scoreFuzzyProductSimilarity(
  query: string,
  candidateName: string
): FuzzyProductScore {
  const queryFamilyTokens = extractProductFamilyTokens(query);
  const candidateFamilyTokens = extractProductFamilyTokens(candidateName);
  const queryFamilyKey = [...queryFamilyTokens].sort().join(' ');
  const candidateFamilyKey = [...candidateFamilyTokens].sort().join(' ');

  if (!queryFamilyKey || !candidateFamilyKey) {
    return {
      score: 0,
      exactFamilyMatch: false,
      queryFamilyKey,
      candidateFamilyKey,
      matchedTokens: 0,
      totalQueryTokens: queryFamilyTokens.length,
    };
  }

  if (queryFamilyKey === candidateFamilyKey) {
    return {
      score: 1.0,
      exactFamilyMatch: true,
      queryFamilyKey,
      candidateFamilyKey,
      matchedTokens: queryFamilyTokens.length,
      totalQueryTokens: queryFamilyTokens.length,
    };
  }

  let matchedSum = 0;
  let matchedCount = 0;
  for (const qt of queryFamilyTokens) {
    let bestTokenSim = 0;
    for (const ct of candidateFamilyTokens) {
      const sim = tokensMatchFuzzy(qt, ct);
      if (sim > bestTokenSim) bestTokenSim = sim;
    }
    if (bestTokenSim > 0) {
      matchedCount += 1;
      matchedSum += bestTokenSim;
    }
  }

  if (matchedCount === 0) {
    return {
      score: 0,
      exactFamilyMatch: false,
      queryFamilyKey,
      candidateFamilyKey,
      matchedTokens: 0,
      totalQueryTokens: queryFamilyTokens.length,
    };
  }

  const queryCoverage = matchedSum / queryFamilyTokens.length;
  const candidateCoverage = matchedCount / Math.max(candidateFamilyTokens.length, 1);

  let score = 0;
  if (matchedCount === queryFamilyTokens.length) {
    // All query tokens present in candidate (regardless of word order)
    score = 0.78 + 0.19 * Math.min(1, candidateCoverage) * Math.min(1, queryCoverage);
  } else if (queryFamilyTokens.length >= 2 && matchedCount >= Math.ceil(queryFamilyTokens.length * 0.6)) {
    score = 0.52 * queryCoverage + 0.25 * candidateCoverage;
  } else {
    // Single partial hit out of 2+ query tokens -> below threshold unless very close
    score = 0.35 * queryCoverage + 0.15 * candidateCoverage;
  }

  return {
    score: Number(Math.min(0.99, score).toFixed(4)),
    exactFamilyMatch: false,
    queryFamilyKey,
    candidateFamilyKey,
    matchedTokens: matchedCount,
    totalQueryTokens: queryFamilyTokens.length,
  };
}

/**
 * Scores a user's clarification reply (e.g. "margarina 1kg", "mavesa", "en polvo", "liquida")
 * against a specific option label, keeping weight/size tokens intact so specific variants win cleanly.
 */
export function scoreOptionAgainstClarificationReply(
  reply: string,
  optionLabel: string
): number {
  const normReply = normalizeFuzzyText(reply);
  const normOption = normalizeFuzzyText(optionLabel);
  if (!normReply || !normOption) return 0;

  if (normReply === normOption) return 1.0;

  // Check family similarity first
  const familyScore = scoreFuzzyProductSimilarity(reply, optionLabel).score;

  // Also check raw token overlap (preserves weights like "1kg", "500g", and short qualifiers like "polvo", "liquida")
  const rawStop = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'sin', 'un', 'una', 'y', 'o']);
  const replyTokens = normReply
    .split(' ')
    .map((t) => singularizeSpanishWord(t))
    .filter((t) => t.length >= 2 && !rawStop.has(t));
  const optTokens = normOption
    .split(' ')
    .map((t) => singularizeSpanishWord(t))
    .filter((t) => t.length >= 2 && !rawStop.has(t));

  if (replyTokens.length === 0 || optTokens.length === 0) return familyScore;

  // Compact weight comparison: "1 kg" vs "1kg"
  const compactReply = normReply.replace(/\s+/g, '');
  const compactOpt = normOption.replace(/\s+/g, '');
  const weightMatches = normReply.match(/\d+(?:[.,]\d+)?\s*(?:kg|g|gr|l|lt|ml)/g) || [];
  let weightBonus = 0;
  for (const w of weightMatches) {
    const cw = w.replace(/\s+/g, '');
    if (compactOpt.includes(cw)) weightBonus += 0.2;
  }

  let hits = 0;
  let simSum = 0;
  for (const rt of replyTokens) {
    let best = 0;
    for (const ot of optTokens) {
      const sim = tokensMatchFuzzy(rt, ot);
      if (sim > best) best = sim;
    }
    if (best > 0) {
      hits += 1;
      simSum += best;
    }
  }

  if (hits === 0 && compactReply.length >= 3 && compactOpt.includes(compactReply)) {
    return 0.75;
  }
  if (hits === 0) return familyScore;

  const replyCov = simSum / replyTokens.length;
  const optCov = hits / optTokens.length;
  const rawScore = 0.65 * replyCov + 0.25 * optCov + Math.min(0.2, weightBonus);
  return Number(Math.min(1.0, Math.max(familyScore, rawScore)).toFixed(4));
}
