import { prisma, type IntegrationProvider, type Prisma } from '@neqtra/database';
import { decryptSecret, NotFoundError } from '@neqtra/shared';
import { getProviderAdapter } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { assertSafeExternalUrl } from '../../lib/ssrf.js';

export const CRM_PROVIDERS: IntegrationProvider[] = [
  'HUBSPOT',
  'SALESFORCE',
  'PIPEDRIVE',
  'GOHIGHLEVEL',
];

export interface CrmContactPayload {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  leadScore?: number | null;
  stageName?: string | null;
  note?: string | null;
}

export interface CrmPushItemResult {
  provider: IntegrationProvider;
  integrationId: string;
  ok: boolean;
  externalId?: string | null;
  action?: 'created' | 'updated' | 'upserted';
  error?: string;
}

/**
 * Pure CRM request builder for HubSpot, Salesforce, Pipedrive, and GoHighLevel.
 */
export function buildCrmContactProperties(
  provider: IntegrationProvider,
  contact: CrmContactPayload
): Record<string, unknown> {
  const fullName = [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim() || contact.email;

  switch (provider) {
    case 'HUBSPOT':
      return {
        email: contact.email,
        ...(contact.firstName ? { firstname: contact.firstName } : {}),
        ...(contact.lastName ? { lastname: contact.lastName } : {}),
        ...(contact.company ? { company: contact.company } : {}),
        ...(contact.phone ? { phone: contact.phone } : {}),
        ...(contact.jobTitle ? { jobtitle: contact.jobTitle } : {}),
        lifecyclestage: contact.stageName?.toLowerCase().includes('meeting') ? 'opportunity' : 'lead',
      };
    case 'SALESFORCE':
      return {
        Email: contact.email,
        FirstName: contact.firstName || undefined,
        LastName: contact.lastName || contact.firstName || contact.email.split('@')[0],
        Phone: contact.phone || undefined,
        Title: contact.jobTitle || undefined,
        Description: contact.note || (contact.stageName ? `NEQTRA Stage: ${contact.stageName}` : undefined),
      };
    case 'PIPEDRIVE':
      return {
        name: fullName,
        email: [{ value: contact.email, primary: true, label: 'work' }],
        ...(contact.phone ? { phone: [{ value: contact.phone, primary: true, label: 'work' }] } : {}),
      };
    case 'GOHIGHLEVEL':
      return {
        email: contact.email,
        firstName: contact.firstName || undefined,
        lastName: contact.lastName || undefined,
        name: fullName,
        companyName: contact.company || undefined,
        phone: contact.phone || undefined,
        tags: [
          'neqtra-ai',
          ...(contact.stageName ? [contact.stageName.toLowerCase().replace(/\s+/g, '-')] : []),
        ],
      };
    default:
      return { email: contact.email, name: fullName };
  }
}

async function resolveCrmCredentials(integration: {
  id: string;
  provider: IntegrationProvider;
  credentials: Array<{ encryptedPayload: string }>;
  oauthTokens: Array<{
    id: string;
    integrationId: string;
    encryptedAccessToken: string;
    encryptedRefreshToken: string | null;
    expiresAt: Date | null;
  }>;
}): Promise<Record<string, string>> {
  const creds: Record<string, string> = integration.credentials[0]
    ? (JSON.parse(
        decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
      ) as Record<string, string>)
    : {};
  if (integration.oauthTokens[0]) {
    creds.accessToken = await resolveFreshOAuthAccessToken(
      integration.provider,
      integration.oauthTokens[0] as Parameters<typeof resolveFreshOAuthAccessToken>[1]
    );
  }
  return creds;
}

async function pushToSingleCrm(input: {
  integration: {
    id: string;
    organizationId: string;
    workspaceId: string;
    provider: IntegrationProvider;
    credentials: Array<{ encryptedPayload: string }>;
    oauthTokens: Array<{
      id: string;
      integrationId: string;
      encryptedAccessToken: string;
      encryptedRefreshToken: string | null;
      expiresAt: Date | null;
    }>;
  };
  contactId: string;
  payload: CrmContactPayload;
  existingExternalId?: string | null;
}): Promise<CrmPushItemResult> {
  const { integration, payload, existingExternalId } = input;
  try {
    const creds = await resolveCrmCredentials(integration);
    const token = creds.accessToken || creds.apiKey || creds.apiToken || '';
    if (!token) {
      return {
        provider: integration.provider,
        integrationId: integration.id,
        ok: false,
        error: 'Missing CRM API token or OAuth access token.',
      };
    }

    let externalId: string | null = existingExternalId ?? null;
    let action: 'created' | 'updated' | 'upserted' = 'upserted';

    if (integration.provider === 'HUBSPOT') {
      const adapter = getProviderAdapter('HUBSPOT');
      if (adapter?.upsertContact) {
        const res = await adapter.upsertContact(
          { ...creds, apiKey: token },
          {
            email: payload.email,
            firstName: payload.firstName ?? undefined,
            lastName: payload.lastName ?? undefined,
            company: payload.company ?? undefined,
            jobTitle: payload.jobTitle ?? undefined,
          }
        );
        externalId = res.externalId ?? externalId;
        action = existingExternalId ? 'updated' : 'created';
      }
    } else if (integration.provider === 'SALESFORCE') {
      const instanceUrl = (creds.instanceUrl || creds.apiBaseUrl || '').replace(/\/$/, '');
      if (!instanceUrl) {
        return {
          provider: 'SALESFORCE',
          integrationId: integration.id,
          ok: false,
          error: 'Salesforce instanceUrl is not configured.',
        };
      }
      await assertSafeExternalUrl(instanceUrl);
      const props = buildCrmContactProperties('SALESFORCE', payload);
      const url = existingExternalId
        ? `${instanceUrl}/services/data/v59.0/sobjects/Contact/${encodeURIComponent(existingExternalId)}`
        : `${instanceUrl}/services/data/v59.0/sobjects/Contact`;
      const resp = await fetch(url, {
        method: existingExternalId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(props),
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => `HTTP ${resp.status}`);
        return { provider: 'SALESFORCE', integrationId: integration.id, ok: false, error: txt.slice(0, 200) };
      }
      if (!existingExternalId) {
        const body = (await resp.json().catch(() => ({}))) as { id?: string };
        externalId = body.id ?? null;
        action = 'created';
      } else {
        action = 'updated';
      }
    } else if (integration.provider === 'PIPEDRIVE') {
      const domain = (creds.companyDomain || 'api').replace(/\.pipedrive\.com$/i, '');
      const base = `https://${domain}.pipedrive.com/v1/persons`;
      const url = existingExternalId
        ? `${base}/${encodeURIComponent(existingExternalId)}?api_token=${encodeURIComponent(token)}`
        : `${base}?api_token=${encodeURIComponent(token)}`;
      const props = buildCrmContactProperties('PIPEDRIVE', payload);
      const resp = await fetch(url, {
        method: existingExternalId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(props),
      });
      const body = (await resp.json().catch(() => ({}))) as { success?: boolean; data?: { id?: number }; error?: string };
      if (!resp.ok || !body.success) {
        return {
          provider: 'PIPEDRIVE',
          integrationId: integration.id,
          ok: false,
          error: body.error ?? `Pipedrive HTTP ${resp.status}`,
        };
      }
      externalId = body.data?.id ? String(body.data.id) : externalId;
      action = existingExternalId ? 'updated' : 'created';
    } else if (integration.provider === 'GOHIGHLEVEL') {
      const props = buildCrmContactProperties('GOHIGHLEVEL', payload);
      const resp = await fetch('https://services.leadconnectorhq.com/contacts/upsert', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Version: '2021-07-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...props,
          ...(creds.locationId ? { locationId: creds.locationId } : {}),
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as { contact?: { id?: string }; message?: string };
      if (!resp.ok) {
        return {
          provider: 'GOHIGHLEVEL',
          integrationId: integration.id,
          ok: false,
          error: body.message ?? `GoHighLevel HTTP ${resp.status}`,
        };
      }
      externalId = body.contact?.id ?? externalId;
      action = 'upserted';
    }

    if (externalId) {
      await prisma.externalRecordMapping.upsert({
        where: {
          integrationId_entityType_externalId: {
            integrationId: integration.id,
            entityType: 'contact',
            externalId,
          },
        },
        update: {
          internalId: input.contactId,
          lastSyncedAt: new Date(),
        },
        create: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          provider: integration.provider,
          entityType: 'contact',
          internalId: input.contactId,
          externalId,
          lastSyncedAt: new Date(),
        },
      });
    }

    await prisma.integrationLog
      .create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          level: 'info',
          action: 'crm.contact_pushed',
          message: `Synced ${payload.email} (${action}${externalId ? ` · #${externalId}` : ''})`,
        },
      })
      .catch(() => {});

    return {
      provider: integration.provider,
      integrationId: integration.id,
      ok: true,
      externalId,
      action,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'CRM push failed';
    logger.warn({ err: msg, integrationId: integration.id, provider: integration.provider }, 'crm.push_failed');
    await prisma.integrationLog
      .create({
        data: {
          organizationId: integration.organizationId,
          workspaceId: integration.workspaceId,
          integrationId: integration.id,
          level: 'error',
          action: 'crm.contact_push_failed',
          message: msg.slice(0, 500),
        },
      })
      .catch(() => {});
    return {
      provider: integration.provider,
      integrationId: integration.id,
      ok: false,
      error: msg,
    };
  }
}

