import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import {
  normalizeOutreachWebhookPayload,
  verifyOutreachWebhookSecret,
} from './modules/integrations/outreach-webhooks.service.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

describe('Cold Email & LinkedIn Inbound Webhooks (Item 5)', () => {
  let token = '';
  let org = '';
  let ws = '';

  const as = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', org)
      .set('X-Workspace-Id', ws);

  beforeAll(async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `outreach-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'Outreach Webhook Owner',
        organizationName: `Outreach Org ${runId}`,
      })
      .expect(201);

    token = reg.body.data.accessToken;
    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;
  });

  afterAll(async () => {
    if (org) {
      await prisma.organization.delete({ where: { id: org } }).catch(() => {});
    }
  });

  it('normalizes Smartlead, Instantly, EmailBison (HTML), and HeyReach (LinkedIn DM) payloads', () => {
    const sl = normalizeOutreachWebhookPayload('smartlead', {
      event_type: 'EMAIL_REPLY',
      sl_lead_email: 'vp@acme.io',
      first_name: 'Maya',
      subject: 'Re: Scaling outbound',
      reply_message: { text: 'Yes, let us talk Thursday afternoon!' },
      campaign_id: 901,
      stats_id: 'sl-stat-1',
    });
    expect(sl.ignored).toBe(false);
    if (!sl.ignored) {
      expect(sl.channel).toBe('email');
      expect(sl.contactEmail).toBe('vp@acme.io');
      expect(sl.bodyText).toBe('Yes, let us talk Thursday afternoon!');
      expect(sl.campaignId).toBe('901');
    }

    const eb = normalizeOutreachWebhookPayload('emailbison', {
      event: 'reply_received',
      data: {
        reply: {
          from_email_address: 'cto@bison.co',
          html_body: '<p>Hi there,</p><p>Send over pricing please.</p>',
          subject: 'Re: Quick question',
        },
      },
    });
    expect(eb.ignored).toBe(false);
    if (!eb.ignored) {
      expect(eb.contactEmail).toBe('cto@bison.co');
      expect(eb.bodyText).toContain('Send over pricing please.');
      expect(eb.bodyText).not.toContain('<p>');
    }

    const hr = normalizeOutreachWebhookPayload('heyreach', {
      event_type: 'EVERY_MESSAGE_REPLY_RECEIVED',
      lead: {
        first_name: 'Jordan',
        last_name: 'Lee',
        company_name: 'CloudScale',
        linkedin_url: 'https://www.linkedin.com/in/jordan-lee-99/',
      },
      message: { id: 'hr-msg-1', text: 'Happy to connect on this!' },
      conversation_id: 'hr-conv-42',
    });
    expect(hr.ignored).toBe(false);
    if (!hr.ignored) {
      expect(hr.channel).toBe('linkedin');
      expect(hr.contactEmail).toBe('jordan-lee-99@linkedin.neqtra.local');
      expect(hr.company).toBe('CloudScale');
      expect(hr.externalThreadId).toBe('hr-conv-42');
    }
  });

  it('ignores non-reply tracking events like EMAIL_OPEN', () => {
    const ignored = normalizeOutreachWebhookPayload('instantly', {
      event_type: 'EMAIL_OPEN',
      lead_email: 'lead@test.com',
    });
    expect(ignored.ignored).toBe(true);
  });

  it('verifies X-Webhook-Secret, ?secret=, and HMAC-SHA256 signatures safely', () => {
    const secret = 'nq_wh_supersecret123';
    const rawBody = Buffer.from(JSON.stringify({ hello: 'world' }));
    const hmac = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(
      verifyOutreachWebhookSecret({ secret, rawBody, headers: { 'x-webhook-secret': secret } })
    ).toBe(true);
    expect(
      verifyOutreachWebhookSecret({ secret, rawBody, headers: {}, querySecret: secret })
    ).toBe(true);
    expect(
      verifyOutreachWebhookSecret({
        secret,
        rawBody,
        headers: { 'x-neqtra-signature': `sha256=${hmac}` },
      })
    ).toBe(true);
    expect(
      verifyOutreachWebhookSecret({ secret, rawBody, headers: { 'x-webhook-secret': 'wrong' } })
    ).toBe(false);
  });

  it('provisions a Smartlead webhook, ingests a reply into Inbox, deduplicates retries, and rejects bad secrets', async () => {
    const provRes = await as(request(app).post('/api/v1/integrations/outreach-webhook'))
      .send({ provider: 'smartlead', apiKey: 'sl_test_key_12345' })
      .expect(201);

    const { integrationId, webhookSecret } = provRes.body.data as {
      integrationId: string;
      webhookSecret: string;
    };
    expect(integrationId).toBeTruthy();
    expect(webhookSecret).toMatch(/^nq_wh_/);

    const payload = {
      event_type: 'EMAIL_REPLY',
      sl_lead_email: `lead-${runId}@prospect.io`,
      first_name: 'Sam',
      subject: 'Re: AI Sales Automation',
      reply_message: { text: 'Looks great — can we meet tomorrow at 2pm?' },
      stats_id: `sl-msg-${runId}`,
      thread_id: `sl-thread-${runId}`,
    };

    // Wrong secret -> 401
    await request(app)
      .post(`/api/v1/integrations/inbound/outreach/smartlead/${integrationId}?secret=bad_secret`)
      .send(payload)
      .expect(401);

    // Valid secret -> 200 & creates Conversation + Message
    const first = await request(app)
      .post(`/api/v1/integrations/inbound/outreach/smartlead/${integrationId}?secret=${webhookSecret}`)
      .send(payload)
      .expect(200);

    expect(first.body.data.accepted).toBe(true);
    expect(first.body.data.duplicate).toBe(false);
    expect(first.body.data.conversationId).toBeTruthy();

    // Exact retry -> deduplicated cleanly
    const retry = await request(app)
      .post(`/api/v1/integrations/inbound/outreach/smartlead/${integrationId}`)
      .set('X-Webhook-Secret', webhookSecret)
      .send(payload)
      .expect(200);

    expect(retry.body.data.duplicate).toBe(true);
  });
});
