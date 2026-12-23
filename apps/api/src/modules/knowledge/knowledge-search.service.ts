import { prisma, type Prisma } from '@neqtra/database';
import {
  embedTexts,
  rankKnowledgeChunks,
  type EmbeddingProviderConfig,
  type KnowledgeCitation,
} from '@neqtra/ai-engine';
import { aiProviderFetch, resolveEmbeddingProviderConfig } from '../ai/ai.runtime.js';
import { logger } from '../../lib/logger.js';

/**
 * A neural embedding is stored in KnowledgeChunk.embeddingJson as `{ model, vector }`.
 * The older local hashed embedding is stored as a bare 64-number array.
 */
interface StoredNeuralEmbedding {
  model: string;
  vector: number[];
}

function readNeural(json: Prisma.JsonValue | null): StoredNeuralEmbedding | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const { model, vector } = json as Record<string, unknown>;
  return typeof model === 'string' && Array.isArray(vector)
    ? { model, vector: vector as number[] }
    : null;
}

function readLocal(json: Prisma.JsonValue | null): number[] | null {
  return Array.isArray(json) ? (json as number[]) : null;
}

/** Most chunks a single search ranks. Ranking runs in memory and stays fast well past this. */
const MAX_CANDIDATES = 2_000;

const queryCache = new Map<string, { vector: number[]; model: string; at: number }>();
const QUERY_CACHE_TTL_MS = 10 * 60 * 1000;
const QUERY_CACHE_MAX = 500;

async function embedQuery(
  organizationId: string,
  config: EmbeddingProviderConfig,
  query: string
): Promise<{ vector: number[]; model: string } | null> {
  const key = `${organizationId}:${config.providerType}:${config.modelKey ?? ''}:${query}`;
  const hit = queryCache.get(key);
  if (hit && Date.now() - hit.at < QUERY_CACHE_TTL_MS) return hit;
  try {
    const { model, vectors } = await embedTexts(config, [query], aiProviderFetch);
    const entry = { vector: vectors[0], model, at: Date.now() };
    if (queryCache.size >= QUERY_CACHE_MAX) {
      const oldest = queryCache.keys().next().value;
      if (oldest) queryCache.delete(oldest);
    }
    queryCache.set(key, entry);
    return entry;
  } catch (err) {
    logger.warn(
      { organizationId, providerType: config.providerType, err: err instanceof Error ? err.message : err },
      'Query embedding failed; using local knowledge ranking'
    );
    return null;
  }
}

/**
 * Searches a workspace's READY knowledge. Uses the organization's embedding model when one is
 * available and the chunks were embedded with it; otherwise ranks with the local hashed method.
 */
export async function searchKnowledge(input: {
  organizationId: string;
  /** Omit only for organization-wide API keys; every app request passes its workspace. */
  workspaceId?: string | null;
  query: string;
  topK?: number;
}): Promise<KnowledgeCitation[]> {
  const chunks = await prisma.knowledgeChunk.findMany({
    where: {
      organizationId: input.organizationId,
      document: {
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        status: 'READY',
      },
    },
    include: { document: { select: { id: true, title: true } } },
    orderBy: [{ createdAt: 'desc' }, { chunkIndex: 'asc' }],
    take: MAX_CANDIDATES,
  });
  if (!chunks.length || !input.query.trim()) return [];

  const neuralModels = new Set(
    chunks.map((c) => readNeural(c.embeddingJson)?.model).filter((m): m is string => Boolean(m))
  );
  let query: { vector: number[]; model: string } | null = null;
  if (neuralModels.size) {
    const config = await resolveEmbeddingProviderConfig(input.organizationId).catch(() => null);
    if (config) query = await embedQuery(input.organizationId, config, input.query);
  }

  return rankKnowledgeChunks(
    input.query,
    chunks.map((c) => {
      const neural = readNeural(c.embeddingJson);
      return {
        documentId: c.document.id,
        documentTitle: c.document.title,
        chunkIndex: c.chunkIndex,
        content: c.content,
        // Only vectors from the query's model are comparable with it
        embedding:
          neural && query && neural.model === query.model ? neural.vector : readLocal(c.embeddingJson),
      };
    }),
    input.topK ?? 4,
    query?.vector ?? null
  );
}

/**
 * Embeds a document's chunks with the organization's embedding model, replacing the local
 * hashed vectors. Does nothing when no embedding provider is set up. Never throws.
 */
export async function embedDocumentChunks(organizationId: string, documentId: string): Promise<{
  embedded: number;
  model: string | null;
}> {
  try {
    const config = await resolveEmbeddingProviderConfig(organizationId);
    if (!config) return { embedded: 0, model: null };
    const chunks = await prisma.knowledgeChunk.findMany({
      where: { organizationId, documentId },
      select: { id: true, content: true },
      orderBy: { chunkIndex: 'asc' },
    });
    if (!chunks.length) return { embedded: 0, model: null };

    const { model, vectors } = await embedTexts(
      config,
      chunks.map((c) => c.content),
      aiProviderFetch
    );
    await prisma.$transaction(
      chunks.map((c, i) =>
        prisma.knowledgeChunk.update({
          where: { id: c.id },
          data: {
            embeddingJson: {
              model,
              vector: vectors[i].map((v) => Number(v.toFixed(6))),
            } as Prisma.InputJsonValue,
          },
        })
      )
    );
    logger.info({ organizationId, documentId, chunks: chunks.length, model }, 'Knowledge chunks embedded');
    return { embedded: chunks.length, model };
  } catch (err) {
    logger.warn(
      { organizationId, documentId, err: err instanceof Error ? err.message : err },
      'Knowledge embedding failed; document keeps local ranking'
    );
    return { embedded: 0, model: null };
  }
}
