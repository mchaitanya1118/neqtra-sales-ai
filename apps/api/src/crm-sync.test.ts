import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { buildCrmContactProperties } from './modules/integrations/crm-sync.service.js';
import { useMockedFetch } from './test-fetch.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

useMockedFetch();

describe('Bi-Directional CRM Sync — HubSpot, Salesforce, Pipedrive & GoHighLevel (Item 8)', () => {
  let token = '';
  let org = '';
  let ws = '';
  let contactId = '';
  let integrationId = '';
  let crmCalls: Array<{ url: string; method: string; body: unknown }> = [];

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);

  beforeAll(async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `crm-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'CRM Sync Owner',
        organizationName: `CRM Org ${runId}`,
      })
      .expect(201);

    token = reg.body.data.accessToken;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;

    // Connect a Pipedrive CRM integration in the workspace
    const integration = await prisma.integration.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        provider: 'PIPEDRIVE',
        displayName: 'Pipedrive Sales CRM',
        status: 'CONNECTED',
        credentials: {
          create: {
            organizationId: org,
            encryptedPayload: encryptSecret(
              JSON.stringify({ apiToken: 'pd_test_token_123', companyDomain: 'neqtra' }),
              env.ENCRYPTION_KEY
            ),
          },
        },
      },
    });
    integrationId = integration.id;

    const contact = await prisma.contact.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        email: `buyer-${runId}@enterprise.io`,
        firstName: 'Elena',
        lastName: 'Vance',
        company: 'Enterprise Co',
        phone: '+14155551234',
      },
    });
    contactId = contact.id;
  });

  beforeEach(() => {
    crmCalls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      const method = String(init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      crmCalls.push({ url: u, method, body });

      if (u.includes('pipedrive.com/v1/persons')) {
        return new Response(JSON.stringify({ success: true, data: { id: 88421 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (org) {
      await prisma.organization.delete({ where: { id: org } }).catch(() => {});
    }
  });

  it('builds provider-native payloads for HubSpot, Salesforce, Pipedrive, and GoHighLevel', () => {
    const sample = {
      email: 'elena@enterprise.io',
      firstName: 'Elena',
      lastName: 'Vance',
      company: 'Enterprise Co',
      phone: '+14155551234',
      stageName: 'Meeting Booked',
    };

    expect(buildCrmContactProperties('HUBSPOT', sample)).toMatchObject({
      email: 'elena@enterprise.io',
      firstname: 'Elena',
      lifecyclestage: 'opportunity',
    });
    expect(buildCrmContactProperties('SALESFORCE', sample)).toMatchObject({
      Email: 'elena@enterprise.io',
      LastName: 'Vance',
    });
    expect(buildCrmContactProperties('PIPEDRIVE', sample)).toMatchObject({
      name: 'Elena Vance',
    });
    expect(buildCrmContactProperties('GOHIGHLEVEL', sample)).toMatchObject({
      email: 'elena@enterprise.io',
      companyName: 'Enterprise Co',
      tags: ['neqtra-ai', 'meeting-booked'],
    });
  });

  it('pushes a contact to connected CRMs, stores ExternalRecordMapping, and updates instead of duplicating on second push', async () => {
    // First push -> POST (create)
    const first = await as(request(app).post('/api/v1/integrations/crm/push-contact'))
      .send({ contactId, note: 'Booked Enterprise Demo' })
      .expect(200);

    expect(first.body.data.pushedCount).toBe(1);
    expect(first.body.data.results[0]).toMatchObject({
      provider: 'PIPEDRIVE',
      ok: true,
      externalId: '88421',
      action: 'created',
    });
    expect(crmCalls[0].method).toBe('POST');

    // Verify CRM status endpoint reflects synced count = 1
    const status = await as(request(app).get('/api/v1/integrations/crm/status')).expect(200);
    expect(status.body.data.connected).toBe(true);
    expect(status.body.data.syncedContacts).toBe(1);
    expect(status.body.data.crms[0].id).toBe(integrationId);

    // Second push -> PUT (update existing mapped externalId 88421)
    const second = await as(request(app).post('/api/v1/integrations/crm/push-contact'))
      .send({ contactId })
      .expect(200);

    expect(second.body.data.results[0]).toMatchObject({
      provider: 'PIPEDRIVE',
      ok: true,
      externalId: '88421',
      action: 'updated',
    });
    expect(crmCalls[1].method).toBe('PUT');
    expect(crmCalls[1].url).toContain('/v1/persons/88421');
  });
});
