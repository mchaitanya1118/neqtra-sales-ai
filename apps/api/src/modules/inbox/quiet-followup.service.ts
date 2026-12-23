import { prisma } from '@neqtra/database';
import { getChannelAdapter } from '../../lib/adapters.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { isBusinessHourInTimeZone, normalizeIanaTimeZone } from '../../lib/timezone.js';
import { composeReply, queueForApproval } from '../ai/reply.service.js';
import { notifyMembers } from '../notifications/notify.js';

export const QUIET_FOLLOWUP_KEY_PREFIX = 'quiet_followup_';
const MAX_THREADS_PER_WORKSPACE_PER_SWEEP = 10;

const BLOCKED_FOLLOWUP_INTENTS = new Set([
  'UNSUBSCRIBE',
  'NOT_INTERESTED',
  'COMPLAINT',
  'OUT_OF_OFFICE',
]);

export interface QuietFollowUpPolicy {
  enabled: boolean;
  followUpDays: number;
  followUpCount: number;
  workingHours: {
    enabled: boolean;
    timezone?: string;
    startHour?: number;
    endHour?: number;
    days?: number[];
  } | null;
}

export interface QuietThreadEligibilityInput {
  policy: QuietFollowUpPolicy;
  now: Date;
  workspaceTimezone?: string | null;
  folder: string;
  status: string;
  intent?: string | null;
  contactOptedOut: boolean;
  contactDeleted: boolean;
  hasPendingApproval: boolean;
  latestMessageDirection?: string | null;
  latestMessageSentAt?: Date | null;
  priorFollowUpCount: number;
}

export type QuietThreadEligibilityResult =
  | { eligible: true; attemptNumber: number; daysQuiet: number }
  | { eligible: false; reason: string };

/**
 * Extracts normalized quiet-thread follow-up policy from an agent's configuration JSON.
 */
export function extractFollowUpPolicy(config: {
  automationRules?: unknown;
  workingHours?: unknown;
} | null | undefined): QuietFollowUpPolicy {
  const auto = (config?.automationRules ?? null) as {
    behaviour?: {
      smartFollowUp?: boolean;
      followUpCount?: number;
      followUpDays?: number;
    };
  } | null;

  const behaviour = auto?.behaviour;
  const enabled = Boolean(behaviour?.smartFollowUp);
  const rawCount = Number(behaviour?.followUpCount ?? 2);
  const rawDays = Number(behaviour?.followUpDays ?? 3);

  const followUpCount = Number.isFinite(rawCount)
    ? Math.max(1, Math.min(5, Math.round(rawCount)))
    : 2;
  const followUpDays = Number.isFinite(rawDays)
    ? Math.max(1, Math.min(30, Math.round(rawDays)))
    : 3;

  const rawWh = (config?.workingHours ?? null) as {
    enabled?: boolean;
    timezone?: string;
    startHour?: number;
    endHour?: number;
    days?: number[];
  } | null;

  const workingHours = rawWh?.enabled
    ? {
        enabled: true,
        timezone: rawWh.timezone,
        startHour: typeof rawWh.startHour === 'number' ? rawWh.startHour : 9,
        endHour: typeof rawWh.endHour === 'number' ? rawWh.endHour : 18,
        days: Array.isArray(rawWh.days) ? rawWh.days : undefined,
      }
    : null;

  return { enabled, followUpDays, followUpCount, workingHours };
}

/**
 * Pure, deterministic eligibility check for automated quiet-thread follow-ups.
 */