/**
 * Pushes a Contact (and its latest Lead stage / booking note) to all connected CRMs in the workspace.
 * Uses ExternalRecordMapping to prevent duplicates and updates existing CRM records cleanly.
 */
export async function pushContactToConnectedCrms(input: {
  organizationId: string;
  workspaceId: string;
  contactId: string;
  note?: string | null;
  triggerEvent?: string;
}): Promise<{ pushedCount: number; failedCount: number; results: CrmPushItemResult[] }> {
  const crms = await prisma.integration.findMany({
    where: {
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      provider: { in: CRM_PROVIDERS },
      status: 'CONNECTED',
    },
    include: {
      credentials: { orderBy: { createdAt: 'desc' }, take: 1 },
      oauthTokens: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

  if (crms.length === 0) {
    return { pushedCount: 0, failedCount: 0, results: [] };
  }

  const contact = await prisma.contact.findFirst({
    where: {
      id: input.contactId,
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      deletedAt: null,
    },
    include: {
      leads: {
        where: { deletedAt: null },
        take: 1,
        include: { stage: { select: { name: true } } },
      },
    },
  });
  if (!contact) throw new NotFoundError('Contact');

  const lead = contact.leads[0];
  const payload: CrmContactPayload = {
    email: contact.email,
    firstName: contact.firstName,
    lastName: contact.lastName,
    company: contact.company,
    phone: contact.phone,
    jobTitle: contact.jobTitle,
    leadScore: lead?.score ?? null,
    stageName: lead?.stage?.name ?? null,
    note: input.note ?? null,
  };

  const mappings = await prisma.externalRecordMapping.findMany({
    where: {
      integrationId: { in: crms.map((c) => c.id) },
      entityType: 'contact',
      internalId: contact.id,
    },
  });
  const mapByIntegration = new Map(mappings.map((m) => [m.integrationId, m.externalId]));

  const results: CrmPushItemResult[] = [];
  for (const crm of crms) {
    const res = await pushToSingleCrm({
      integration: crm,
      contactId: contact.id,
      payload,
      existingExternalId: mapByIntegration.get(crm.id) ?? null,
    });
    results.push(res);
  }

  const pushedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - pushedCount;
  return { pushedCount, failedCount, results };
}

/**
 * Returns connected CRMs and sync mapping counts for the workspace.
 */
export async function getWorkspaceCrmStatus(organizationId: string, workspaceId: string) {
  const crms = await prisma.integration.findMany({
    where: {
      organizationId,
      workspaceId,
      provider: { in: CRM_PROVIDERS },
      status: 'CONNECTED',
    },
    select: {
      id: true,
      provider: true,
      displayName: true,
      lastSyncedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  });

  const syncedContacts = crms.length
    ? await prisma.externalRecordMapping.count({
        where: {
          integrationId: { in: crms.map((c) => c.id) },
          entityType: 'contact',
        },
      })
    : 0;

  return {
    connected: crms.length > 0,
    syncedContacts,
    crms,
  };
}
