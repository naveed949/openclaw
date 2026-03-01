import { Type } from "@sinclair/typebox";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import type { RagKbConfig } from "./config.js";
import type { Embedder } from "./embedder.js";
import type { KbStore } from "./kb-store.js";
import { enhanceSearchQuery, rewriteQuery } from "./query-rewrite.js";

/**
 * Registers the agentic RAG hooks and tools:
 * - kb_search tool: agent decides when to search the knowledge base
 * - before_tool_call hook: rewrites memory_search queries for better recall
 */
export function registerHooks(
  api: OpenClawPluginApi,
  config: RagKbConfig,
  store: KbStore,
  embedder: Embedder,
): void {
  // --- Agentic KB search tool ---
  // The agent calls this when it decides it needs KB context.
  // Unlike pipeline RAG, this does NOT fire on every turn.
  api.registerTool(
    {
      name: "kb_search",
      label: "Knowledge Base Search",
      description:
        "Search the ingested knowledge base for relevant information. " +
        "Use when you need facts, documentation, reference material, or context " +
        "that may have been added to the knowledge base. " +
        "Returns ranked text chunks from ingested documents.",
      parameters: Type.Object({
        query: Type.String({
          description: "Search query describing what you're looking for",
        }),
        limit: Type.Optional(
          Type.Number({
            description: "Maximum number of results to return (default: 5)",
          }),
        ),
      }),
      async execute(_toolCallId: string, params: Record<string, unknown>) {
        const query = params.query as string;
        const limit = typeof params.limit === "number" ? params.limit : config.search.topK;

        try {
          // Rewrite the query for better retrieval before searching
          const rewritten = rewriteQuery(query);
          const queryVec = await embedder.embed(rewritten);
          const results = await store.search(queryVec, rewritten, {
            topK: limit,
            minScore: config.search.minScore,
            vectorWeight: config.search.vectorWeight,
            textWeight: config.search.textWeight,
          });

          if (results.length === 0) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: "No relevant results found in the knowledge base.",
                },
              ],
              details: { count: 0, query: rewritten },
            };
          }

          const text = results
            .map(
              (r, i) =>
                `${i + 1}. [${r.docTitle}] (score: ${(r.score * 100).toFixed(0)}%, lines ${r.startLine}-${r.endLine})\n${r.chunkText}`,
            )
            .join("\n---\n");

          return {
            content: [
              {
                type: "text" as const,
                text: `Found ${results.length} result(s) from the knowledge base:\n\n${text}`,
              },
            ],
            details: {
              count: results.length,
              query: rewritten,
              results: results.map((r) => ({
                docId: r.docId,
                docTitle: r.docTitle,
                score: r.score,
                startLine: r.startLine,
                endLine: r.endLine,
              })),
            },
          };
        } catch (err) {
          api.logger.warn(`rag-kb: kb_search failed: ${String(err)}`);
          return {
            content: [
              {
                type: "text" as const,
                text: `Knowledge base search failed: ${String(err)}`,
              },
            ],
            details: { error: String(err) },
          };
        }
      },
    },
    { name: "kb_search" },
  );

  // --- Query rewriting for the built-in memory_search ---
  if (config.queryRewrite.enabled) {
    api.on(
      "before_tool_call",
      async (event) => {
        if (event.toolName !== "memory_search") return;

        const query = event.params.query;
        if (typeof query !== "string" || query.length < 3) return;

        const enhanced = enhanceSearchQuery(query);
        if (enhanced !== query) {
          api.logger.info?.(`rag-kb: rewrote memory_search query`);
          return { params: { ...event.params, query: enhanced } };
        }
      },
      { priority: 50 },
    );
  }
}