export function evaluateQuietThreadEligibility(
  input: QuietThreadEligibilityInput
): QuietThreadEligibilityResult {
  const { policy, now } = input;
  if (!policy.enabled) return { eligible: false, reason: 'policy_disabled' };
  if (input.folder !== 'INBOX') return { eligible: false, reason: 'not_in_inbox' };
  if (!['OPEN', 'WAITING_FOR_CUSTOMER', 'FOLLOW_UP_REQUIRED'].includes(input.status)) {
    return { eligible: false, reason: `status_${input.status.toLowerCase()}` };
  }
  if (input.contactOptedOut) return { eligible: false, reason: 'contact_opted_out' };
  if (input.contactDeleted) return { eligible: false, reason: 'contact_deleted' };
  if (input.hasPendingApproval) return { eligible: false, reason: 'pending_approval_exists' };
  if (input.intent && BLOCKED_FOLLOWUP_INTENTS.has(input.intent.toUpperCase())) {
    return { eligible: false, reason: `blocked_intent_${input.intent.toLowerCase()}` };
  }
  if (input.latestMessageDirection !== 'OUTBOUND' || !input.latestMessageSentAt) {
    return { eligible: false, reason: 'awaiting_our_reply_not_prospect' };
  }

  const elapsedMs = now.getTime() - input.latestMessageSentAt.getTime();
  const requiredMs = policy.followUpDays * 86_400_000;
  if (elapsedMs < requiredMs) {
    return { eligible: false, reason: 'not_quiet_long_enough' };
  }

  if (input.priorFollowUpCount >= policy.followUpCount) {
    return { eligible: false, reason: 'max_followups_reached' };
  }

  if (policy.workingHours?.enabled) {
    const withinHours = isBusinessHourInTimeZone(now, {
      timezone: normalizeIanaTimeZone(policy.workingHours.timezone ?? input.workspaceTimezone),
      startHour: policy.workingHours.startHour ?? 9,
      endHour: policy.workingHours.endHour ?? 18,
      workDays: policy.workingHours.days,
    });
    if (!withinHours) {
      return { eligible: false, reason: 'outside_working_hours' };
    }
  }

  return {
    eligible: true,
    attemptNumber: input.priorFollowUpCount + 1,
    daysQuiet: Math.max(1, Math.floor(elapsedMs / 86_400_000)),
  };
}

export async function getWorkspaceAutoFollowUpPolicy(workspaceId: string) {
  const agents = await prisma.aIAgent.findMany({
    where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
    include: { configuration: true },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  });

  for (const agent of agents) {
    const policy = extractFollowUpPolicy(agent.configuration);
    if (policy.enabled) {
      return {
        enabled: true,
        agentId: agent.id,
        agentName: agent.name,
        followUpDays: policy.followUpDays,
        followUpCount: policy.followUpCount,
      };
    }
  }
  return {
    enabled: false,
    agentId: null,
    agentName: null,
    followUpDays: 3,
    followUpCount: 2,
  };
}

export interface QuietFollowUpSweepItem {
  conversationId: string;
  contactEmail: string;
  attemptNumber: number;
  daysQuiet: number;
  action: 'sent' | 'queued' | 'would_trigger' | 'skipped';
  reason?: string;
}

export interface QuietFollowUpSweepResult {
  scannedWorkspaces: number;
  scannedThreads: number;
  sent: number;
  queued: number;
  skipped: number;
  items: QuietFollowUpSweepItem[];
}

/**
 * Scans workspaces with active agents that enabled `smartFollowUp`, finds quiet threads where
 * the prospect has not replied within `followUpDays`, and sends or queues a polite AI bump
 * up to `followUpCount` times — never double-sending and always stopping immediately on reply or opt-out.
 */
