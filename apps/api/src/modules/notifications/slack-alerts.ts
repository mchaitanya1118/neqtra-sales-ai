import crypto from 'node:crypto';
import { prisma } from '@neqtra/database';
import { AppError, decryptSecret, NotFoundError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { assertSafeExternalUrl } from '../../lib/ssrf.js';
import { announceThreadChange, approveReply, reopenIfReviewed } from '../ai/approvals.js';
import { resolveNotifications } from './notify.js';

export const SLACK_ACTION_APPROVE = 'neqtra_approve_reply';
export const SLACK_ACTION_REJECT = 'neqtra_reject_reply';

interface SlackTarget {
  integrationId: string | null;
  botToken?: string;
  channel?: string;
  webhookUrl?: string;
  signingSecret?: string;
}

/**
 * Finds the workspace's connected Slack app (Bot Token + Channel) OR a configured Incoming Webhook URL.
 */
async function resolveSlackTarget(
  organizationId: string,
  workspaceId: string,
  agentWebhookUrl?: string | null
): Promise<SlackTarget | null> {
  if (agentWebhookUrl && agentWebhookUrl.trim().startsWith('https://hooks.slack.com/')) {
    return { integrationId: null, webhookUrl: agentWebhookUrl.trim() };
  }

  const integration = await prisma.integration.findFirst({
    where: { organizationId, workspaceId, provider: 'SLACK', status: 'CONNECTED' },
    include: {
      credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
      oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { updatedAt: 'desc' },
  });
  if (!integration) {
    // Fall back to any active agent's Step 6 Slack Webhook URL in this workspace
    const activeAgent = await prisma.aIAgent.findFirst({
      where: { organizationId, workspaceId, deletedAt: null, status: 'ACTIVE' },
      include: { configuration: { select: { approvalSettings: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    const appr = (activeAgent?.configuration?.approvalSettings ?? null) as {
      notifications?: { slackWebhookUrl?: string };
    } | null;
    const wh = appr?.notifications?.slackWebhookUrl?.trim();
    if (wh && wh.startsWith('https://hooks.slack.com/')) {
      return { integrationId: null, webhookUrl: wh };
    }
    return null;
  }

  let creds: Record<string, unknown> = {};
  if (integration.credentials[0]) {
    try {
      creds = JSON.parse(decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY));
    } catch {
      logger.warn({ integrationId: integration.id }, 'Slack credentials could not be decrypted');
      return null;
    }
  }
  const settings = (integration.settings ?? {}) as Record<string, unknown>;
  const webhookUrl = [creds.webhookUrl, settings.webhookUrl].find(
    (v): v is string => typeof v === 'string' && v.trim().startsWith('https://hooks.slack.com/')
  );
  const botToken =
    (typeof creds.botToken === 'string' && creds.botToken) ||
    (integration.oauthTokens[0]
      ? decryptSecret(integration.oauthTokens[0].encryptedAccessToken, env.ENCRYPTION_KEY)
      : '');
  const channel = [creds.approvalChannel, creds.channel, settings.approvalChannel, settings.channel].find(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  const signingSecret =
    (typeof creds.signingSecret === 'string' && creds.signingSecret.trim()) ||
    (integration.encryptedWebhookSecret
      ? decryptSecret(integration.encryptedWebhookSecret, env.ENCRYPTION_KEY)
      : undefined);

  if (botToken && channel) {
    return { integrationId: integration.id, botToken, channel: channel.trim(), signingSecret };
  }
  if (webhookUrl) {
    return { integrationId: integration.id, webhookUrl: webhookUrl.trim(), signingSecret };
  }
  return null;
}

/** Slack's mrkdwn treats these characters as markup. */
function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Pure Block Kit builder for rich Slack Approval cards with Approve & Send / Reject buttons.
 */
export function buildSlackApprovalBlocks(input: {
  approvalId?: string | null;
  conversationId: string;
  leadLabel: string;
  subject?: string | null;
  intent?: string | null;
  confidence?: number | null;
  proposedReply: string;
  appUrl?: string;
}) {
  const baseUrl = (input.appUrl ?? env.APP_URL).replace(/\/$/, '');
  const link = `${baseUrl}/app/inbox?conversation=${input.conversationId}`;
  const excerpt = input.proposedReply.replace(/\s+/g, ' ').trim().slice(0, 420);
  const confText =
    typeof input.confidence === 'number' ? ` · ${Math.round(input.confidence * 100)}% conf` : '';
  const intentLine = input.intent ? `*Category:* \`${input.intent}\`${confText}` : null;

  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: 'AI Reply Waiting for Approval',
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: [
          `*Lead:* ${escapeSlack(input.leadLabel)}`,
          input.subject ? `*Subject:* ${escapeSlack(input.subject)}` : null,
          intentLine,
        ]
          .filter(Boolean)
          .join('\n'),
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `> ${escapeSlack(excerpt)}${input.proposedReply.length > 420 ? '…' : ''}`,
      },
    },
  ];

  const actionElements: Array<Record<string, unknown>> = [];
  if (input.approvalId) {
    actionElements.push(
      {
        type: 'button',
        style: 'primary',
        text: { type: 'plain_text', text: 'Approve & Send', emoji: true },
        action_id: SLACK_ACTION_APPROVE,
        value: input.approvalId,
      },
      {
        type: 'button',
        style: 'danger',
        text: { type: 'plain_text', text: 'Reject', emoji: true },
        action_id: SLACK_ACTION_REJECT,
        value: input.approvalId,
      }
    );
  }
  actionElements.push({
    type: 'button',
    text: { type: 'plain_text', text: 'Open in Neqtra', emoji: true },
    url: link,
    action_id: 'neqtra_open_inbox',
  });

  blocks.push({
    type: 'actions',
    elements: actionElements,
  });

  return {
    text: `AI reply waiting for approval to ${input.leadLabel}: ${excerpt}`,
    blocks,
  };
}

/**
 * Verifies official Slack X-Slack-Signature (v0=HMAC-SHA256) with 5-minute replay protection.
 */
export function verifySlackInteractiveSignature(input: {
  signingSecret: string;
  rawBody: string;
  timestampHeader?: string;
  signatureHeader?: string;
  nowSec?: number;
}): { valid: boolean; reason?: string } {
  const ts = Number(input.timestampHeader);
  const sig = (input.signatureHeader ?? '').trim();
  if (!Number.isFinite(ts) || !sig.startsWith('v0=')) {
    return { valid: false, reason: 'Missing or malformed Slack signature headers' };
  }
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > 300) {
    return { valid: false, reason: 'Slack request timestamp outside 5-minute replay window' };
  }
  const baseString = `v0:${ts}:${input.rawBody}`;
  const expected = `v0=${crypto.createHmac('sha256', input.signingSecret).update(baseString).digest('hex')}`;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Invalid Slack HMAC signature' };
  }
  return { valid: true };
}

async function deliverToSlack(
  target: SlackTarget,
  payload: { text: string; blocks?: Array<Record<string, unknown>> }
): Promise<{ ok: boolean; error?: string }> {
  if (target.webhookUrl) {
    await assertSafeExternalUrl(target.webhookUrl);
    const resp = await fetch(target.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
      return { ok: false, error: errText.slice(0, 200) };
    }
    return { ok: true };
  }

  if (target.botToken && target.channel) {
    const resp = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.botToken}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        channel: target.channel,
        text: payload.text,
        ...(payload.blocks ? { blocks: payload.blocks } : {}),
      }),
    });
    const body = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: Boolean(resp.ok && body.ok), error: body.error };
  }

  return { ok: false, error: 'not_configured' };
}

