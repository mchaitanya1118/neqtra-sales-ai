import { describe, expect, it } from 'vitest';
import {
  AIProviderError,
  embedTexts,
  embeddingModelId,
  rankKnowledgeChunks,
  supportsEmbeddings,
  type ProviderFetch,
} from './index.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('embeddings', () => {
  it('knows which providers can embed', () => {
    expect(supportsEmbeddings('OPENAI')).toBe(true);
    expect(supportsEmbeddings('GEMINI')).toBe(true);
    expect(supportsEmbeddings('OLLAMA')).toBe(true);
    expect(supportsEmbeddings('ANTHROPIC')).toBe(false);
    expect(embeddingModelId({ providerType: 'OPENAI' })).toBe('openai:text-embedding-3-small');
    expect(embeddingModelId({ providerType: 'ANTHROPIC' })).toBeNull();
  });

  it('calls the OpenAI embeddings API, keeps input order and normalizes vectors', async () => {
    const calls: Array<{ url: string; body: { model: string; input: string[] } }> = [];
    const fetchImpl: ProviderFetch = async (url, init) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, body });
      // Returned out of order on purpose
      return jsonResponse({
        data: [
          { index: 1, embedding: [0, 4] },
          { index: 0, embedding: [3, 0] },
        ],
      });
    };
    const out = await embedTexts({ providerType: 'OPENAI', apiKey: 'sk-test' }, ['a', 'b'], fetchImpl);
    expect(calls[0].url).toBe('https://api.openai.com/v1/embeddings');
    expect(calls[0].body).toEqual({ model: 'text-embedding-3-small', input: ['a', 'b'] });
    expect(out.model).toBe('openai:text-embedding-3-small');
    expect(out.vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  it('batches Gemini requests and reads their values', async () => {
    const batchSizes: number[] = [];
    const fetchImpl: ProviderFetch = async (url, init) => {
      expect(url).toContain('gemini-embedding-001:batchEmbedContents');
      const { requests } = JSON.parse(String(init.body)) as { requests: unknown[] };
      batchSizes.push(requests.length);
      return jsonResponse({ embeddings: requests.map(() => ({ values: [1, 1] })) });
    };
    const texts = Array.from({ length: 70 }, (_, i) => `text ${i}`);
    const out = await embedTexts({ providerType: 'GEMINI', apiKey: 'g-key' }, texts, fetchImpl);
    expect(batchSizes).toEqual([64, 6]);
    expect(out.vectors).toHaveLength(70);
  });

  it('turns provider errors into AIProviderError', async () => {
    const fetchImpl: ProviderFetch = async () => jsonResponse({ error: 'bad key' }, 401);
    await expect(
      embedTexts({ providerType: 'OPENAI', apiKey: 'sk-bad' }, ['x'], fetchImpl)
    ).rejects.toBeInstanceOf(AIProviderError);
    await expect(
      embedTexts({ providerType: 'ANTHROPIC', apiKey: 'k' }, ['x'], fetchImpl)
    ).rejects.toBeInstanceOf(AIProviderError);
  });

  it('ranks by neural similarity when the query embedding matches the chunks', () => {
    const candidates = [
      { documentId: 'd1', documentTitle: 'Pricing', chunkIndex: 0, content: 'Plans and costs', embedding: [1, 0, 0] },
      { documentId: 'd2', documentTitle: 'Team', chunkIndex: 0, content: 'Our founders', embedding: [0, 1, 0] },
    ];
    // No shared words with either chunk, so only the neural vectors can pick the right one
    const ranked = rankKnowledgeChunks('how much does it cost', candidates, 2, [0.9, 0.1, 0]);
    expect(ranked[0].documentId).toBe('d1');
  });

  it('falls back to local ranking when no query embedding is given', () => {
    const ranked = rankKnowledgeChunks(
      'pricing plans',
      [{ documentId: 'd1', documentTitle: 'Pricing', chunkIndex: 0, content: 'Our pricing plans start at 49', embedding: [1, 0, 0] }],
      2
    );
    expect(ranked).toHaveLength(1);
  });
});
