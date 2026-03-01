/**
 * Heuristic query rewriting for improved KB retrieval.
 * Strips filler words, expands abbreviations, extracts meaningful keywords.
 * No LLM call needed — runs in microseconds.
 */

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "these",
  "those",
  "i",
  "me",
  "my",
  "we",
  "our",
  "you",
  "your",
  "he",
  "she",
  "it",
  "they",
  "them",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "could",
  "should",
  "can",
  "may",
  "might",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "with",
  "by",
  "from",
  "about",
  "into",
  "through",
  "during",
  "before",
  "after",
  "above",
  "below",
  "between",
  "under",
  "and",
  "or",
  "but",
  "if",
  "then",
  "because",
  "as",
  "while",
  "when",
  "where",
  "what",
  "which",
  "who",
  "how",
  "why",
  "yesterday",
  "today",
  "tomorrow",
  "earlier",
  "later",
  "recently",
  "ago",
  "just",
  "now",
  "thing",
  "things",
  "stuff",
  "something",
  "anything",
  "everything",
  "nothing",
  "please",
  "help",
  "find",
  "show",
  "get",
  "tell",
  "give",
  "want",
  "need",
  "know",
  "think",
  "remember",
  "said",
  "told",
  "asked",
  "like",
]);

const ABBREVIATIONS: Record<string, string[]> = {
  api: ["api", "interface", "endpoint"],
  db: ["database", "db"],
  auth: ["authentication", "authorization", "auth"],
  config: ["configuration", "config", "settings"],
  env: ["environment", "env"],
  repo: ["repository", "repo"],
  deps: ["dependencies", "deps"],
  docs: ["documentation", "docs"],
  impl: ["implementation", "impl"],
  ui: ["interface", "ui", "frontend"],
  cli: ["command", "cli", "terminal"],
  msg: ["message", "msg"],
  err: ["error", "err", "exception"],
  fn: ["function", "fn", "method"],
};

/**
 * Extracts keywords from a query, stripping stop words and expanding abbreviations.
 * Returns a rewritten query string optimized for both vector and BM25 search.
 */
export function rewriteQuery(query: string): string {
  const tokens = tokenize(query);
  const keywords: string[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (STOP_WORDS.has(token)) continue;
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;

    if (!seen.has(token)) {
      seen.add(token);
      keywords.push(token);
    }

    // Expand known abbreviations
    const expansions = ABBREVIATIONS[token];
    if (expansions) {
      for (const exp of expansions) {
        if (!seen.has(exp)) {
          seen.add(exp);
          keywords.push(exp);
        }
      }
    }
  }

  if (keywords.length === 0) return query.trim();
  return keywords.join(" ");
}

/**
 * Enhances a memory_search query by combining the original query with
 * extracted keywords for broader recall.
 */
export function enhanceSearchQuery(originalQuery: string): string {
  const rewritten = rewriteQuery(originalQuery);
  // If the rewrite is substantially different, combine both for broader recall
  if (rewritten !== originalQuery.trim().toLowerCase() && rewritten.length > 3) {
    return `${originalQuery.trim()} ${rewritten}`;
  }
  return originalQuery.trim();
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s\p{P}]+/u)
    .filter((t) => t.length > 0);
}