/**
 * Posts "reply waiting for approval" to the workspace's Slack channel or Incoming Webhook.
 * Fire and forget: never throws, and does nothing when Slack is not connected.
 */
export async function notifySlackApprovalPending(input: {
  organizationId: string;
  workspaceId: string;
  conversationId: string;
  approvalId?: string | null;
  proposedReply: string;
  intent?: string | null;
  confidence?: number | null;
}): Promise<{ posted: boolean; reason?: string }> {
  if (env.NODE_ENV === 'test' && process.env.SLACK_ALERTS_IN_TESTS !== 'true') {
    return { posted: false, reason: 'disabled_in_tests' };
  }
  try {
    const target = await resolveSlackTarget(input.organizationId, input.workspaceId);
    if (!target) return { posted: false, reason: 'not_configured' };

    const conversation = await prisma.conversation.findFirst({
      where: { id: input.conversationId, organizationId: input.organizationId },
      select: {
        subject: true,
        channel: true,
        intent: true,
        contact: { select: { firstName: true, lastName: true, email: true, company: true } },
      },
    });
    const leadLabel = conversation?.contact
      ? `${conversation.contact.firstName} ${conversation.contact.lastName ?? ''}`.trim() +
        (conversation.contact.company ? ` (${conversation.contact.company})` : '')
      : 'a lead';

    const payload = buildSlackApprovalBlocks({
      approvalId: input.approvalId,
      conversationId: input.conversationId,
      leadLabel,
      subject: conversation?.subject,
      intent: input.intent ?? conversation?.intent,
      confidence: input.confidence,
      proposedReply: input.proposedReply,
    });

    const result = await deliverToSlack(target, payload);
    if (!result.ok) {
      logger.warn({ integrationId: target.integrationId, error: result.error }, 'Slack approval alert failed');
      if (target.integrationId) {
        await prisma.integrationLog
          .create({
            data: {
              organizationId: input.organizationId,
              workspaceId: input.workspaceId,
              integrationId: target.integrationId,
              level: 'error',
              action: 'slack.approval_alert',
              message: `Slack rejected the approval alert: ${result.error ?? 'unknown error'}`.slice(0, 500),
            },
          })
          .catch(() => {});
      }
      return { posted: false, reason: result.error ?? 'slack_error' };
    }
    return { posted: true };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'Slack approval alert failed');
    return { posted: false, reason: 'error' };
  }
}

