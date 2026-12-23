import crypto from 'node:crypto';
import { prisma, type IntegrationProvider, type Prisma } from '@neqtra/database';
import { AppError, decryptSecret, encryptSecret, NotFoundError } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { recordActivityEvent } from '../../lib/activity.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { autoReplyTo } from '../inbox/auto-reply.js';
import { processIncomingMessageLifecycle } from '../ai/agent-lifecycle.service.js';

export const COLD_EMAIL_OUTREACH_PROVIDERS = [
  'smartlead',
  'instantly',
  'emailbison',
  'manyreach',
  'reachinbox',
  'plusvibe',
  'sendkit',
] as const;

export const LINKEDIN_OUTREACH_PROVIDERS = [
  'heyreach',
  'prosp',
  'salesrobot',
  'aimfox',
  'gelee',
  'getsales',
  'reactin',
  'expandi',
] as const;

export const ALL_OUTREACH_PROVIDERS = [
  ...COLD_EMAIL_OUTREACH_PROVIDERS,
  ...LINKEDIN_OUTREACH_PROVIDERS,
] as const;

export type OutreachProviderKey = (typeof ALL_OUTREACH_PROVIDERS)[number];

const COLD_EMAIL_SET = new Set<string>(COLD_EMAIL_OUTREACH_PROVIDERS);
const LINKEDIN_SET = new Set<string>(LINKEDIN_OUTREACH_PROVIDERS);

export function isSupportedOutreachProvider(value: string): value is OutreachProviderKey {
  const clean = value.trim().toLowerCase();
  return COLD_EMAIL_SET.has(clean) || LINKEDIN_SET.has(clean);
}

export function channelForOutreachProvider(provider: OutreachProviderKey): 'email' | 'linkedin' {
  return LINKEDIN_SET.has(provider) ? 'linkedin' : 'email';
}

function prismaProviderForOutreach(provider: OutreachProviderKey): IntegrationProvider {
  if (provider === 'smartlead') return 'SMARTLEAD';
  if (provider === 'instantly') return 'INSTANTLY';
  return 'WEBHOOK';
}

export type NormalizedOutreachWebhook =
  | { ignored: true; reason: string; eventType: string }
  | {
      ignored: false;
      provider: OutreachProviderKey;
      channel: 'email' | 'linkedin';
      eventType: string;
      contactEmail: string;
      firstName?: string;
      lastName?: string;
      company?: string;
      linkedinUrl?: string;
      subject: string;
      bodyText: string;
      externalThreadId: string;
      externalMessageId: string;
      campaignId?: string;
      mailboxEmail?: string;
      receivedAt: Date;
    };

function pickString(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) return c.trim();
    if (typeof c === 'number' && Number.isFinite(c)) return String(c);
  }
  return '';
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const IGNORED_EVENT_TYPES = new Set([
  'email_open',
  'email_opened',
  'email_sent',
  'email_link_click',
  'link_clicked',
  'email_bounced',
  'lead_unsubscribed',
  'connection_request_sent',
  'profile_viewed',
  'post_liked',
]);

/**
 * Pure payload normalizer for all 15 Cold Email & LinkedIn outreach tools.
 */