export async function runQuietThreadFollowUpSweep(options?: {
  organizationId?: string;
  workspaceId?: string;
  dryRun?: boolean;
  now?: Date;
}): Promise<QuietFollowUpSweepResult> {
  const now = options?.now ?? new Date();
  const dryRun = Boolean(options?.dryRun);

  const activeAgents = await prisma.aIAgent.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
      ...(options?.workspaceId ? { workspaceId: options.workspaceId } : {}),
    },
    include: {
      configuration: true,
      policies: true,
      workspace: { select: { id: true, organizationId: true, timezone: true, autoReplyMode: true } },
    },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  });

  // Pick the highest-priority enabled smartFollowUp agent per workspace
  const agentByWorkspace = new Map<
    string,
    { agent: (typeof activeAgents)[number]; policy: QuietFollowUpPolicy }
  >();
  for (const agent of activeAgents) {
    if (agentByWorkspace.has(agent.workspaceId)) continue;
    const policy = extractFollowUpPolicy(agent.configuration);
    if (policy.enabled) {
      agentByWorkspace.set(agent.workspaceId, { agent, policy });
    }
  }

  let scannedThreads = 0;
  let sent = 0;
  let queued = 0;
  let skipped = 0;
  const items: QuietFollowUpSweepItem[] = [];

  for (const [workspaceId, { agent, policy }] of agentByWorkspace) {
    const cutoff = new Date(now.getTime() - policy.followUpDays * 86_400_000);
    const pendingApprovals = await prisma.approvalRequest.findMany({
      where: { organizationId: agent.organizationId, workspaceId, status: 'PENDING' },
      select: { conversationId: true },
    });
    const pendingSet = new Set(pendingApprovals.map((p) => p.conversationId));

    const candidates = await prisma.conversation.findMany({
      where: {
        organizationId: agent.organizationId,
        workspaceId,
        folder: 'INBOX',
        status: { in: ['OPEN', 'WAITING_FOR_CUSTOMER', 'FOLLOW_UP_REQUIRED'] },
        lastMessageAt: { lte: cutoff },
        contact: { optedOut: false, deletedAt: null },
      },
      include: {
        contact: { select: { id: true, firstName: true, lastName: true, email: true, optedOut: true, deletedAt: true } },
        messages: {
          where: { deliveryStatus: { notIn: ['DRAFT', 'QUEUED', 'FAILED', 'BOUNCED'] } },
          orderBy: { sentAt: 'desc' },
          take: 15,
          select: { id: true, direction: true, sentAt: true, idempotencyKey: true },
        },
      },
      orderBy: { lastMessageAt: 'asc' },
      take: MAX_THREADS_PER_WORKSPACE_PER_SWEEP,
    });

    for (const conv of candidates) {
      scannedThreads += 1;
      const latestMsg = conv.messages[0];

      // Count how many quiet follow-ups were already sent since the prospect's last inbound message
      let priorFollowUpCount = 0;
      for (const m of conv.messages) {
        if (m.direction === 'INBOUND') break;
        if (m.idempotencyKey?.startsWith(QUIET_FOLLOWUP_KEY_PREFIX)) {
          priorFollowUpCount += 1;
        }
      }

      const verdict = evaluateQuietThreadEligibility({
        policy,
        now,
        workspaceTimezone: agent.workspace.timezone,
        folder: conv.folder,
        status: conv.status,
        intent: conv.intent,
        contactOptedOut: conv.contact.optedOut,
        contactDeleted: Boolean(conv.contact.deletedAt),
        hasPendingApproval: pendingSet.has(conv.id),
        latestMessageDirection: latestMsg?.direction ?? null,
        latestMessageSentAt: latestMsg?.sentAt ?? conv.lastMessageAt ?? null,
        priorFollowUpCount,
      });

      if (!verdict.eligible) {
        skipped += 1;
        continue;
      }

      if (dryRun) {
        items.push({
          conversationId: conv.id,
          contactEmail: conv.contact.email,
          attemptNumber: verdict.attemptNumber,
          daysQuiet: verdict.daysQuiet,
          action: 'would_trigger',
        });
        continue;
      }

      try {
        const { conversation, safety, generated } = await composeReply({
          organizationId: agent.organizationId,
          conversationId: conv.id,
          userId: null,
          agentId: agent.id,
          activeAgentOnly: true,
          extraInstructions: `Automated quiet-thread follow-up #${verdict.attemptNumber} of ${policy.followUpCount}. The prospect has not replied for ${verdict.daysQuiet} day(s). Write a brief, polite, non-pushy follow-up under 75 words with a helpful angle or easy yes/no question. Never use clichés like "just checking in" or "bumping this to the top".`,
        });

        if (!generated?.reply) {
          skipped += 1;
          items.push({
            conversationId: conv.id,
            contactEmail: conv.contact.email,
            attemptNumber: verdict.attemptNumber,
            daysQuiet: verdict.daysQuiet,
            action: 'skipped',
            reason: 'no_reply_generated',
          });
          continue;
        }

        const apprSettings = (agent.configuration?.approvalSettings ?? null) as {
          approveEverything?: boolean;
        } | null;
        const mayAutoSend =
          agent.workspace.autoReplyMode === 'SEND' &&
          agent.executionMode === 'AUTONOMOUS' &&
          safety.safeToAutoSend &&
          apprSettings?.approveEverything !== true;

        const idempotencyKey = `${QUIET_FOLLOWUP_KEY_PREFIX}${conv.id}_a${verdict.attemptNumber}_${latestMsg?.id ?? 'last'}`;

        if (mayAutoSend) {
          const dispatch = await getChannelAdapter(conversation.channel).sendMessage({
            organizationId: agent.organizationId,
            workspaceId,
            channel: conversation.channel,
            recipientAddress: conversation.contact.email,
            subject: conversation.subject ?? undefined,
            bodyText: generated.reply,
            threadId: conversation.externalThreadId ?? undefined,
            conversationId: conv.id,
            automated: true,
            idempotencyKey,
          });

          if (dispatch.delivered) {
            await prisma.message.create({
              data: {
                organizationId: agent.organizationId,
                conversationId: conv.id,
                senderType: 'AI_AGENT',
                direction: 'OUTBOUND',
                recipientAddress: conversation.contact.email,
                providerName: dispatch.providerName,
                bodyText: generated.reply,
                deliveryStatus: 'SENT',
                externalMessageId: dispatch.externalMessageId ?? null,
                idempotencyKey,
              },
            });
            await prisma.conversation.update({
              where: { id: conv.id },
              data: {
                status: 'WAITING_FOR_CUSTOMER',
                lastMessageAt: new Date(),
                lastMessageDirection: 'OUTBOUND',
              },
            });
            await generated.recordExecution('QUIET_FOLLOWUP_SENT');
            await recordActivityEvent({
              organizationId: agent.organizationId,
              workspaceId,
              conversationId: conv.id,
              contactId: conv.contact.id,
              eventType: 'FOLLOW_UP_CREATED',
              title: `Auto Follow-Up #${verdict.attemptNumber} sent to ${conv.contact.email}`,
            });
            realtimeBus.emit(
              agent.organizationId,
              'conversation.updated',
              { conversationId: conv.id, action: 'quiet_followup_sent' },
              workspaceId
            );
            sent += 1;
            items.push({
              conversationId: conv.id,
              contactEmail: conv.contact.email,
              attemptNumber: verdict.attemptNumber,
              daysQuiet: verdict.daysQuiet,
              action: 'sent',
            });
            continue;
          }
        }

        // Queue for human approval when not auto-sendable or provider didn't deliver directly
        const approval = await queueForApproval({
          organizationId: agent.organizationId,
          workspaceId,
          conversationId: conv.id,
          agentId: agent.id,
          proposedReply: generated.reply,
          proposal: generated.proposal,
        });
        await generated.recordExecution('QUIET_FOLLOWUP_QUEUED');
        await notifyMembers({
          organizationId: agent.organizationId,
          workspaceId,
          permission: 'inbox:approve',
          approvalId: approval.id,
          type: 'APPROVAL',
          title: `Approve follow-up #${verdict.attemptNumber} to ${conv.contact.firstName}?`,
          body: generated.reply,
          linkUrl: '/app/agents?tab=approvals',
          tag: conv.id,
          dedupeKey: `quiet_followup_approval_${conv.id}_a${verdict.attemptNumber}`,
        });
        realtimeBus.emit(
          agent.organizationId,
          'conversation.updated',
          { conversationId: conv.id, action: 'quiet_followup_queued' },
          workspaceId
        );
        queued += 1;
        items.push({
          conversationId: conv.id,
          contactEmail: conv.contact.email,
          attemptNumber: verdict.attemptNumber,
          daysQuiet: verdict.daysQuiet,
          action: 'queued',
        });
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err), conversationId: conv.id },
          'quiet_followup.thread_failed'
        );
        skipped += 1;
        items.push({
          conversationId: conv.id,
          contactEmail: conv.contact.email,
          attemptNumber: verdict.attemptNumber,
          daysQuiet: verdict.daysQuiet,
          action: 'skipped',
          reason: 'error',
        });
      }
    }
  }

  return {
    scannedWorkspaces: agentByWorkspace.size,
    scannedThreads,
    sent,
    queued,
    skipped,
    items,
  };
}
