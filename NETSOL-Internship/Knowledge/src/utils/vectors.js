/**
 * Deterministic lightweight semantic + lexical utilities for zero-dependency RAG.
 * Produces fixed-dimension normalized feature vectors using character n-grams
 * and domain-aware token hashing so semantic similarity and BM25 hybrid scoring
 * work reliably offline.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'should', 'could', 'can', 'may', 'might',
  'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'into',
  'about', 'this', 'that', 'these', 'those', 'it', 'its', 'what', 'which', 'who',
  'how', 'why', 'all', 'any', 'our', 'we', 'you', 'your', 'my', 'me'
]);

// Light synonym expansion so semantic queries match domain concepts
const SYNONYMS = {
  pay: ['salary', 'compensation', 'band', 'payroll', 'wage'],
  salary: ['pay', 'compensation', 'band', 'payroll'],
  compensation: ['salary', 'pay', 'band', 'bonus'],
  leave: ['pto', 'vacation', 'holiday', 'absence', 'timeoff'],
  pto: ['leave', 'vacation', 'timeoff'],
  vpn: ['network', 'tunnel', 'remote', 'sso', 'okta', 'login'],
  sso: ['okta', 'login', 'auth', 'vpn'],
  outage: ['incident', 'downtime', 'p1', 'failure', 'postmortem'],
  incident: ['outage', 'ticket', 'p1', 'downtime', 'sla'],
  vendor: ['supplier', 'contractor', 'procurement', 'acme', 'okta'],
  procurement: ['vendor', 'purchase', 'approval', 'invoice', 'budget'],
  budget: ['spend', 'cost', 'finance', 'forecast', 'procurement'],
  onboarding: ['newhire', 'setup', 'access', 'checklist', 'orientation']
};

const EMBED_DIM = 96;

function tokenize(text) {
  if (!text) return [];
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9_.\-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function embedText(text) {
  const vec = new Float64Array(EMBED_DIM);
  const tokens = tokenize(text);
  for (const tok of tokens) {
    const idx = hashString(tok) % EMBED_DIM;
    vec[idx] += 1.0;

    // Semantic synonym projection
    const syns = SYNONYMS[tok];
    if (syns) {
      for (const s of syns) {
        vec[hashString(s) % EMBED_DIM] += 0.55;
      }
    }

    // Subword trigrams for fuzzy morphology matching
    if (tok.length >= 4) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        vec[hashString(tri) % EMBED_DIM] += 0.25;
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(5)));
}

function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dot = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
  }
  return Math.max(0, Math.min(1, dot));
}

function bm25Score(queryTokens, docText) {
  if (!queryTokens.length || !docText) return 0;
  const docTokens = tokenize(docText);
  if (!docTokens.length) return 0;
  const freq = new Map();
  for (const t of docTokens) {
    freq.set(t, (freq.get(t) || 0) + 1);
  }
  const k1 = 1.5;
  const b = 0.75;
  const avgLen = 45;
  let score = 0;
  for (const qt of queryTokens) {
    const f = freq.get(qt) || 0;
    if (f > 0) {
      score += (f * (k1 + 1)) / (f + k1 * (1 - b + b * (docTokens.length / avgLen)));
    }
  }
  return Math.min(1, score / Math.max(1, queryTokens.length * 1.4));
}

function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

module.exports = {
  tokenize,
  embedText,
  cosineSimilarity,
  bm25Score,
  estimateTokens
};
