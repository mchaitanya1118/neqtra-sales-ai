import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { searchKnowledge } from '../knowledge/knowledge-search.service.js';
import { resolveNotifications } from '../notifications/notify.js';
import { notifySlackApprovalPending } from '../notifications/slack-alerts.js';
import { getBookingContext, type MeetingProposal } from '../meetings/booking.service.js';
import { autoAdvanceLeadStageForIntent } from '../pipelines/deal-progression.js';
import {
  routeAgentForWorkspace,
  type AgentRoutingContext,
  type MatchedScope,
} from './agent-router.service.js';
import { buildTwoAgentTrace } from './trace.service.js';
import {
  enforceAgentLimits,
  enforceAIUsageBudget,
  getAIEngine,
  recordAIUsage,
  resolveProviderRuntimeConfig,
} from './ai.runtime.js';

type Engine = ReturnType<typeof getAIEngine>;
type Classified = Awaited<ReturnType<Engine['classifyMessage']>>;

export interface ComposeReplyInput {
  organizationId: string;
  conversationId: string;
  userId: string | null;
  agentId?: string;
  /** Unattended replies may only use an agent that was tested and activated. */
  activeAgentOnly?: boolean;
  modifier?: Parameters<Engine['generateReply']>[0]['modifier'];
  targetLanguage?: string;
  /** Additional task-specific instructions appended to the system prompt (e.g. Smart Bump). */
  extraInstructions?: string;
  /** Return true to stop after classification, before paying for a reply. */
  skipReply?: (result: Pick<Classified, 'classification' | 'safety'>) => boolean;
}

const NO_BOOKING_INTENTS = new Set([
  'NOT_INTERESTED',
  'UNSUBSCRIBE',
  'OUT_OF_OFFICE',
  'COMPLAINT',
]);

const agentInclude = { configuration: true, model: true, policies: true } as const;

/**
 * The agent that answers a conversation, resolved through the Multi-Agent Scope & Routing Engine:
 *   1. SENDERS scope (exact mailbox / sender email / domain)
 *   2. TRIGGER_KEYWORDS scope (subject + body match, any/all)
 *   3. WORKSPACE scope (catch-all default)
 * Within each tier: priority ASC, ACTIVE first, most recently updated.
 */
export async function pickAgent(
  workspaceId: string,
  channel: string,
  activeOnly = false,
  routingContext?: AgentRoutingContext
) {
  const { agent } = await routeAgentForWorkspace({
    workspaceId,
    channel,
    activeOnly,
    routingContext,
  });
  return agent;
}

