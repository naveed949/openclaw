# RAG Knowledge Base (OpenClaw plugin)

Agentic RAG plugin that gives OpenClaw a `kb_search` tool for on-demand knowledge base retrieval.

## What this does

- **Agentic retrieval**: registers a `kb_search` tool that the agent calls when it decides it needs KB context. The agent reasons about _whether_ to search, _what_ to search for, and _how_ to use the results — no blind injection every turn.
- **Knowledge Base**: ingest documents (text, markdown, code, PDF, web pages) into a local SQLite store with vector + BM25 hybrid search.
- **Query rewriting**: intercepts `memory_search` tool calls and rewrites the query with expanded keywords for better recall on the built-in memory system.

### Pipeline RAG vs Agentic RAG

Pipeline RAG injects context into every prompt regardless of whether it's needed, burning tokens on irrelevant turns. This plugin uses agentic RAG: the agent has a `kb_search` tool and decides when to call it. This means:

- Zero retrieval overhead on turns that don't need KB context
- The agent can do multi-hop retrieval (search, read results, refine, search again)
- Search queries are formulated by the agent with full conversation context
- Token usage scales with actual need, not message count

## Enable

```bash
openclaw plugins enable rag-kb
```

Restart the Gateway after enabling.

```bash
openclaw gateway restart
```

## Prerequisites

Make sure Ollama is running with the embedding model pulled:

```bash
ollama serve
ollama pull nomic-embed-text
```

The plugin defaults to Ollama `nomic-embed-text` at `http://localhost:11434/v1`. This can be changed via plugin config to any OpenAI-compatible embedding API.

## Ingest documents

```bash
# Ingest a local file
openclaw kb ingest ~/docs/architecture.md

# Ingest with a custom title
openclaw kb ingest ./api-spec.yaml --title "API Specification"

# Ingest a web page
openclaw kb ingest https://docs.example.com/guide

# Re-ingest (overwrite duplicate detection)
openclaw kb ingest ./notes.txt --force
```

Supported formats: `.md`, `.txt`, `.ts`, `.py`, `.go`, `.rs`, `.json`, `.yaml`, `.html`, `.pdf` (requires `pdf-parse`), and web URLs.

## Manage the knowledge base

```bash
# List all ingested documents
openclaw kb list

# Search the KB from CLI
openclaw kb search "authentication flow"

# Remove a document by ID (or prefix)
openclaw kb remove a1b2c3d4

# Show KB status and config
openclaw kb status
```

## How the agent uses it

Once documents are ingested, the agent has access to `kb_search`. It will call it when the conversation requires knowledge from your ingested documents. Example agent behavior:

1. User asks a question about a topic in the KB
2. Agent decides it needs context and calls `kb_search` with a targeted query
3. Agent receives ranked chunks from relevant documents
4. Agent reasons over the results and formulates a response
5. If the first search wasn't sufficient, the agent can search again with a refined query

## Configure

Plugin config goes in `~/.openclaw/openclaw.json` under `plugins.config.rag-kb`:

```json
{
  "plugins": {
    "config": {
      "rag-kb": {
        "embedding": {
          "baseUrl": "http://localhost:11434/v1",
          "model": "nomic-embed-text",
          "apiKey": "ollama",
          "dimensions": 768
        },
        "search": {
          "topK": 5,
          "minScore": 0.3,
          "vectorWeight": 0.6,
          "textWeight": 0.4
        },
        "queryRewrite": {
          "enabled": true
        },
        "dbPath": "~/.openclaw/rag-kb"
      }
    }
  }
}
```

### Embedding providers

The plugin calls any OpenAI-compatible `/v1/embeddings` endpoint. Examples:

| Provider | `baseUrl`                   | `model`                  | `dimensions` |
| -------- | --------------------------- | ------------------------ | ------------ |
| Ollama   | `http://localhost:11434/v1` | `nomic-embed-text`       | 768          |
| OpenAI   | `https://api.openai.com/v1` | `text-embedding-3-small` | 1536         |
| LiteLLM  | `http://localhost:4000/v1`  | any                      | varies       |

## Built-in memory search setup

For the best experience, also configure the built-in OpenClaw memory search to use Ollama:

```bash
openclaw kb setup
```

This prints the recommended `memorySearch` config to add to `~/.openclaw/openclaw.json` under `agents.defaults`.

## Notes

- The KB database lives at `~/.openclaw/rag-kb/kb.sqlite` (configurable via `dbPath`).
- PDF support requires the optional `pdf-parse` package (`npm install pdf-parse` in the extension directory).
- The plugin does not modify any core OpenClaw files; it uses the standard hook and tool registration system.
- The `kb_search` tool is available to the agent alongside built-in tools like `memory_search`, `exec`, etc.
