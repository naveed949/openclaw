import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk";
import { registerCli } from "./src/cli.js";
import { resolveConfig } from "./src/config.js";
import { createEmbedder } from "./src/embedder.js";
import { registerHooks } from "./src/hooks.js";
import { KbStore } from "./src/kb-store.js";

const plugin = {
  id: "rag-kb",
  name: "RAG Knowledge Base",
  description: "Agentic RAG layer with kb_search tool, document ingestion, and query rewriting",
  configSchema: emptyPluginConfigSchema(),

  register(api: OpenClawPluginApi) {
    const config = resolveConfig(api.pluginConfig);

    const dbDir = config.dbPath.startsWith("~")
      ? config.dbPath.replace(/^~/, process.env.HOME ?? "")
      : config.dbPath;
    const dbPath = path.join(dbDir, "kb.sqlite");

    const store = new KbStore(dbPath);
    const embedder = createEmbedder(config.embedding);

    // Register agentic kb_search tool + query rewrite hook
    registerHooks(api, config, store, embedder);

    // Register CLI commands (kb ingest/list/remove/search/status/setup)
    registerCli(api, config, store, embedder);

    // Lazy-open the store when the gateway starts (tool needs it)
    api.on("gateway_start", async () => {
      try {
        await store.open();
        const stats = await store.stats();
        api.logger.info(
          `rag-kb: KB ready (${stats.documents} docs, ${stats.chunks} chunks, FTS: ${stats.ftsEnabled})`,
        );
      } catch (err) {
        api.logger.warn(`rag-kb: failed to open KB store: ${String(err)}`);
      }
    });

    api.on("gateway_stop", async () => {
      store.close();
    });

    api.logger.info(
      `rag-kb: registered (embedder: ${config.embedding.model}, query rewrite: ${config.queryRewrite.enabled})`,
    );
  },
};

export default plugin;