/**
 * Sends a live test notification to a Slack Incoming Webhook URL or connected Slack Bot.
 */
export async function sendTestSlackAlert(input: {
  organizationId: string;
  workspaceId: string;
  webhookUrl?: string;
}): Promise<{ posted: boolean; error?: string }> {
  const target = await resolveSlackTarget(input.organizationId, input.workspaceId, input.webhookUrl);
  if (!target) {
    throw new AppError(
      400,
      'SLACK_NOT_CONFIGURED',
      'Provide a Slack Incoming Webhook URL (https://hooks.slack.com/...) or connect Slack in Integrations first.'
    );
  }
  const result = await deliverToSlack(target, {
    text: 'NEQTRA AI Slack alerts are connected! Pending AI drafts and booked meetings will appear here.',
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '*NEQTRA AI · Slack Alerts Connected*\nPending AI drafts, approval requests, and booked meeting notifications are ready to deliver to this channel.',
        },
      },
    ],
  });
  return { posted: result.ok, error: result.error };
}

/**
 * Handles signed Slack Block Kit button clicks (`neqtra_approve_reply` / `neqtra_reject_reply`).
 */
export async function handleSlackInteractiveAction(input: {
  actionId: string;
  approvalId: string;
  slackUserName?: string;
  rawBody: string;
  timestampHeader?: string;
  signatureHeader?: string;
}): Promise<{ status: 'APPROVED' | 'REJECTED' | 'IGNORED'; slackResponse: Record<string, unknown> }> {
  if (![SLACK_ACTION_APPROVE, SLACK_ACTION_REJECT].includes(input.actionId)) {
    return { status: 'IGNORED', slackResponse: { ok: true } };
  }

  const approval = await prisma.approvalRequest.findUnique({
    where: { id: input.approvalId },
    include: {
      conversation: {
        include: { contact: { select: { firstName: true, lastName: true, email: true } } },
      },
    },
  });
  if (!approval) throw new NotFoundError('ApprovalRequest');

  // Resolve Slack signing secret from workspace integration or global SLACK_SIGNING_SECRET env
  const target = await resolveSlackTarget(approval.organizationId, approval.workspaceId);
  const signingSecret = target?.signingSecret || process.env.SLACK_SIGNING_SECRET || '';
  if (!signingSecret) {
    throw new AppError(401, 'SLACK_SIGNING_SECRET_MISSING', 'Slack signing secret is not configured.');
  }
  const sigCheck = verifySlackInteractiveSignature({
    signingSecret,
    rawBody: input.rawBody,
    timestampHeader: input.timestampHeader,
    signatureHeader: input.signatureHeader,
  });
  if (!sigCheck.valid) {
    throw new AppError(401, 'INVALID_SLACK_SIGNATURE', sigCheck.reason ?? 'Invalid Slack signature');
  }

  const actorLabel = input.slackUserName ? `@${input.slackUserName}` : 'Slack reviewer';
  const contactName =
    `${approval.conversation.contact.firstName} ${approval.conversation.contact.lastName ?? ''}`.trim() ||
    approval.conversation.contact.email;

  // Resolve a workspace owner/admin userId to attribute the audit decision
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId: approval.organizationId },
    select: { userId: true },
    orderBy: { createdAt: 'asc' },
  });
  const actorUserId = member?.userId ?? approval.reviewedById ?? '';

  if (input.actionId === SLACK_ACTION_APPROVE) {
    await approveReply({
      approvalId: approval.id,
      organizationId: approval.organizationId,
      userId: actorUserId,
    });
    return {
      status: 'APPROVED',
      slackResponse: {
        replace_original: true,
        text: `Approved & sent to ${contactName} by ${actorLabel}.`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*Approved & Sent* to *${escapeSlack(contactName)}* by ${escapeSlack(actorLabel)}.`,
            },
          },
        ],
      },
    };
  }

  // Reject path
  await prisma.$transaction(async (tx) => {
    await tx.approvalRequest.updateMany({
      where: { id: approval.id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        reviewedById: actorUserId || null,
        reviewedAt: new Date(),
        rejectionReason: `Rejected in Slack by ${actorLabel}`,
      },
    });
    await reopenIfReviewed(tx, approval.conversationId);
  });
  await resolveNotifications(`approval_${approval.conversationId}`);
  announceThreadChange(approval);

  return {
    status: 'REJECTED',
    slackResponse: {
      replace_original: true,
      text: `Draft to ${contactName} rejected by ${actorLabel}.`,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Rejected* draft to *${escapeSlack(contactName)}* by ${escapeSlack(actorLabel)}.`,
          },
        },
      ],
    },
  };
}
