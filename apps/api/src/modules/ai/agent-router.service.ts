import { prisma, type AgentScope, type Prisma } from '@neqtra/database';

export interface AgentRoutingContext {
  channel?: string;
  subject?: string | null;
  bodyText?: string | null;
  fromEmail?: string | null;
  toEmail?: string | null;
  mailboxEmail?: string | null;
  mailboxId?: string | null;
}

export interface RoutableAgentConfig {
  connectedChannels?: string[] | null;
  scopeType?: AgentScope | null;
  triggerKeywords?: string[] | null;
  keywordMatchMode?: string | null;
  senderEmails?: string[] | null;
  priority?: number | null;
  automationRules?: unknown;
}

export interface RoutableAgent {
  id: string;
  name: string;
  status: string;
  updatedAt: Date;
  createdAt: Date;
  configuration: RoutableAgentConfig | null;
}

export type MatchedScope = 'EXPLICIT' | 'SENDERS' | 'TRIGGER_KEYWORDS' | 'WORKSPACE' | 'NONE';

export interface AgentRouteResult<T extends RoutableAgent> {
  agent: T | null;
  matchedScope: MatchedScope;
  matchedRule: string | null;
  evaluatedCount: number;
}

interface NormalizedScope {
  scopeType: AgentScope;
  triggerKeywords: string[];
  keywordMatchMode: 'any' | 'all';
  senderEmails: string[];
  mailboxIds: string[];
  priority: number;
}

function normalizeStringList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
    .filter(Boolean);
}

/**
 * Extracts normalized scope settings from typed AgentConfiguration columns,
 * gracefully falling back to legacy automationRules JSON fields if present.
 */
export function extractAgentScope(config: RoutableAgentConfig | null | undefined): NormalizedScope {
  const auto = (config?.automationRules ?? null) as {
    scopeType?: string;
    triggerKeywords?: string[];
    keywordMatch?: string;
    senderEmails?: string[];
    inbound?: { mailboxIds?: string[] };
  } | null;

  const rawScope = config?.scopeType ?? auto?.scopeType ?? 'WORKSPACE';
  const scopeType: AgentScope =
    rawScope === 'SENDERS' || rawScope === 'TRIGGER_KEYWORDS' || rawScope === 'WORKSPACE'
      ? rawScope
      : 'WORKSPACE';

  const typedKeywords = normalizeStringList(config?.triggerKeywords);
  const fallbackKeywords = normalizeStringList(auto?.triggerKeywords);
  const triggerKeywords = typedKeywords.length > 0 ? typedKeywords : fallbackKeywords;

  const rawMatch = (config?.keywordMatchMode ?? auto?.keywordMatch ?? 'any').toLowerCase();
  const keywordMatchMode: 'any' | 'all' = rawMatch === 'all' ? 'all' : 'any';

  const typedSenders = normalizeStringList(config?.senderEmails);
  const fallbackSenders = normalizeStringList(auto?.senderEmails);
  const senderEmails = typedSenders.length > 0 ? typedSenders : fallbackSenders;

  const mailboxIds = normalizeStringList(auto?.inbound?.mailboxIds);
  const priority = typeof config?.priority === 'number' && Number.isFinite(config.priority) ? config.priority : 100;

  return {
    scopeType,
    triggerKeywords,
    keywordMatchMode,
    senderEmails,
    mailboxIds,
    priority,
  };
}

function matchesEmailRule(address: string, rule: string): boolean {
  const cleanAddr = address.trim().toLowerCase();
  const cleanRule = rule.trim().toLowerCase();
  if (!cleanAddr || !cleanRule) return false;
  if (cleanRule.startsWith('@')) {
    return cleanAddr.endsWith(cleanRule);
  }
  if (!cleanRule.includes('@')) {
    return cleanAddr.endsWith(`@${cleanRule}`);
  }
  return cleanAddr === cleanRule;
}

function matchSendersScope(scope: NormalizedScope, ctx: AgentRoutingContext): string | null {
  if (ctx.mailboxId) {
    const cleanMailboxId = ctx.mailboxId.trim().toLowerCase();
    if (scope.mailboxIds.includes(cleanMailboxId)) {
      return `mailbox:${ctx.mailboxId}`;
    }
  }

  const candidateEmails = [ctx.mailboxEmail, ctx.toEmail, ctx.fromEmail]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  for (const rule of scope.senderEmails) {
    for (const addr of candidateEmails) {
      if (matchesEmailRule(addr, rule)) {
        return `sender:${rule}`;
      }
    }
  }
  return null;
}

