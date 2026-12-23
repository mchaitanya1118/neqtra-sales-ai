import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { buildGmailRawMime } from '@neqtra/integrations';
import { encryptSecret } from '@neqtra/shared';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { useMockedFetch } from './test-fetch.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const OWN = `sender-${runId}@neqtra-test.com`;

useMockedFetch();

describe('CC / BCC & Teammate Looping (Item 3)', () => {
  let token = '';
  let org = '';
  let ws = '';
  let conversationId = '';
  let gmailSends: Array<{ raw: string; decoded: string }> = [];

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);

  beforeAll(async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `ccbcc-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'CC Test User',
        organizationName: `CC Org ${runId}`,
      })
      .expect(201);

    token = reg.body.data.accessToken;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;

    // Connect a Gmail integration
    const integration = await prisma.integration.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        provider: 'GMAIL',
        displayName: OWN,
        status: 'CONNECTED',
        accounts: { create: { organizationId: org, workspaceId: ws, externalAccountId: OWN, accountEmail: OWN } },
        oauthTokens: {
          create: {
            organizationId: org,
            encryptedAccessToken: encryptSecret('fake-gmail-token', env.ENCRYPTION_KEY),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
    expect(integration.id).toBeTruthy();

    const contact = await prisma.contact.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        email: `prospect-${runId}@client.com`,
        firstName: 'Alex',
        lastName: 'Buyer',
      },
    });
    const conv = await prisma.conversation.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        contactId: contact.id,
        channel: 'email',
        subject: 'Enterprise Rollout',
        status: 'OPEN',
        folder: 'INBOX',
      },
    });
    conversationId = conv.id;
  });

  beforeEach(() => {
    gmailSends = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes('gmail.googleapis.com') && u.includes('/messages/send')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { raw?: string };
        const raw = body.raw ?? '';
        const decoded = Buffer.from(raw, 'base64url').toString('utf8');
        gmailSends.push({ raw, decoded });
        return new Response(JSON.stringify({ id: `gmail-msg-${gmailSends.length}`, threadId: 't-1' }), {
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

  it('includes Cc and Bcc headers in Gmail MIME payload', () => {
    const raw = buildGmailRawMime({
      accessToken: 'tok',
      fromEmail: OWN,
      to: 'prospect@client.com',
      cc: ['ae@neqtra.com', 'se@neqtra.com'],
      bcc: ['crm@neqtra.com'],
      subject: 'Looping in our Solutions Engineer',
      bodyText: 'Hi Alex, looping in Priya from engineering.',
    });
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('Cc: ae@neqtra.com, se@neqtra.com');
    expect(decoded).toContain('Bcc: crm@neqtra.com');
  });

  it('sends outbound reply with CC & BCC through the outbox and persists them on Message.metadata', async () => {
    const res = await as(request(app).post(`/api/v1/conversations/${conversationId}/messages`))
      .send({
        bodyText: 'Looping in our AE and keeping our CRM on BCC.',
        cc: ['AE@neqtra.com', 'ae@neqtra.com', 'se@neqtra.com'],
        bcc: ['crm-log@neqtra.com'],
      })
      .expect(201);

    expect(gmailSends).toHaveLength(1);
    expect(gmailSends[0].decoded).toContain('Cc: ae@neqtra.com, se@neqtra.com');
    expect(gmailSends[0].decoded).toContain('Bcc: crm-log@neqtra.com');

    const msg = res.body.data;
    expect(msg.deliveryStatus).toBe('SENT');
    expect(msg.metadata?.cc).toEqual(['AE@neqtra.com', 'ae@neqtra.com', 'se@neqtra.com']);
    expect(msg.metadata?.bcc).toEqual(['crm-log@neqtra.com']);
  });

  it('rejects invalid email addresses in cc/bcc with 400', async () => {
    await as(request(app).post(`/api/v1/conversations/${conversationId}/messages`))
      .send({
        bodyText: 'Test invalid cc',
        cc: ['not-an-email'],
      })
      .expect(400);
  });
});
