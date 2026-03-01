import crypto from "node:crypto";

export type Chunk = {
  text: string;
  startLine: number;
  endLine: number;
  hash: string;
};

const DEFAULT_CHUNK_TOKENS = 400;
const DEFAULT_OVERLAP_TOKENS = 80;
const CHARS_PER_TOKEN = 4;

/**
 * Chunks text content into overlapping segments.
 * Mirrors OpenClaw's built-in chunking strategy for consistency.
 */
export function chunkText(content: string, opts?: { tokens?: number; overlap?: number }): Chunk[] {
  const maxChars = Math.max(32, (opts?.tokens ?? DEFAULT_CHUNK_TOKENS) * CHARS_PER_TOKEN);
  const overlapChars = Math.max(0, (opts?.overlap ?? DEFAULT_OVERLAP_TOKENS) * CHARS_PER_TOKEN);
  const lines = content.split("\n");

  if (lines.length === 0) return [];

  const chunks: Chunk[] = [];
  let current: Array<{ line: string; lineNo: number }> = [];
  let currentChars = 0;

  const flush = () => {
    if (current.length === 0) return;
    const first = current[0]!;
    const last = current[current.length - 1]!;
    const text = current.map((e) => e.line).join("\n");
    chunks.push({
      text,
      startLine: first.lineNo,
      endLine: last.lineNo,
      hash: hashText(text),
    });
  };

  const carryOverlap = () => {
    if (overlapChars <= 0 || current.length === 0) {
      current = [];
      currentChars = 0;
      return;
    }
    let acc = 0;
    const kept: typeof current = [];
    for (let i = current.length - 1; i >= 0; i--) {
      const entry = current[i]!;
      acc += entry.line.length + 1;
      kept.unshift(entry);
      if (acc >= overlapChars) break;
    }
    current = kept;
    currentChars = kept.reduce((sum, e) => sum + e.line.length + 1, 0);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;
    const lineSize = line.length + 1;

    if (currentChars + lineSize > maxChars && current.length > 0) {
      flush();
      carryOverlap();
    }
    current.push({ line, lineNo });
    currentChars += lineSize;
  }

  flush();
  return chunks;
}

function hashText(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}