function matchTriggerKeywordsScope(scope: NormalizedScope, ctx: AgentRoutingContext): string | null {
  if (scope.triggerKeywords.length === 0) return null;
  const haystack = `${ctx.subject ?? ''}\n${ctx.bodyText ?? ''}`.toLowerCase();
  if (!haystack.trim()) return null;

  if (scope.keywordMatchMode === 'all') {
    const allMatched = scope.triggerKeywords.every((kw) => haystack.includes(kw));
    return allMatched ? `keywords(all):${scope.triggerKeywords.join(',')}` : null;
  }

  const hit = scope.triggerKeywords.find((kw) => haystack.includes(kw));
  return hit ? `keyword:${hit}` : null;
}

function handlesChannel(agent: RoutableAgent, channel: string): boolean {
  const channels = agent.configuration?.connectedChannels ?? [];
  return channels.length === 0 || channels.includes(channel);
}

function compareAgents<T extends RoutableAgent>(a: T, b: T): number {
  const sa = extractAgentScope(a.configuration);
  const sb = extractAgentScope(b.configuration);
  if (sa.priority !== sb.priority) return sa.priority - sb.priority;
  const aActive = a.status === 'ACTIVE' ? 0 : 1;
  const bActive = b.status === 'ACTIVE' ? 0 : 1;
  if (aActive !== bActive) return aActive - bActive;
  const updDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
  if (updDiff !== 0) return updDiff;
  const crDiff = b.createdAt.getTime() - a.createdAt.getTime();
  if (crDiff !== 0) return crDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Pure, deterministic multi-agent routing engine.
 *
 * Specificity hierarchy:
 *   1. SENDERS          (explicit mailbox / sender email / domain rules)
 *   2. TRIGGER_KEYWORDS (subject + body keyword rules, 'any' or 'all')
 *   3. WORKSPACE        (catch-all default agent for the workspace)
 *
 * Within each tier, agents are ordered by priority ASC, ACTIVE before non-ACTIVE,
 * then most recently updated.
 */
export function resolveAgentForMessage<T extends RoutableAgent>(
  agents: T[],
  ctx: AgentRoutingContext = {}
): AgentRouteResult<T> {
  const channel = ctx.channel ?? 'email';
  const eligible = agents
    .filter((agent) => handlesChannel(agent, channel))
    .sort(compareAgents);

  const evaluatedCount = eligible.length;
  if (evaluatedCount === 0) {
    return { agent: null, matchedScope: 'NONE', matchedRule: null, evaluatedCount: 0 };
  }

  // Tier 1: SENDERS
  for (const agent of eligible) {
    const scope = extractAgentScope(agent.configuration);
    if (scope.scopeType !== 'SENDERS') continue;
    const rule = matchSendersScope(scope, ctx);
    if (rule) {
      return { agent, matchedScope: 'SENDERS', matchedRule: rule, evaluatedCount };
    }
  }

  // Tier 2: TRIGGER_KEYWORDS
  for (const agent of eligible) {
    const scope = extractAgentScope(agent.configuration);
    if (scope.scopeType !== 'TRIGGER_KEYWORDS') continue;
    const rule = matchTriggerKeywordsScope(scope, ctx);
    if (rule) {
      return { agent, matchedScope: 'TRIGGER_KEYWORDS', matchedRule: rule, evaluatedCount };
    }
  }

  // Tier 3: WORKSPACE catch-all
  for (const agent of eligible) {
    const scope = extractAgentScope(agent.configuration);
    if (scope.scopeType !== 'WORKSPACE') continue;
    return {
      agent,
      matchedScope: 'WORKSPACE',
      matchedRule: 'workspace-default',
      evaluatedCount,
    };
  }

  return { agent: null, matchedScope: 'NONE', matchedRule: null, evaluatedCount };
}

const routableInclude = { configuration: true, model: true, policies: true } satisfies Prisma.AIAgentInclude;
export type RoutedAgentRecord = Prisma.AIAgentGetPayload<{ include: typeof routableInclude }>;

/**
 * Loads eligible workspace agents from PostgreSQL and resolves the winning agent.
 */
export async function routeAgentForWorkspace(input: {
  workspaceId: string;
  organizationId?: string;
  channel?: string;
  activeOnly?: boolean;
  allowedStatuses?: Array<'ACTIVE' | 'TESTING' | 'DRAFT'>;
  routingContext?: AgentRoutingContext;
}): Promise<AgentRouteResult<RoutedAgentRecord>> {
  const statuses = input.allowedStatuses ?? (input.activeOnly ? ['ACTIVE'] : ['ACTIVE', 'TESTING', 'DRAFT']);
  const agents = await prisma.aIAgent.findMany({
    where: {
      workspaceId: input.workspaceId,
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      deletedAt: null,
      status: { in: statuses },
    },
    include: routableInclude,
  });

  return resolveAgentForMessage(agents, {
    ...input.routingContext,
    channel: input.channel ?? input.routingContext?.channel ?? 'email',
  });
}
