export type RagKbEmbeddingConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
  dimensions: number;
};

export type RagKbSearchConfig = {
  topK: number;
  minScore: number;
  vectorWeight: number;
  textWeight: number;
};

export type RagKbQueryRewriteConfig = {
  enabled: boolean;
};

export type RagKbConfig = {
  embedding: RagKbEmbeddingConfig;
  search: RagKbSearchConfig;
  queryRewrite: RagKbQueryRewriteConfig;
  dbPath: string;
};

const DEFAULTS: RagKbConfig = {
  embedding: {
    baseUrl: "http://localhost:11434/v1",
    model: "nomic-embed-text",
    apiKey: "ollama",
    dimensions: 768,
  },
  search: {
    topK: 5,
    minScore: 0.3,
    vectorWeight: 0.6,
    textWeight: 0.4,
  },
  queryRewrite: {
    enabled: true,
  },
  dbPath: "~/.openclaw/rag-kb",
};

export function resolveConfig(raw?: Record<string, unknown>): RagKbConfig {
  if (!raw) return { ...DEFAULTS };

  const emb = (raw.embedding ?? {}) as Record<string, unknown>;
  const srch = (raw.search ?? {}) as Record<string, unknown>;
  const qr = (raw.queryRewrite ?? {}) as Record<string, unknown>;

  return {
    embedding: {
      baseUrl: typeof emb.baseUrl === "string" ? emb.baseUrl : DEFAULTS.embedding.baseUrl,
      model: typeof emb.model === "string" ? emb.model : DEFAULTS.embedding.model,
      apiKey: typeof emb.apiKey === "string" ? emb.apiKey : DEFAULTS.embedding.apiKey,
      dimensions:
        typeof emb.dimensions === "number" ? emb.dimensions : DEFAULTS.embedding.dimensions,
    },
    search: {
      topK: typeof srch.topK === "number" ? srch.topK : DEFAULTS.search.topK,
      minScore: typeof srch.minScore === "number" ? srch.minScore : DEFAULTS.search.minScore,
      vectorWeight:
        typeof srch.vectorWeight === "number" ? srch.vectorWeight : DEFAULTS.search.vectorWeight,
      textWeight:
        typeof srch.textWeight === "number" ? srch.textWeight : DEFAULTS.search.textWeight,
    },
    queryRewrite: {
      enabled: typeof qr.enabled === "boolean" ? qr.enabled : DEFAULTS.queryRewrite.enabled,
    },
    dbPath: typeof raw.dbPath === "string" ? raw.dbPath : DEFAULTS.dbPath,
  };
}

/**
 * Recommended memorySearch config for the built-in OpenClaw memory system.
 * Apply via `openclaw config set` or merge into ~/.openclaw/openclaw.json.
 */
export const RECOMMENDED_MEMORY_SEARCH_CONFIG = {
  provider: "openai",
  model: "nomic-embed-text",
  remote: {
    baseUrl: "http://localhost:11434/v1",
    apiKey: "ollama",
  },
  query: {
    hybrid: {
      enabled: true,
      vectorWeight: 0.6,
      textWeight: 0.4,
    },
  },
};
