import type { RagKbEmbeddingConfig } from "./config.js";

export type Embedder = {
  embed(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
  readonly dimensions: number;
};

/**
 * Creates an embedding client compatible with any OpenAI-format API
 * (Ollama, OpenAI, LiteLLM, vLLM, etc.).
 */
export function createEmbedder(config: RagKbEmbeddingConfig): Embedder {
  const baseUrl = config.baseUrl.replace(/\/$/, "");
  const url = `${baseUrl}/embeddings`;

  async function callApi(input: string[]): Promise<number[][]> {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ model: config.model, input }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Embedding API error ${res.status}: ${body.slice(0, 200)}`);
    }

    const json = (await res.json()) as {
      data: Array<{ embedding: number[]; index: number }>;
    };

    // Sort by index to preserve order (some APIs return out of order)
    const sorted = json.data.toSorted((a, b) => a.index - b.index);
    return sorted.map((d) => normalizeVector(d.embedding));
  }

  return {
    dimensions: config.dimensions,

    async embed(text: string): Promise<number[]> {
      const [vec] = await callApi([text]);
      return vec ?? [];
    },

    async embedBatch(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      // Batch in groups of 32 to avoid API limits
      const results: number[][] = [];
      for (let i = 0; i < texts.length; i += 32) {
        const batch = texts.slice(i, i + 32);
        const vecs = await callApi(batch);
        results.push(...vecs);
      }
      return results;
    },
  };
}

function normalizeVector(vec: number[]): number[] {
  const magnitude = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (magnitude < 1e-10) return vec;
  return vec.map((v) => v / magnitude);
}