/** Classifies the latest customer message, rescores the lead and drafts a reply. Sends nothing. */
export async function composeReply(input: ComposeReplyInput) {
  const found = await prisma.conversation.findFirst({
    where: { id: input.conversationId, organizationId: input.organizationId },
    include: {
      contact: { include: { leads: { where: { deletedAt: null }, take: 1 } } },
      messages: {
        where: { deliveryStatus: { notIn: ['DRAFT', 'QUEUED', 'FAILED', 'BOUNCED'] } },
        orderBy: { sentAt: 'desc' },
        take: 12,
      },
    },
  });
  if (!found) throw new NotFoundError('Conversation');
  const conversation = { ...found, messages: [...found.messages].reverse() };

  const latestInboundMsg = [...conversation.messages].reverse().find((m) => m.direction === 'INBOUND');
  const latestInbound =
    latestInboundMsg?.bodyText ??
    conversation.subject ??
    'General inquiry';

  const routingContext: AgentRoutingContext = {
    channel: conversation.channel,
    subject: conversation.subject,
    bodyText: latestInboundMsg?.bodyText ?? '',
    fromEmail: conversation.contact.email,
    toEmail: latestInboundMsg?.recipientAddress ?? null,
    mailboxEmail: latestInboundMsg?.recipientAddress ?? null,
  };

  let agent = null;
  let routing: { matchedScope: MatchedScope; matchedRule: string | null } = {
    matchedScope: 'NONE',
    matchedRule: null,
  };
  if (input.agentId) {
    agent = await prisma.aIAgent.findFirst({
      where: { id: input.agentId, workspaceId: conversation.workspaceId, deletedAt: null },
      include: agentInclude,
    });
    if (!agent) throw new NotFoundError('AIAgent');
    routing = { matchedScope: 'EXPLICIT', matchedRule: `explicit:${agent.id}` };
  } else {
    const routed = await routeAgentForWorkspace({
      workspaceId: conversation.workspaceId,
      channel: conversation.channel,
      activeOnly: input.activeAgentOnly,
      routingContext,
    });
    agent = routed.agent;
    routing = { matchedScope: routed.matchedScope, matchedRule: routed.matchedRule };
  }

  await enforceAIUsageBudget(conversation.organizationId, conversation.workspaceId);
  if (agent) await enforceAgentLimits(agent);

  const runtime = await resolveProviderRuntimeConfig({
    organizationId: conversation.organizationId,
    providerId: agent?.model?.providerId,
    modelKey: agent?.model?.modelKey,
    temperature: agent?.configuration?.temperature,
    maxOutputTokens: agent?.configuration?.maxOutputTokens,
  });

  const engine = getAIEngine();
  const {
    classification,
    safety,
    completion: clsComp,
  } = await engine.classifyMessage({
    config: runtime,
    messageText: latestInbound,
    confidenceThreshold: agent?.policies[0]?.confidenceThreshold ?? 0.75,
  });

  // Suppress marketing replies if contact opted out
  if (safety.optOutDetected || conversation.contact.optedOut) {
    await prisma.contact.update({
      where: { id: conversation.contactId },
      data: { optedOut: true },
    });
  }
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { intent: classification.intent },
  });

  const linkedLead = conversation.contact.leads[0];
  const leadScore = engine.scoreLead({
    classification,
    email: conversation.contact.email,
    company: conversation.contact.company,
    jobTitle: conversation.contact.jobTitle,
    messageCount: conversation.messages.length,
    optedOut: conversation.contact.optedOut || safety.optOutDetected,
  });
  if (linkedLead) {
    await prisma.lead.update({
      where: { id: linkedLead.id },
      data: { score: leadScore.score },
    });
    await prisma.leadScoreHistory.create({
      data: {
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        leadId: linkedLead.id,
        score: leadScore.score,
        band: leadScore.band,
        breakdown: leadScore.breakdown as unknown as Prisma.InputJsonValue,
        reason: leadScore.reason,
        confidence: leadScore.confidence,
      },
    });
    // Auto-advance deal stage forward on high-confidence buying or meeting intent
    await autoAdvanceLeadStageForIntent({
      organizationId: conversation.organizationId,
      workspaceId: conversation.workspaceId,
      leadId: linkedLead.id,
      intent: classification.intent,
      confidence: classification.confidence,
    }).catch(() => {});
  }

  const recordUsage = (
    requestType: string,
    inputTokens: number,
    outputTokens: number,
    costUsd: number,
    latencyMs: number
  ) =>
    recordAIUsage({
      organizationId: conversation.organizationId,
      workspaceId: conversation.workspaceId,
      agentId: agent?.id ?? null,
      userId: input.userId,
      providerType: clsComp.providerType,
      modelKey: clsComp.modelKey,
      requestType,
      inputTokens,
      outputTokens,
      estimatedCostUsd: Number(costUsd.toFixed(6)),
      latencyMs,
    });

  const base = { conversation, agent, classification, safety, leadScore };
  if (input.skipReply?.({ classification, safety })) {
    await recordUsage(
      'classification',
      clsComp.inputTokens,
      clsComp.outputTokens,
      clsComp.estimatedCostUsd,
      clsComp.latencyMs
    );
    return { ...base, generated: null };
  }

  // Retrieve tenant-isolated RAG knowledge
  const citations = await searchKnowledge({
    organizationId: conversation.organizationId,
    workspaceId: conversation.workspaceId,
    query: latestInbound,
    topK: 4,
  });

  const contactName =
    `${conversation.contact.firstName} ${conversation.contact.lastName ?? ''}`.trim();
  const history = conversation.messages.map((m) => ({
    role: m.direction === 'INBOUND' ? ('user' as const) : ('assistant' as const),
    content: m.bodyText,
  }));
  const completions = [clsComp];
  // Only a reply that is sent from here can carry a booking, and only as an answer to the customer
  const canCarryBooking =
    agent?.executionMode !== 'SUGGEST_ONLY' &&
    history.at(-1)?.role === 'user' &&
    !NO_BOOKING_INTENTS.has(classification.intent);
  const booking = await getBookingContext({
    workspaceId: conversation.workspaceId,
    guest: { email: conversation.contact.email, name: contactName },
    readChosenTime: canCarryBooking
      ? async (context) => {
          const { choice, completion } = await engine.readChosenTime({
            config: runtime,
            conversation: history,
            ...context,
          });
          completions.push(completion);
          return choice;
        }
      : undefined,
  });
  const brief =
    linkedLead?.customFields &&
    typeof linkedLead.customFields === 'object' &&
    !Array.isArray(linkedLead.customFields)
      ? ((linkedLead.customFields as Record<string, unknown>).aiEnrichmentBrief as
          | { companyName?: string; industry?: string; companySummary?: string; valueProposition?: string }
          | undefined)
      : undefined;
  const briefContext = brief?.companySummary
    ? `Company research context for ${brief.companyName ?? conversation.contact.company ?? 'this prospect'} (${brief.industry ?? 'B2B'}): ${brief.companySummary}${brief.valueProposition ? ` Positioning: ${brief.valueProposition}.` : ''}`
    : undefined;

  const wizardRules = (agent?.configuration?.automationRules ?? null) as {
    company?: { name?: string; website?: string; does?: string; sells?: string };
    knowledgeResources?: Array<{ type?: string; title?: string; url?: string }>;
    faqText?: string;
    behaviour?: { customInstructionsEnabled?: boolean; customInstructions?: string };
    replyLanguage?: string;
    mainObjective?: string;
  } | null;

  const wizardContext = [
    wizardRules?.company?.name
      ? `COMPANY PROFILE:\nName: ${wizardRules.company.name}${wizardRules.company.website ? ` (${wizardRules.company.website})` : ''}${wizardRules.company.does ? `\nWhat we do: ${wizardRules.company.does}` : ''}${wizardRules.company.sells ? `\nWhat we sell: ${wizardRules.company.sells}` : ''}`
      : '',
    wizardRules?.mainObjective ? `MAIN OBJECTIVE: ${wizardRules.mainObjective}` : '',
    wizardRules?.replyLanguage && wizardRules.replyLanguage !== 'English'
      ? `REPLY LANGUAGE: Always reply in ${wizardRules.replyLanguage}.`
      : '',
    wizardRules?.knowledgeResources?.length
      ? `APPROVED RESOURCES YOU MAY SHARE:\n${wizardRules.knowledgeResources
          .filter((r) => r.title && r.url)
          .map((r) => `- [${r.type ?? 'Resource'}] ${r.title}: ${r.url}`)
          .join('\n')}`
      : '',
    wizardRules?.faqText?.trim() ? `APPROVED FAQ:\n${wizardRules.faqText.trim().slice(0, 3000)}` : '',
    wizardRules?.behaviour?.customInstructionsEnabled && wizardRules?.behaviour?.customInstructions?.trim()
      ? `CUSTOM INSTRUCTIONS:\n${wizardRules.behaviour.customInstructions.trim()}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { reply, completion: repComp } = await engine.generateReply({
    config: runtime,
    systemInstructions: [
      agent?.configuration?.systemInstructions ??
        'You are a helpful B2B sales specialist. Only use approved company knowledge.',
      wizardContext,
      briefContext,
      booking?.instructions,
      input.extraInstructions,
    ]
      .filter(Boolean)
      .join('\n\n'),
    communicationStyle: agent?.configuration?.communicationStyle ?? 'professional',
    contactName,
    company: conversation.contact.company,
    conversationHistory: history,
    knowledgeCitations: citations,
    modifier: input.modifier,
    targetLanguage: input.targetLanguage,
    maxMessageLength: agent?.configuration?.maxMessageLength ?? 1500,
  });

  completions.push(repComp);
  const total = (field: 'inputTokens' | 'outputTokens' | 'estimatedCostUsd' | 'latencyMs') =>
    completions.reduce((sum, c) => sum + c[field], 0);
  const inputTokens = total('inputTokens');
  const outputTokens = total('outputTokens');
  const costUsd = total('estimatedCostUsd');
  const latencyMs = total('latencyMs');
  await recordUsage('reply_generation', inputTokens, outputTokens, costUsd, latencyMs);

  const draft = await prisma.aIReplyDraft.create({
    data: {
      organizationId: conversation.organizationId,
      workspaceId: conversation.workspaceId,
      conversationId: conversation.id,
      agentId: agent?.id ?? null,
      draftText: reply,
      tone: agent?.configuration?.tone ?? 'professional',
      citations: citations as unknown as Prisma.InputJsonValue,
    },
  });

  const buildTrace = (autonomousOutcome: string | null = null) =>
    buildTwoAgentTrace({
      execution: {
        agentId: agent?.id ?? null,
        agent: agent ? { id: agent.id, name: agent.name } : null,
        modelKey: repComp.modelKey,
        providerType: repComp.providerType,
        latencyMs,
        structuredOutput: {
          classification,
          safety,
          routing,
          autonomousOutcome,
        },
        createdAt: new Date(),
      },
      draft,
      fallbackAgent: agent ? { id: agent.id, name: agent.name } : null,
    });

  const recordExecution = async (autonomousOutcome: string) => {
    if (!agent) return;
    await prisma.agentExecution.create({
      data: {
        organizationId: conversation.organizationId,
        workspaceId: conversation.workspaceId,
        agentId: agent.id,
        conversationId: conversation.id,
        promptVersion: agent.currentVersion,
        providerType: repComp.providerType,
        modelKey: repComp.modelKey,
        inputTokens,
        outputTokens,
        costUsdMicros: Math.round(costUsd * 1_000_000),
        latencyMs,
        structuredOutput: {
          classification,
          safety,
          routing,
          autonomousOutcome,
        } as unknown as Prisma.InputJsonValue,
      },
    });
  };

  const proposal = booking?.proposal ?? null;
  return { ...base, routing, generated: { reply, draft, citations, recordExecution, buildTrace, proposal } };
}

/** Drops drafts that still wait for approval, so one thread never gets two answers. */
export async function expirePendingDrafts(conversationId: string) {
  await prisma.approvalRequest.updateMany({
    where: { conversationId, status: 'PENDING' },
    data: { status: 'EXPIRED' },
  });
  await resolveNotifications(`approval_${conversationId}`);
}

/** Puts a draft in the approval queue, replacing any older one for the same conversation. */
export async function queueForApproval(draft: {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
  agentId: string | null;
  proposedReply: string;
  /** Booked when the reply is approved. */
  proposal: MeetingProposal | null;
}) {
  const { proposal, ...data } = draft;
  await expirePendingDrafts(draft.conversationId);
  const [approvalRequest] = await prisma.$transaction([
    prisma.approvalRequest.create({ data: { ...data, ...(proposal ? { proposedMeeting: { ...proposal } } : {}), status: 'PENDING' } }),
    prisma.conversation.update({
      where: { id: draft.conversationId },
      data: { status: 'AWAITING_APPROVAL' },
    }),
  ]);
  void notifySlackApprovalPending({
    organizationId: draft.organizationId,
    workspaceId: draft.workspaceId,
    conversationId: draft.conversationId,
    approvalId: approvalRequest.id,
    proposedReply: draft.proposedReply,
  });
  return approvalRequest;
}
