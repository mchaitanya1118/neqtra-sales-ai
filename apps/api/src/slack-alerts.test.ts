import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '@neqtra/shared';

process.env.SLACK_ALERTS_IN_TESTS = 'true';
const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const db = vi.hoisted(() => ({
  integration: { findFirst: vi.fn() },
  conversation: { findFirst: vi.fn() },
  integrationLog: { create: vi.fn(async () => ({})) },
}));
const slack = vi.hoisted(() => ({ postSlackNotification: vi.fn() }));
vi.mock('@neqtra/database', () => ({ prisma: db }));
vi.mock('@neqtra/integrations', () => slack);
vi.mock('./config/env.js', () => ({
  env: { NODE_ENV: 'test', ENCRYPTION_KEY: KEY, APP_URL: 'https://neqtra.example/' },
}));

const { notifySlackApprovalPending } = await import('./modules/notifications/slack-alerts.js');

const input = {
  organizationId: 'org-1',
  workspaceId: 'ws-1',
  conversationId: 'conv-1',
  proposedReply: 'Thanks <Ada>, here are three times for a call.',
};

function slackIntegration(creds: Record<string, string>) {
  return {
    id: 'int-1',
    settings: null,
    credentials: [{ encryptedPayload: encryptSecret(JSON.stringify(creds), KEY) }],
    oauthTokens: [],
  };
}

describe('notifySlackApprovalPending', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does nothing when Slack is not connected', async () => {
    db.integration.findFirst.mockResolvedValue(null);
    expect(await notifySlackApprovalPending(input)).toEqual({ posted: false, reason: 'not_configured' });
    expect(slack.postSlackNotification).not.toHaveBeenCalled();
  });

  it('does nothing when no alert channel is set', async () => {
    db.integration.findFirst.mockResolvedValue(slackIntegration({ botToken: 'xoxb-1' }));
    expect((await notifySlackApprovalPending(input)).posted).toBe(false);
    expect(slack.postSlackNotification).not.toHaveBeenCalled();
  });

  it('posts the lead, an escaped excerpt and a review link to the alert channel', async () => {
    db.integration.findFirst.mockResolvedValue(
      slackIntegration({ botToken: 'xoxb-1', approvalChannel: '#approvals' })
    );
    db.conversation.findFirst.mockResolvedValue({
      subject: 'Pricing',
      channel: 'email',
      contact: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@x.test', company: 'Acme' },
    });
    slack.postSlackNotification.mockResolvedValue({ ok: true });

    expect(await notifySlackApprovalPending(input)).toEqual({ posted: true });
    const call = slack.postSlackNotification.mock.calls[0][0];
    expect(call.botToken).toBe('xoxb-1');
    expect(call.channel).toBe('#approvals');
    expect(call.text).toContain('Ada Lovelace (Acme)');
    expect(call.text).toContain('&lt;Ada&gt;');
    expect(call.text).toContain('<https://neqtra.example/app/inbox?conversation=conv-1|Review in Neqtra>');
  });

  it('logs a Slack rejection on the integration and never throws', async () => {
    db.integration.findFirst.mockResolvedValue(slackIntegration({ botToken: 'xoxb-1', channel: '#c' }));
    db.conversation.findFirst.mockResolvedValue(null);
    slack.postSlackNotification.mockResolvedValue({ ok: false, error: 'not_in_channel' });

    expect(await notifySlackApprovalPending(input)).toEqual({ posted: false, reason: 'not_in_channel' });
    expect(db.integrationLog.create).toHaveBeenCalledOnce();
  });
});
