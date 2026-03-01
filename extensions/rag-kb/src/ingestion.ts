import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { chunkText } from "./chunker.js";
import type { Embedder } from "./embedder.js";
import type { KbStore } from "./kb-store.js";

export type IngestResult = {
  docId: string;
  title: string;
  chunks: number;
  skipped: boolean;
  reason?: string;
};

type SourceType = "text" | "markdown" | "code" | "pdf" | "web";

/**
 * Ingest a file or URL into the knowledge base.
 * Detects source type from extension/protocol, extracts text, chunks, embeds, and stores.
 */
export async function ingestSource(
  source: string,
  store: KbStore,
  embedder: Embedder,
  opts?: { title?: string; force?: boolean },
): Promise<IngestResult> {
  const isUrl = /^https?:\/\//i.test(source);
  const sourceType = isUrl ? "web" : detectFileType(source);
  const title = opts?.title ?? (isUrl ? source : path.basename(source));

  const text = isUrl ? await fetchWebPage(source) : await extractText(source, sourceType);

  if (!text || text.trim().length < 10) {
    return { docId: "", title, chunks: 0, skipped: true, reason: "No extractable content" };
  }

  const contentHash = crypto.createHash("sha256").update(text).digest("hex");

  // Skip if already ingested (unless force)
  if (!opts?.force) {
    const existing = await store.getDocumentByHash(contentHash);
    if (existing) {
      return {
        docId: existing.id,
        title: existing.title,
        chunks: existing.chunkCount,
        skipped: true,
        reason: `Already ingested as "${existing.title}"`,
      };
    }
  }

  const chunks = chunkText(text);
  if (chunks.length === 0) {
    return { docId: "", title, chunks: 0, skipped: true, reason: "Content too short to chunk" };
  }

  const embeddings = await embedder.embedBatch(chunks.map((c) => c.text));

  const docId = await store.insertDocument({
    title,
    sourcePath: source,
    sourceType,
    contentHash,
    chunks,
    embeddings,
  });

  return { docId, title, chunks: chunks.length, skipped: false };
}

function detectFileType(filePath: string): SourceType {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".md" || ext === ".mdx") return "markdown";
  if (ext === ".pdf") return "pdf";
  if (ext === ".txt" || ext === ".text" || ext === ".log") return "text";
  // Common code extensions
  const codeExts = new Set([
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".py",
    ".rs",
    ".go",
    ".java",
    ".c",
    ".cpp",
    ".h",
    ".hpp",
    ".cs",
    ".rb",
    ".php",
    ".swift",
    ".kt",
    ".kts",
    ".scala",
    ".sh",
    ".bash",
    ".zsh",
    ".yaml",
    ".yml",
    ".toml",
    ".json",
    ".xml",
    ".html",
    ".css",
    ".scss",
    ".sql",
    ".r",
    ".lua",
    ".vim",
    ".el",
    ".clj",
    ".hs",
    ".ex",
    ".exs",
    ".erl",
  ]);
  if (codeExts.has(ext)) return "code";
  return "text";
}

async function extractText(filePath: string, sourceType: SourceType): Promise<string> {
  if (sourceType === "pdf") {
    return extractPdfText(filePath);
  }
  return fs.readFile(filePath, "utf-8");
}

async function extractPdfText(filePath: string): Promise<string> {
  // Try pdf-parse (optional dependency)
  try {
    const pdfParse = await import("pdf-parse");
    const buffer = await fs.readFile(filePath);
    const parse =
      typeof pdfParse === "function"
        ? pdfParse
        : (pdfParse as { default: typeof pdfParse }).default;
    const result = await parse(buffer);
    return result.text;
  } catch {
    throw new Error(`PDF parsing failed. Install pdf-parse for PDF support: npm install pdf-parse`);
  }
}

async function fetchWebPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "OpenClaw-RAG-KB/1.0" },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  const body = await res.text();

  if (contentType.includes("text/html")) {
    return stripHtml(body);
  }
  return body;
}

/**
 * Basic HTML-to-text conversion: strips tags, decodes common entities,
 * collapses whitespace. Good enough for KB ingestion without heavy deps.
 */
function stripHtml(html: string): string {
  let text = html;
  // Remove script/style blocks
  text = text.replace(/<script[\s\S]*?<\/script>/gi, "");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, "");
  text = text.replace(/<header[\s\S]*?<\/header>/gi, "");
  text = text.replace(/<footer[\s\S]*?<\/footer>/gi, "");
  // Convert block elements to newlines
  text = text.replace(/<\/(p|div|li|h[1-6]|tr|br\s*\/?)>/gi, "\n");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  // Strip remaining tags
  text = text.replace(/<[^>]+>/g, "");
  // Decode HTML entities
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
  // Collapse whitespace
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}
