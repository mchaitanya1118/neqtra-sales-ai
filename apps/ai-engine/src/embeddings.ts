import { AIProviderError, type ProviderFetch } from './providers.js';
import type { ProviderKind } from './types.js';

/** Default embedding model per provider. Anthropic has no embeddings API, so it is absent. */
export const DEFAULT_EMBEDDING_MODELS: Partial<Record<ProviderKind, string>> = {
  OPENAI: 'text-embedding-3-small',
  OPENAI_COMPATIBLE: 'text-embedding-3-small',
  GEMINI: 'gemini-embedding-001',
  OLLAMA: 'nomic-embed-text',
};

export interface EmbeddingProviderConfig {
  providerType: ProviderKind;
  apiKey?: string | null;
  baseUrl?: string | null;
  modelKey?: string | null;
  timeoutMs?: number;
}

export interface EmbeddingResult {
  /** `<provider>:<model>`; vectors from different models must never be compared. */
  model: string;
  vectors: number[][];
}

const BATCH_SIZE = 64;
/** Long chunks are cut so a single input never exceeds provider limits. */
const MAX_INPUT_CHARS = 8_000;

export function supportsEmbeddings(providerType: ProviderKind): boolean {
  return Boolean(DEFAULT_EMBEDDING_MODELS[providerType]);
}

export function embeddingModelId(config: EmbeddingProviderConfig): string | null {
  const model = config.modelKey || DEFAULT_EMBEDDING_MODELS[config.providerType];
  return model ? `${config.providerType.toLowerCase()}:${model}` : null;
}

function normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm > 0 ? vec.map((v) => v / norm) : vec;
}

async function failure(providerType: ProviderKind, res: Response): Promise<AIProviderError> {
  const text = await res.text().catch(() => res.statusText);
  return new AIProviderError(providerType, res.status, text.slice(0, 240));
}

async function embedBatch(
  config: EmbeddingProviderConfig,
  model: string,
  inputs: string[],
  fetchImpl: ProviderFetch
): Promise<number[][]> {
  const { providerType } = config;
  const ctx = { providerType };
  const signal = AbortSignal.timeout(config.timeoutMs ?? 30_000);

  if (providerType === 'OPENAI' || providerType === 'OPENAI_COMPATIBLE') {
    if (!config.apiKey && providerType === 'OPENAI') {
      throw new AIProviderError(providerType, 0, 'API key is not configured');
    }
    const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetchImpl(
      `${baseUrl}/embeddings`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify({ model, input: inputs }),
        signal,
      },
      ctx
    );
    if (!res.ok) throw await failure(providerType, res);
    const data = (await res.json()) as { data?: Array<{ index: number; embedding: number[] }> };
    const rows = [...(data.data ?? [])].sort((a, b) => a.index - b.index);
    return rows.map((r) => r.embedding);
  }

  if (providerType === 'GEMINI') {
    if (!config.apiKey) throw new AIProviderError(providerType, 0, 'API key is not configured');
    const baseUrl = (config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
    const res = await fetchImpl(
      `${baseUrl}/models/${encodeURIComponent(model)}:batchEmbedContents`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
        body: JSON.stringify({
          requests: inputs.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
          })),
        }),
        signal,
      },
      ctx
    );
    if (!res.ok) throw await failure(providerType, res);
    const data = (await res.json()) as { embeddings?: Array<{ values: number[] }> };
    return (data.embeddings ?? []).map((e) => e.values);
  }

  if (providerType === 'OLLAMA') {
    const baseUrl = (config.baseUrl || 'http://localhost:11434').replace(/\/$/, '');
    const res = await fetchImpl(
      `${baseUrl}/api/embed`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: inputs }),
        signal,
      },
      ctx
    );
    if (!res.ok) throw await failure(providerType, res);
    const data = (await res.json()) as { embeddings?: number[][] };
    return data.embeddings ?? [];
  }

  throw new AIProviderError(providerType, 0, `${providerType} does not offer embeddings`);
}

/**
 * Turns texts into unit-length embedding vectors with the provider's embedding model.
 * Throws AIProviderError on any provider failure; the caller decides whether to fall back.
 */
export async function embedTexts(
  config: EmbeddingProviderConfig,
  texts: string[],
  fetchImpl: ProviderFetch
): Promise<EmbeddingResult> {
  const model = config.modelKey || DEFAULT_EMBEDDING_MODELS[config.providerType];
  const id = embeddingModelId(config);
  if (!model || !id) {
    throw new AIProviderError(config.providerType, 0, `${config.providerType} does not offer embeddings`);
  }
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE).map((t) => t.slice(0, MAX_INPUT_CHARS));
    const out = await embedBatch(config, model, batch, fetchImpl);
    if (out.length !== batch.length) {
      throw new AIProviderError(config.providerType, 502, 'Embedding count did not match input count');
    }
    vectors.push(...out.map(normalize));
  }
  return { model: id, vectors };
}
