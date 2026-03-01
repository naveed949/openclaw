import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import type { RagKbConfig } from "./config.js";
import { RECOMMENDED_MEMORY_SEARCH_CONFIG } from "./config.js";
import type { Embedder } from "./embedder.js";
import { ingestSource } from "./ingestion.js";
import type { KbStore } from "./kb-store.js";

export function registerCli(
  api: OpenClawPluginApi,
  config: RagKbConfig,
  store: KbStore,
  embedder: Embedder,
): void {
  api.registerCli(
    ({ program }) => {
      const kb = program.command("kb").description("Knowledge base management (RAG-KB plugin)");

      // --- openclaw kb ingest <source> ---
      kb.command("ingest")
        .description("Ingest a file or URL into the knowledge base")
        .argument("<source>", "File path or URL to ingest")
        .option("--title <title>", "Custom document title")
        .option("--force", "Re-ingest even if content hash matches")
        .action(async (source: string, opts: { title?: string; force?: boolean }) => {
          await store.open();
          try {
            const resolvedSource = /^https?:\/\//i.test(source) ? source : path.resolve(source);
            console.log(`Ingesting: ${resolvedSource}`);
            const result = await ingestSource(resolvedSource, store, embedder, {
              title: opts.title,
              force: opts.force,
            });
            if (result.skipped) {
              console.log(`Skipped: ${result.reason}`);
            } else {
              console.log(
                `Ingested "${result.title}" → ${result.chunks} chunks (${result.docId.slice(0, 8)})`,
              );
            }
          } finally {
            store.close();
          }
        });

      // --- openclaw kb list ---
      kb.command("list")
        .description("List all ingested documents")
        .action(async () => {
          await store.open();
          try {
            const docs = await store.listDocuments();
            if (docs.length === 0) {
              console.log("No documents ingested. Use `openclaw kb ingest <file|url>` to add.");
              return;
            }
            console.log(`\nKnowledge Base: ${docs.length} document(s)\n`);
            for (const doc of docs) {
              const date = new Date(doc.ingestedAt).toLocaleDateString();
              console.log(
                `  ${doc.id.slice(0, 8)}  ${doc.title.padEnd(40).slice(0, 40)}  ${String(doc.chunkCount).padStart(4)} chunks  ${doc.sourceType.padEnd(8)}  ${date}`,
              );
            }
            console.log();
          } finally {
            store.close();
          }
        });

      // --- openclaw kb remove <doc-id> ---
      kb.command("remove")
        .description("Remove a document from the knowledge base")
        .argument("<docId>", "Document ID (or prefix)")
        .action(async (docIdPrefix: string) => {
          await store.open();
          try {
            const docs = await store.listDocuments();
            const match = docs.find((d) => d.id === docIdPrefix || d.id.startsWith(docIdPrefix));
            if (!match) {
              console.log(`No document found matching "${docIdPrefix}"`);
              return;
            }
            const removed = await store.removeDocument(match.id);
            if (removed) {
              console.log(`Removed "${match.title}" (${match.chunkCount} chunks)`);
            } else {
              console.log(`Failed to remove document`);
            }
          } finally {
            store.close();
          }
        });

      // --- openclaw kb search <query> ---
      kb.command("search")
        .description("Search the knowledge base")
        .argument("<query>", "Search query")
        .option("--top <n>", "Number of results", "5")
        .action(async (query: string, opts: { top: string }) => {
          await store.open();
          try {
            const topK = parseInt(opts.top, 10) || config.search.topK;
            const queryVec = await embedder.embed(query);
            const results = await store.search(queryVec, query, {
              topK,
              minScore: config.search.minScore,
              vectorWeight: config.search.vectorWeight,
              textWeight: config.search.textWeight,
            });
            if (results.length === 0) {
              console.log("No results found.");
              return;
            }
            console.log(`\nFound ${results.length} result(s):\n`);
            for (const r of results) {
              console.log(
                `  [${(r.score * 100).toFixed(0)}%] ${r.docTitle} (lines ${r.startLine}-${r.endLine})`,
              );
              const preview = r.chunkText.slice(0, 150).replace(/\n/g, " ");
              console.log(`       ${preview}${r.chunkText.length > 150 ? "..." : ""}`);
              console.log();
            }
          } finally {
            store.close();
          }
        });

      // --- openclaw kb status ---
      kb.command("status")
        .description("Show knowledge base status")
        .action(async () => {
          await store.open();
          try {
            const stats = await store.stats();
            console.log("\nRAG Knowledge Base Status");
            console.log("─".repeat(40));
            console.log(`  Documents:    ${stats.documents}`);
            console.log(`  Chunks:       ${stats.chunks}`);
            console.log(`  FTS (BM25):   ${stats.ftsEnabled ? "enabled" : "disabled"}`);
            console.log(`  Embedder:     ${config.embedding.model} @ ${config.embedding.baseUrl}`);
            console.log(`  Dimensions:   ${config.embedding.dimensions}`);
            console.log(`  DB Path:      ${config.dbPath}`);
            console.log(`  Tool:         kb_search (agentic)`);
            console.log(`  Query Rewrite:${config.queryRewrite.enabled ? " on" : " off"}`);
            console.log();
          } finally {
            store.close();
          }
        });

      // --- openclaw kb setup ---
      kb.command("setup")
        .description(
          "Print recommended config for built-in memory search (Ollama nomic-embed-text)",
        )
        .action(() => {
          console.log("\nRecommended memorySearch config for ~/.openclaw/openclaw.json:\n");
          console.log("Add this under agents.defaults:\n");
          console.log(JSON.stringify({ memorySearch: RECOMMENDED_MEMORY_SEARCH_CONFIG }, null, 2));
          console.log(
            "\nThis configures the built-in memory system to use Ollama nomic-embed-text",
          );
          console.log("with hybrid (vector + BM25) search for optimal recall.");
          console.log("\nMake sure Ollama is running: ollama serve");
          console.log("And the model is pulled: ollama pull nomic-embed-text\n");
        });
    },
    { commands: ["kb"] },
  );
}