export function normalizeOutreachWebhookPayload(
  provider: OutreachProviderKey,
  rawPayload: Record<string, unknown>
): NormalizedOutreachWebhook {
  const channel = channelForOutreachProvider(provider);
  const data = asObj(rawPayload.data);
  const replyObj = asObj(rawPayload.reply ?? rawPayload.reply_message ?? data.reply);
  const leadObj = asObj(rawPayload.lead ?? rawPayload.contact ?? rawPayload.prospect ?? data.lead);
  const msgObj = asObj(rawPayload.message ?? rawPayload.last_message ?? data.message);
  const bodyObj = asObj(rawPayload.body);
  const campaignObj = asObj(rawPayload.campaign ?? data.campaign);

  const eventType = pickString(
    rawPayload.event_type,
    rawPayload.eventType,
    rawPayload.event,
    rawPayload.type,
    data.event_type,
    'reply.received'
  );

  if (IGNORED_EVENT_TYPES.has(eventType.toLowerCase())) {
    return { ignored: true, reason: `non_reply_event:${eventType}`, eventType };
  }

  // Extract prospect email (or synthesize deterministic LinkedIn handle email if DM has no email)
  const rawEmail = pickString(
    rawPayload.sl_lead_email,
    rawPayload.lead_email,
    rawPayload.from_email,
    rawPayload.email,
    replyObj.from_email_address,
    replyObj.from_email,
    leadObj.email,
    leadObj.email_address,
    leadObj.work_email,
    data.lead_email,
    data.from_email
  ).toLowerCase();

  const linkedinUrl = pickString(
    rawPayload.linkedin_url,
    rawPayload.profile_url,
    leadObj.linkedin_url,
    leadObj.profile_url,
    leadObj.public_identifier
  );

  let contactEmail = rawEmail;
  if (!contactEmail && channel === 'linkedin' && linkedinUrl) {
    const slug = linkedinUrl
      .replace(/^https?:\/\/(www\.)?linkedin\.com\/in\//i, '')
      .replace(/[^a-z0-9._-]/gi, '')
      .toLowerCase()
      .slice(0, 48);
    if (slug) {
      contactEmail = `${slug}@linkedin.neqtra.local`;
    }
  }

  const rawText = pickString(
    replyObj.text,
    replyObj.text_body,
    replyObj.body,
    rawPayload.reply_text,
    rawPayload.reply_body,
    rawPayload.preview_text,
    rawPayload.text,
    bodyObj.text,
    msgObj.text,
    msgObj.body,
    msgObj.content,
    rawPayload.bodyText,
    data.text_body,
    data.reply_text
  );

  const rawHtml = pickString(
    replyObj.html,
    replyObj.html_body,
    rawPayload.reply_html,
    rawPayload.html_body,
    bodyObj.html,
    data.html_body
  );

  const bodyText = rawText || (rawHtml ? stripHtml(rawHtml) : '');

  if (!contactEmail || !bodyText) {
    return {
      ignored: true,
      reason: !contactEmail ? 'missing_contact_email' : 'missing_reply_body',
      eventType,
    };
  }

  const firstName = pickString(
    rawPayload.first_name,
    rawPayload.firstName,
    leadObj.first_name,
    leadObj.firstName,
    replyObj.from_name
  );
  const lastName = pickString(
    rawPayload.last_name,
    rawPayload.lastName,
    leadObj.last_name,
    leadObj.lastName
  );
  const company = pickString(
    rawPayload.company_name,
    rawPayload.company,
    leadObj.company_name,
    leadObj.company,
    leadObj.organization
  );

  const subject =
    pickString(
      rawPayload.reply_subject,
      rawPayload.subject,
      replyObj.subject,
      data.subject,
      campaignObj.name ? `${provider.toUpperCase()}: ${campaignObj.name}` : ''
    ) || (channel === 'linkedin' ? `LinkedIn message via ${provider}` : `Reply via ${provider}`);

  const campaignId = pickString(
    rawPayload.campaign_id,
    rawPayload.campaignId,
    campaignObj.id,
    data.campaign_id
  );

  const mailboxEmail = pickString(
    rawPayload.eaccount,
    rawPayload.sender_email,
    rawPayload.to_email,
    rawPayload.account_email,
    replyObj.to_email,
    data.sender_email
  ).toLowerCase();

  const externalMessageId =
    pickString(
      rawPayload.message_id,
      rawPayload.reply_id,
      rawPayload.stats_id,
      replyObj.id,
      msgObj.id,
      data.id
    ) ||
    crypto
      .createHash('sha256')
      .update(`${provider}:${contactEmail}:${bodyText.slice(0, 200)}`)
      .digest('hex')
      .slice(0, 32);

  const externalThreadId =
    pickString(
      rawPayload.thread_id,
      rawPayload.conversation_id,
      replyObj.thread_id,
      msgObj.conversation_id,
      data.thread_id
    ) || `${provider}:${campaignId || 'default'}:${contactEmail}`;

  const rawDate = pickString(
    rawPayload.timestamp,
    rawPayload.received_at,
    rawPayload.created_at,
    replyObj.created_at,
    msgObj.sent_at
  );
  const parsedDate = rawDate ? new Date(rawDate) : new Date();
  const receivedAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  return {
    ignored: false,
    provider,
    channel,
    eventType,
    contactEmail,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    company: company || undefined,
    linkedinUrl: linkedinUrl || undefined,
    subject,
    bodyText,
    externalThreadId,
    externalMessageId,
    campaignId: campaignId || undefined,
    mailboxEmail: mailboxEmail || undefined,
    receivedAt,
  };
}

/**
 * Timing-safe secret verification supporting header, Bearer, query param, or HMAC-SHA256.
 */
export function verifyOutreachWebhookSecret(input: {
  secret: string;
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
  querySecret?: string;
}): boolean {
  const headerVal = (name: string): string => {
    const v = input.headers[name];
    return Array.isArray(v) ? (v[0] ?? '').trim() : (v ?? '').trim();
  };

  const safeEq = (a: string, b: string) => {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };

  // 1. Direct shared secret via X-Webhook-Secret, Authorization: Bearer, or ?secret=
  const directCandidates = [
    headerVal('x-webhook-secret'),
    headerVal('x-neqtra-secret'),
    headerVal('authorization').replace(/^Bearer\s+/i, '').trim(),
    (input.querySecret ?? '').trim(),
  ].filter(Boolean);

  for (const cand of directCandidates) {
    if (safeEq(cand, input.secret)) return true;
  }

  // 2. HMAC-SHA256 over raw body via X-Neqtra-Signature or X-Signature-256
  const sigHeader = headerVal('x-neqtra-signature') || headerVal('x-signature-256');
  if (sigHeader) {
    const cleaned = sigHeader.replace(/^sha256=/i, '').trim();
    const expected = crypto.createHmac('sha256', input.secret).update(input.rawBody).digest('hex');
    if (safeEq(cleaned, expected)) return true;
  }

  return false;
}

/**
 * Creates or returns a per-workspace inbound webhook endpoint for a Cold Email or LinkedIn tool.
 */
export async function getOrCreateOutreachWebhookEndpoint(input: {
  organizationId: string;
  workspaceId: string;
  provider: OutreachProviderKey;
  apiKey?: string;
}) {
  const prismaProvider = prismaProviderForOutreach(input.provider);
  const displayName = `Outreach Webhook · ${input.provider}`;

  let existing = await prisma.integration.findFirst({
    where: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      provider: prismaProvider,
      displayName,
    },
  });

  let plainSecret: string;
  if (!existing) {
    plainSecret = `nq_wh_${crypto.randomBytes(24).toString('hex')}`;
    existing = await prisma.integration.create({
      data: {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        provider: prismaProvider,
        displayName,
        status: 'CONNECTED',
        encryptedWebhookSecret: encryptSecret(plainSecret, env.ENCRYPTION_KEY),
      },
    });
  } else if (!existing.encryptedWebhookSecret) {
    plainSecret = `nq_wh_${crypto.randomBytes(24).toString('hex')}`;
    existing = await prisma.integration.update({
      where: { id: existing.id },
      data: {
        status: 'CONNECTED',
        encryptedWebhookSecret: encryptSecret(plainSecret, env.ENCRYPTION_KEY),
      },
    });
  } else {
    plainSecret = decryptSecret(existing.encryptedWebhookSecret, env.ENCRYPTION_KEY);
  }

  if (input.apiKey?.trim()) {
    await prisma.integrationCredential.create({
      data: {
        organizationId: input.organizationId,
        integrationId: existing.id,
        encryptedPayload: encryptSecret(
          JSON.stringify({ apiKey: input.apiKey.trim(), provider: input.provider }),
          env.ENCRYPTION_KEY
        ),
      },
    });
  }

  const webhookUrl = `${env.API_URL}/api/v1/integrations/inbound/outreach/${input.provider}/${existing.id}`;
  return {
    integrationId: existing.id,
    provider: input.provider,
    channel: channelForOutreachProvider(input.provider),
    webhookUrl,
    webhookSecret: plainSecret,
    webhookUrlWithSecret: `${webhookUrl}?secret=${encodeURIComponent(plainSecret)}`,
  };
}

