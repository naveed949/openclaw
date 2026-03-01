import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Chunk } from "./chunker.js";

type Database = ReturnType<typeof import("node:sqlite").DatabaseSync.prototype.constructor>;

export type KbDocument = {
  id: string;
  title: string;
  sourcePath: string;
  sourceType: string;
  ingestedAt: number;
  contentHash: string;
  chunkCount: number;
};

export type KbSearchResult = {
  docId: string;
  docTitle: string;
  chunkText: string;
  startLine: number;
  endLine: number;
  score: number;
  source: string;
};

export class KbStore {
  private db: InstanceType<typeof import("node:sqlite").DatabaseSync> | null = null;
  private ftsAvailable = false;

  constructor(private readonly dbPath: string) {}

  async open(): Promise<void> {
    if (this.db) return;

    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });

    const { DatabaseSync } = await import("node:sqlite");
    this.db = new DatabaseSync(this.dbPath);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kb_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_path TEXT NOT NULL,
        source_type TEXT NOT NULL,
        ingested_at INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        chunk_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS kb_chunks (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        text TEXT NOT NULL,
        hash TEXT NOT NULL,
        embedding TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(doc_id);
    `);

    // Try to create FTS5 virtual table for BM25 keyword search
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
          id UNINDEXED,
          doc_id UNINDEXED,
          text,
          content='kb_chunks',
          content_rowid='rowid'
        );
      `);
      this.ftsAvailable = true;
    } catch {
      this.ftsAvailable = false;
    }
  }

  private ensureDb(): NonNullable<typeof this.db> {
    if (!this.db) throw new Error("KbStore not opened. Call open() first.");
    return this.db;
  }

  async insertDocument(params: {
    title: string;
    sourcePath: string;
    sourceType: string;
    contentHash: string;
    chunks: Chunk[];
    embeddings: number[][];
  }): Promise<string> {
    const db = this.ensureDb();
    const docId = crypto.randomUUID();
    const now = Date.now();

    db.exec("BEGIN TRANSACTION");
    try {
      db.prepare(
        `INSERT INTO kb_documents (id, title, source_path, source_type, ingested_at, content_hash, chunk_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        docId,
        params.title,
        params.sourcePath,
        params.sourceType,
        now,
        params.contentHash,
        params.chunks.length,
      );

      const insertChunk = db.prepare(
        `INSERT INTO kb_chunks (id, doc_id, start_line, end_line, text, hash, embedding)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );

      for (let i = 0; i < params.chunks.length; i++) {
        const chunk = params.chunks[i]!;
        const embedding = params.embeddings[i];
        const chunkId = crypto.randomUUID();
        insertChunk.run(
          chunkId,
          docId,
          chunk.startLine,
          chunk.endLine,
          chunk.text,
          chunk.hash,
          embedding ? JSON.stringify(embedding) : null,
        );
      }

      if (this.ftsAvailable) {
        this.rebuildFts(db);
      }

      db.exec("COMMIT");
      return docId;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  async removeDocument(docId: string): Promise<boolean> {
    const db = this.ensureDb();
    db.exec("BEGIN TRANSACTION");
    try {
      db.prepare("DELETE FROM kb_chunks WHERE doc_id = ?").run(docId);
      const result = db.prepare("DELETE FROM kb_documents WHERE id = ?").run(docId);
      if (this.ftsAvailable) {
        this.rebuildFts(db);
      }
      db.exec("COMMIT");
      return (result as { changes: number }).changes > 0;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  async listDocuments(): Promise<KbDocument[]> {
    const db = this.ensureDb();
    const rows = db
      .prepare(
        `SELECT id, title, source_path, source_type, ingested_at, content_hash, chunk_count
         FROM kb_documents ORDER BY ingested_at DESC`,
      )
      .all() as Array<{
      id: string;
      title: string;
      source_path: string;
      source_type: string;
      ingested_at: number;
      content_hash: string;
      chunk_count: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      sourcePath: r.source_path,
      sourceType: r.source_type,
      ingestedAt: r.ingested_at,
      contentHash: r.content_hash,
      chunkCount: r.chunk_count,
    }));
  }

  async getDocumentByHash(hash: string): Promise<KbDocument | null> {
    const db = this.ensureDb();
    const row = db.prepare("SELECT * FROM kb_documents WHERE content_hash = ? LIMIT 1").get(hash) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      title: row.title as string,
      sourcePath: row.source_path as string,
      sourceType: row.source_type as string,
      ingestedAt: row.ingested_at as number,
      contentHash: row.content_hash as string,
      chunkCount: row.chunk_count as number,
    };
  }

  /**
   * Hybrid search: vector similarity + BM25 keyword matching.
   * Falls back to vector-only if FTS5 is unavailable.
   */
  async search(
    queryVec: number[],
    queryText: string,
    opts: { topK: number; minScore: number; vectorWeight: number; textWeight: number },
  ): Promise<KbSearchResult[]> {
    const db = this.ensureDb();
    const candidateLimit = opts.topK * 4;

    // Vector search via in-memory cosine similarity
    const vectorResults = this.vectorSearch(db, queryVec, candidateLimit);

    // BM25 keyword search (if FTS available)
    const keywordResults = this.ftsAvailable
      ? this.keywordSearch(db, queryText, candidateLimit)
      : [];

    // Merge with weighted scoring
    const merged = mergeResults(vectorResults, keywordResults, opts);

    return merged.filter((r) => r.score >= opts.minScore).slice(0, opts.topK);
  }

  async stats(): Promise<{ documents: number; chunks: number; ftsEnabled: boolean }> {
    const db = this.ensureDb();
    const docCount = (db.prepare("SELECT COUNT(*) as c FROM kb_documents").get() as { c: number })
      .c;
    const chunkCount = (db.prepare("SELECT COUNT(*) as c FROM kb_chunks").get() as { c: number }).c;
    return { documents: docCount, chunks: chunkCount, ftsEnabled: this.ftsAvailable };
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private vectorSearch(
    db: NonNullable<typeof this.db>,
    queryVec: number[],
    limit: number,
  ): Array<{
    chunkId: string;
    docId: string;
    docTitle: string;
    text: string;
    startLine: number;
    endLine: number;
    score: number;
    source: string;
  }> {
    const rows = db
      .prepare(
        `SELECT c.id, c.doc_id, c.text, c.start_line, c.end_line, c.embedding, d.title, d.source_path
         FROM kb_chunks c JOIN kb_documents d ON c.doc_id = d.id
         WHERE c.embedding IS NOT NULL`,
      )
      .all() as Array<{
      id: string;
      doc_id: string;
      text: string;
      start_line: number;
      end_line: number;
      embedding: string;
      title: string;
      source_path: string;
    }>;

    const scored = rows
      .map((r) => {
        const vec = parseEmbedding(r.embedding);
        return {
          chunkId: r.id,
          docId: r.doc_id,
          docTitle: r.title,
          text: r.text,
          startLine: r.start_line,
          endLine: r.end_line,
          score: cosineSimilarity(queryVec, vec),
          source: r.source_path,
        };
      })
      .filter((r) => Number.isFinite(r.score));

    return scored.toSorted((a, b) => b.score - a.score).slice(0, limit);
  }

  private keywordSearch(
    db: NonNullable<typeof this.db>,
    query: string,
    limit: number,
  ): Array<{
    chunkId: string;
    docId: string;
    docTitle: string;
    text: string;
    startLine: number;
    endLine: number;
    score: number;
    source: string;
  }> {
    const ftsQuery = buildFtsQuery(query);
    if (!ftsQuery) return [];

    try {
      const rows = db
        .prepare(
          `SELECT f.id, f.doc_id, f.text, c.start_line, c.end_line, d.title, d.source_path,
                  bm25(kb_chunks_fts) AS rank
           FROM kb_chunks_fts f
           JOIN kb_chunks c ON c.id = f.id
           JOIN kb_documents d ON d.id = f.doc_id
           WHERE kb_chunks_fts MATCH ?
           ORDER BY rank ASC LIMIT ?`,
        )
        .all(ftsQuery, limit) as Array<{
        id: string;
        doc_id: string;
        text: string;
        start_line: number;
        end_line: number;
        title: string;
        source_path: string;
        rank: number;
      }>;

      return rows.map((r) => ({
        chunkId: r.id,
        docId: r.doc_id,
        docTitle: r.title,
        text: r.text,
        startLine: r.start_line,
        endLine: r.end_line,
        score: bm25RankToScore(r.rank),
        source: r.source_path,
      }));
    } catch {
      return [];
    }
  }

  private rebuildFts(db: NonNullable<typeof this.db>): void {
    try {
      db.exec("DELETE FROM kb_chunks_fts");
      db.exec(
        `INSERT INTO kb_chunks_fts(id, doc_id, text)
         SELECT id, doc_id, text FROM kb_chunks`,
      );
    } catch {
      // FTS rebuild failure is non-fatal
    }
  }
}

function parseEmbedding(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw) as number[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function buildFtsQuery(raw: string): string | null {
  const tokens =
    raw
      .match(/[\p{L}\p{N}_]+/gu)
      ?.map((t) => t.trim())
      .filter(Boolean) ?? [];
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t.replaceAll('"', "")}"`).join(" AND ");
}

function bm25RankToScore(rank: number): number {
  const normalized = Number.isFinite(rank) ? Math.max(0, rank) : 999;
  return 1 / (1 + normalized);
}

type ScoredResult = {
  chunkId: string;
  docId: string;
  docTitle: string;
  text: string;
  startLine: number;
  endLine: number;
  score: number;
  source: string;
};

function mergeResults(
  vectorResults: ScoredResult[],
  keywordResults: ScoredResult[],
  opts: { vectorWeight: number; textWeight: number },
): KbSearchResult[] {
  const byChunk = new Map<
    string,
    { vectorScore: number; textScore: number; result: ScoredResult }
  >();

  for (const r of vectorResults) {
    byChunk.set(r.chunkId, { vectorScore: r.score, textScore: 0, result: r });
  }

  for (const r of keywordResults) {
    const existing = byChunk.get(r.chunkId);
    if (existing) {
      existing.textScore = r.score;
    } else {
      byChunk.set(r.chunkId, { vectorScore: 0, textScore: r.score, result: r });
    }
  }

  return Array.from(byChunk.values())
    .map(({ vectorScore, textScore, result }) => ({
      docId: result.docId,
      docTitle: result.docTitle,
      chunkText: result.text,
      startLine: result.startLine,
      endLine: result.endLine,
      score: opts.vectorWeight * vectorScore + opts.textWeight * textScore,
      source: result.source,
    }))
    .toSorted((a, b) => b.score - a.score);
}
