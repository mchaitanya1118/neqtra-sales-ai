import type { KnowledgeCitation } from './types.js';

export interface TextChunk {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  embedding: number[];
}

const EMBEDDING_DIM = 64;

/**
 * Splits a document into overlapping semantic chunks for RAG retrieval.
 */
export function chunkText(text: string, maxChars = 700, overlap = 120): TextChunk[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const chunks: TextChunk[] = [];
  let start = 0;
  let index = 0;

  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const breakPoint = clean.lastIndexOf(' ', end);
      if (breakPoint > start + Math.floor(maxChars * 0.6)) {
        end = breakPoint;
      }
    }
    const slice = clean.slice(start, end).trim();
    if (slice) {
      chunks.push({
        chunkIndex: index++,
        content: slice,
        tokenCount: Math.ceil(slice.split(/\s+/).length * 1.3),
        embedding: computeLocalEmbedding(slice),
      });
    }
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }

  return chunks;
}

/**
 * Lightweight deterministic feature-hashing normalized vector embedding
 * used for local semantic/lexical vector similarity when no external embedding API key is set.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);

  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % EMBEDDING_DIM;
    vec[idx] += 1;
  }

  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm > 0 ? vec.map((v) => Number((v / norm).toFixed(5))) : vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function rankKnowledgeChunks(
  query: string,
  candidates: Array<{
    documentId: string;
    documentTitle: string;
    chunkIndex: number;
    content: string;
    embedding?: number[] | null;
  }>,
  topK = 4,
  /**
   * A neural embedding of the query. When given, chunks whose embedding has the same length
   * (from the same model, which the caller ensures) are compared against it; others fall back
   * to the local hashed embedding.
   */
  queryEmbedding?: number[] | null
): KnowledgeCitation[] {
  const localQueryVec = computeLocalEmbedding(query);
  const neuralDim = queryEmbedding?.length ?? 0;
  const queryTerms = new Set(
    query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );

  const scored = candidates.map((c) => {
    const hasNeural =
      neuralDim > 0 && Array.isArray(c.embedding) && c.embedding.length === neuralDim;
    const vecSim = hasNeural
      ? Math.max(0, cosineSimilarity(queryEmbedding!, c.embedding!))
      : cosineSimilarity(
          localQueryVec,
          Array.isArray(c.embedding) && c.embedding.length === EMBEDDING_DIM
            ? c.embedding
            : computeLocalEmbedding(c.content)
        );

    // Hybrid keyword overlap boost for exact product/pricing terms
    const lower = c.content.toLowerCase();
    let termHits = 0;
    for (const term of queryTerms) {
      if (lower.includes(term)) termHits++;
    }
    const lexSim = queryTerms.size > 0 ? termHits / queryTerms.size : 0;
    // Neural similarity understands meaning, so it carries more weight than the hashed one
    const score = Number(
      (hasNeural ? vecSim * 0.8 + lexSim * 0.2 : vecSim * 0.65 + lexSim * 0.35).toFixed(4)
    );

    return {
      documentId: c.documentId,
      documentTitle: c.documentTitle,
      chunkIndex: c.chunkIndex,
      score,
      excerpt: c.content.slice(0, 260),
    };
  });

  return scored
    .filter((s) => s.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