/**
 * Processes an authenticated Cold Email or LinkedIn inbound webhook reply:
 * deduplicates, ingests into Unified Inbox, and triggers the autonomous AI pipeline.
 */
export async function ingestOutreachWebhookReply(input: {
  provider: OutreachProviderKey;
  integrationId: string;
  rawBody: Buffer;
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
  querySecret?: string;
}) {
  const integration = await prisma.integration.findUnique({
    where: { id: input.integrationId },
    select: {
      id: true,
      organizationId: true,
      workspaceId: true,
      provider: true,
      encryptedWebhookSecret: true,
    },
  });
  if (!integration) throw new NotFoundError('Integration');
  if (!integration.encryptedWebhookSecret) {
    throw new AppError(401, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Webhook secret is not configured for this integration.');
  }

  const secret = decryptSecret(integration.encryptedWebhookSecret, env.ENCRYPTION_KEY);
  if (
    !verifyOutreachWebhookSecret({
      secret,
      rawBody: input.rawBody,
      headers: input.headers,
      querySecret: input.querySecret,
    })
  ) {
    throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid webhook secret or signature.');
  }

  const normalized = normalizeOutreachWebhookPayload(input.provider, input.body);
  if (normalized.ignored) {
    return {
      accepted: true,
      ignored: true,
      reason: normalized.reason,
      conversationId: null,
      duplicate: false,
    };
  }

  const idempotencyKey = `outreach:${integration.id}:${normalized.externalMessageId}`;
  const existingEvent = await prisma.webhookEvent.findUnique({
    where: { idempotencyKey },
  });
  if (existingEvent) {
    return {
      accepted: true,
      ignored: false,
      duplicate: true,
      eventId: existingEvent.id,
      conversationId: null,
    };
  }

  const event = await prisma.webhookEvent.create({
    data: {
      organizationId: integration.organizationId,
      integrationId: integration.id,
      provider: integration.provider,
      eventType: `outreach.${input.provider}.${normalized.eventType}`,
      idempotencyKey,
      payload: input.body as Prisma.InputJsonValue,
      verified: true,
      processedAt: new Date(),
    },
  });

  // Route email replies through Unified Inbox + autoReplyTo, and LinkedIn replies through full AI lifecycle
  if (normalized.channel === 'email') {
    const contact = await prisma.contact.upsert({
      where: {
        workspaceId_email: {
          workspaceId: integration.workspaceId,
          email: normalized.contactEmail,
        },
      },
      update: {
        firstName: normalized.firstName || undefined,
        lastName: normalized.lastName || undefined,
        company: normalized.company || undefined,
      },
      create: {
        organizationId: integration.organizationId,
        workspaceId: integration.workspaceId,
        email: normalized.contactEmail,
        firstName: normalized.firstName || normalized.contactEmail.split('@')[0],
        lastName: normalized.lastName ?? null,
        company: normalized.company ?? null,
        source: input.provider,
      },
    });

    let conv = await prisma.conversation.findFirst({
      where: {
        workspaceId: integration.workspaceId,
        externalThreadId: normalized.externalThreadId,
      },
    });
    if (!conv) {
      conv = await prisma.conversation.create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          contactId: contact.id,
          channel: 'email',
          externalThreadId: normalized.externalThreadId,
          subject: normalized.subject,
          status: 'OPEN',
          folder: 'INBOX',
          unreadCount: 1,
          lastMessageAt: normalized.receivedAt,
          lastMessageDirection: 'INBOUND',
        },
      });
    } else {
      await prisma.conversation.update({
        where: { id: conv.id },
        data: {
          status: 'OPEN',
          folder: 'INBOX',
          unreadCount: { increment: 1 },
          lastMessageAt: normalized.receivedAt,
          lastMessageDirection: 'INBOUND',
        },
      });
    }

    const msg = await prisma.message.create({
      data: {
        organizationId: integration.organizationId,
        conversationId: conv.id,
        senderType: 'CONTACT',
        direction: 'INBOUND',
        providerName: input.provider,
        recipientAddress: normalized.mailboxEmail ?? null,
        bodyText: normalized.bodyText,
        externalMessageId: normalized.externalMessageId,
        deliveryStatus: 'DELIVERED',
        sentAt: normalized.receivedAt,
        receivedAt: normalized.receivedAt,
        idempotencyKey,
        metadata: {
          sourceProvider: input.provider,
          campaignId: normalized.campaignId ?? null,
        } as Prisma.InputJsonValue,
      },
    });

    await recordActivityEvent({
      organizationId: integration.organizationId,
      workspaceId: integration.workspaceId,
      contactId: contact.id,
      conversationId: conv.id,
      eventType: 'MESSAGE_RECEIVED',
      title: `Inbound reply via ${input.provider}`,
      description: normalized.bodyText.slice(0, 140),
    });

    realtimeBus.emit(
      integration.organizationId,
      'message.created',
      { conversationId: conv.id, direction: 'INBOUND', provider: input.provider },
      integration.workspaceId
    );

    // Trigger autonomous AI reply pipeline asynchronously (honors Item 1 routing + Item 2 trace)
    void autoReplyTo({
      organizationId: integration.organizationId,
      workspaceId: integration.workspaceId,
      conversationId: conv.id,
      messageId: msg.id,
      fromEmail: normalized.contactEmail,
      receivedAt: normalized.receivedAt,
      isBulk: false,
      isAutomated: false,
    }).catch((err) => {
      logger.warn({ err, conversationId: conv.id, provider: input.provider }, 'outreach.auto_reply_failed');
    });

    return {
      accepted: true,
      ignored: false,
      duplicate: false,
      eventId: event.id,
      conversationId: conv.id,
      messageId: msg.id,
      channel: 'email' as const,
      provider: input.provider,
    };
  }

  // LinkedIn reply -> full AI lifecycle (ingests Contact + Conversation + Message + Agent Routing)
  const lifecycle = await processIncomingMessageLifecycle({
    organizationId: integration.organizationId,
    workspaceId: integration.workspaceId,
    contactEmail: normalized.contactEmail,
    firstName: normalized.firstName,
    lastName: normalized.lastName,
    company: normalized.company,
    channel: 'linkedin',
    subject: normalized.subject,
    bodyText: normalized.bodyText,
    externalThreadId: normalized.externalThreadId,
    externalMessageId: normalized.externalMessageId,
  });

  return {
    accepted: true,
    ignored: false,
    duplicate: false,
    eventId: event.id,
    conversationId: lifecycle.conversationId,
    channel: 'linkedin' as const,
    provider: input.provider,
  };
}
