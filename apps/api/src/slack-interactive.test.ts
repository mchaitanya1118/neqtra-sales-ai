import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import {
  buildSlackApprovalBlocks,
  SLACK_ACTION_APPROVE,
  SLACK_ACTION_REJECT,
  verifySlackInteractiveSignature,
} from './modules/notifications/slack-alerts.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

describe('Slack Interactive Approvals & Instant Notifications (Item 6)', () => {
  let org = '';
  let ws = '';
  let approvalId = '';
  let conversationId = '';
  const signingSecret = 'slack_test_signing_secret_xyz';

  beforeAll(async () => {
    process.env.SLACK_SIGNING_SECRET = signingSecret;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `slack-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'Slack Owner',
        organizationName: `Slack Org ${runId}`,
      })
      .expect(201);

    org = reg.body.data.user.organizations[0].id;
    ws = reg.body.data.user.organizations[0].workspaces[0].id;

    const contact = await prisma.contact.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        email: `lead-${runId}@client.io`,
        firstName: 'Jordan',
        lastName: 'VP',
      },
    });
    const conv = await prisma.conversation.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        contactId: contact.id,
        channel: 'email',
        subject: 'Enterprise Demo',
        status: 'AWAITING_APPROVAL',
        folder: 'INBOX',
      },
    });
    conversationId = conv.id;

    const approval = await prisma.approvalRequest.create({
      data: {
        organizationId: org,
        workspaceId: ws,
        conversationId: conv.id,
        proposedReply: 'Hi Jordan, happy to share our enterprise pricing deck!',
        status: 'PENDING',
      },
    });
    approvalId = approval.id;
  });

  afterAll(async () => {
    delete process.env.SLACK_SIGNING_SECRET;
    if (org) {
      await prisma.organization.delete({ where: { id: org } }).catch(() => {});
    }
  });

  it('builds rich Slack Block Kit approval card with Approve & Send, Reject, and Open buttons', () => {
    const built = buildSlackApprovalBlocks({
      approvalId: 'appr-123',
      conversationId: 'conv-456',
      leadLabel: 'Jordan VP (Acme)',
      subject: 'Enterprise Demo',
      intent: 'MEETING_REQUEST',
      confidence: 0.92,
      proposedReply: 'Hi Jordan, how does Thursday at 2pm look?',
      appUrl: 'https://neqtra.com',
    });

    expect(built.blocks).toHaveLength(4);
    const actionsBlock = built.blocks[3] as { type: string; elements: Array<{ action_id: string; value?: string; url?: string }> };
    expect(actionsBlock.type).toBe('actions');
    expect(actionsBlock.elements.map((e) => e.action_id)).toEqual([
      SLACK_ACTION_APPROVE,
      SLACK_ACTION_REJECT,
      'neqtra_open_inbox',
    ]);
    expect(actionsBlock.elements[0].value).toBe('appr-123');
    expect(actionsBlock.elements[2].url).toBe('https://neqtra.com/app/inbox?conversation=conv-456');
  });

  it('verifies official Slack v0 HMAC-SHA256 signatures and rejects stale timestamps', () => {
    const rawBody = JSON.stringify({ actions: [{ action_id: SLACK_ACTION_REJECT, value: 'x' }] });
    const nowSec = 1797966000;
    const sig = `v0=${crypto
      .createHmac('sha256', signingSecret)
      .update(`v0:${nowSec}:${rawBody}`)
      .digest('hex')}`;

    expect(
      verifySlackInteractiveSignature({
        signingSecret,
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: sig,
        nowSec,
      }).valid
    ).toBe(true);

    // 10 minutes stale -> rejected
    expect(
      verifySlackInteractiveSignature({
        signingSecret,
        rawBody,
        timestampHeader: String(nowSec - 600),
        signatureHeader: sig,
        nowSec,
      }).valid
    ).toBe(false);

    // Tampered signature -> rejected
    expect(
      verifySlackInteractiveSignature({
        signingSecret,
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: 'v0=deadbeef',
        nowSec,
      }).valid
    ).toBe(false);
  });

  it('rejects unsigned Slack interactivity requests with 401 and processes signed Reject end-to-end', async () => {
    const payloadObj = {
      actions: [{ action_id: SLACK_ACTION_REJECT, value: approvalId }],
      user: { username: 'mehar' },
    };
    const rawStr = JSON.stringify(payloadObj);

    // Unsigned -> 401
    await request(app)
      .post('/api/v1/integrations/inbound/slack/interactive')
      .set('Content-Type', 'application/json')
      .send(rawStr)
      .expect(401);

    // Valid Slack signature -> 200 & marks approval REJECTED and reopens conversation
    const ts = Math.floor(Date.now() / 1000);
    const sig = `v0=${crypto
      .createHmac('sha256', signingSecret)
      .update(`v0:${ts}:${rawStr}`)
      .digest('hex')}`;

    const ok = await request(app)
      .post('/api/v1/integrations/inbound/slack/interactive')
      .set('Content-Type', 'application/json')
      .set('X-Slack-Request-Timestamp', String(ts))
      .set('X-Slack-Signature', sig)
      .send(rawStr)
      .expect(200);

    expect(ok.body.replace_original).toBe(true);
    expect(ok.body.text).toContain('rejected by @mehar');

    const updatedApproval = await prisma.approvalRequest.findUnique({ where: { id: approvalId } });
    expect(updatedApproval?.status).toBe('REJECTED');

    const updatedConv = await prisma.conversation.findUnique({ where: { id: conversationId } });
    expect(updatedConv?.status).toBe('OPEN');
  });
});
