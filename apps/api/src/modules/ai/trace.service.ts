import type { MatchedScope } from './agent-router.service.js';

export interface TwoAgentTraceCitation {
  documentId: string | null;
  documentTitle: string;
  excerpt: string;
  score: number | null;
}

export interface TwoAgentTrace {
  agentId: string | null;
  agentName: string | null;
  classifier: {
    intent: string | null;
    sentiment: string | null;
    priority: string | null;
    confidence: number | null;
    summary: string | null;
    safeToAutoSend: boolean | null;
    safetyFlags: string[];
    matchedScope: MatchedScope | null;
    matchedRule: string | null;
  };
  composer: {
    modelKey: string | null;
    providerType: string | null;
    latencyMs: number | null;
    tone: string | null;
    autonomousOutcome: string | null;
    citations: TwoAgentTraceCitation[];
  };
  createdAt: string | null;
}

interface TraceExecutionInput {
  agentId?: string | null;
  agent?: { id: string; name: string } | null;
  modelKey?: string | null;
  providerType?: string | null;
  latencyMs?: number | null;
  structuredOutput?: unknown;
  createdAt?: Date | string | null;
}

interface TraceDraftInput {
  agentId?: string | null;
  citations?: unknown;
  tone?: string | null;
  createdAt?: Date | string | null;
}

export function normalizeCitations(raw: unknown): TwoAgentTraceCitation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .filter((c) => Boolean(c.documentTitle || c.title || c.content || c.snippet || c.excerpt))
    .slice(0, 6)
    .map((c) => {
      const title =
        (typeof c.documentTitle === 'string' && c.documentTitle) ||
        (typeof c.title === 'string' && c.title) ||
        'Knowledge Base';
      const rawText =
        (typeof c.content === 'string' && c.content) ||
        (typeof c.snippet === 'string' && c.snippet) ||
        (typeof c.excerpt === 'string' && c.excerpt) ||
        '';
      return {
        documentId: typeof c.documentId === 'string' ? c.documentId : null,
        documentTitle: title,
        excerpt: rawText.trim().slice(0, 220),
        score: typeof c.score === 'number' && Number.isFinite(c.score) ? Number(c.score.toFixed(3)) : null,
      };
    });
}

/**
 * Builds a unified 2-Agent Transparency Trace object from persisted AgentExecution + AIReplyDraft records.
 */
export function buildTwoAgentTrace(input: {
  execution?: TraceExecutionInput | null;
  draft?: TraceDraftInput | null;
  fallbackAgent?: { id: string; name: string } | null;
}): TwoAgentTrace | null {
  const exec = input.execution ?? null;
  const draft = input.draft ?? null;
  const out = (exec?.structuredOutput ?? null) as {
    classification?: {
      intent?: string;
      sentiment?: string;
      priority?: string;
      confidence?: number;
      summary?: string;
    };
    safety?: {
      flags?: string[];
      safeToAutoSend?: boolean;
    };
    routing?: {
      matchedScope?: MatchedScope;
      matchedRule?: string | null;
    };
    autonomousOutcome?: string;
  } | null;

  const citations = normalizeCitations(draft?.citations);
  const hasAnySignal = Boolean(
    out?.classification ||
      out?.safety ||
      out?.routing ||
      exec?.modelKey ||
      citations.length > 0
  );
  if (!hasAnySignal) return null;

  const createdAtRaw = exec?.createdAt ?? draft?.createdAt ?? null;
  const createdAt =
    createdAtRaw instanceof Date
      ? createdAtRaw.toISOString()
      : typeof createdAtRaw === 'string'
        ? createdAtRaw
        : null;

  return {
    agentId: exec?.agent?.id ?? exec?.agentId ?? input.fallbackAgent?.id ?? draft?.agentId ?? null,
    agentName: exec?.agent?.name ?? input.fallbackAgent?.name ?? null,
    classifier: {
      intent: out?.classification?.intent ?? null,
      sentiment: out?.classification?.sentiment ?? null,
      priority: out?.classification?.priority ?? null,
      confidence:
        typeof out?.classification?.confidence === 'number'
          ? out.classification.confidence
          : null,
      summary: out?.classification?.summary ?? null,
      safeToAutoSend:
        typeof out?.safety?.safeToAutoSend === 'boolean'
          ? out.safety.safeToAutoSend
          : null,
      safetyFlags: Array.isArray(out?.safety?.flags) ? out.safety.flags : [],
      matchedScope: out?.routing?.matchedScope ?? null,
      matchedRule: out?.routing?.matchedRule ?? null,
    },
    composer: {
      modelKey: exec?.modelKey ?? null,
      providerType: exec?.providerType ?? null,
      latencyMs: typeof exec?.latencyMs === 'number' ? exec.latencyMs : null,
      tone: draft?.tone ?? null,
      autonomousOutcome: typeof out?.autonomousOutcome === 'string' ? out.autonomousOutcome : null,
      citations,
    },
    createdAt,
  };
}
