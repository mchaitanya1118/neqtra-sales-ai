import { describe, expect, it } from 'vitest';
import {
  resolveAgentForMessage,
  type RoutableAgent,
} from './modules/ai/agent-router.service.js';

function makeAgent(overrides: Partial<RoutableAgent> & { id: string; name: string }): RoutableAgent {
  const now = new Date('2026-12-22T10:00:00.000Z');
  return {
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    configuration: {
      connectedChannels: ['email'],
      scopeType: 'WORKSPACE',
      triggerKeywords: [],
      keywordMatchMode: 'any',
      senderEmails: [],
      priority: 100,
      automationRules: null,
    },
    ...overrides,
  };
}

describe('Multi-Agent Scope & Routing Engine (Item 1)', () => {
  const workspaceAgent = makeAgent({
    id: 'agent-ws',
    name: 'Workspace Default Agent',
    configuration: {
      connectedChannels: ['email'],
      scopeType: 'WORKSPACE',
      priority: 100,
    },
  });

  const keywordAnyAgent = makeAgent({
    id: 'agent-kw-any',
    name: 'Enterprise Keyword Agent',
    configuration: {
      connectedChannels: ['email'],
      scopeType: 'TRIGGER_KEYWORDS',
      triggerKeywords: ['enterprise', 'sso'],
      keywordMatchMode: 'any',
      priority: 100,
    },
  });

  const keywordAllAgent = makeAgent({
    id: 'agent-kw-all',
    name: 'Strict Pricing + Security Agent',
    configuration: {
      connectedChannels: ['email'],
      scopeType: 'TRIGGER_KEYWORDS',
      triggerKeywords: ['pricing', 'soc2'],
      keywordMatchMode: 'all',
      priority: 50,
    },
  });

  const senderAgent = makeAgent({
    id: 'agent-sender',
    name: 'VIP Senders Agent',
    configuration: {
      connectedChannels: ['email'],
      scopeType: 'SENDERS',
      senderEmails: ['ceo@vipclient.com', '@bigbank.io'],
      priority: 100,
    },
  });

  const allAgents = [workspaceAgent, keywordAnyAgent, keywordAllAgent, senderAgent];

  it('routes to SENDERS agent with highest priority even when keywords also match', () => {
    const res = resolveAgentForMessage(allAgents, {
      channel: 'email',
      subject: 'Enterprise pricing and SOC2 question',
      bodyText: 'Can we book a call?',
      fromEmail: 'CEO@vipclient.com',
    });

    expect(res.agent?.id).toBe('agent-sender');
    expect(res.matchedScope).toBe('SENDERS');
    expect(res.matchedRule).toBe('sender:ceo@vipclient.com');
  });

  it('matches SENDERS by @domain rule on mailboxEmail or fromEmail', () => {
    const res = resolveAgentForMessage(allAgents, {
      channel: 'email',
      subject: 'Hello',
      bodyText: 'Interested in a demo',
      fromEmail: 'vp.sales@bigbank.io',
    });

    expect(res.agent?.id).toBe('agent-sender');
    expect(res.matchedScope).toBe('SENDERS');
    expect(res.matchedRule).toBe('sender:@bigbank.io');
  });

  it('routes to TRIGGER_KEYWORDS (all mode) when every keyword is present', () => {
    const res = resolveAgentForMessage(allAgents, {
      channel: 'email',
      subject: 'Enterprise Pricing Inquiry',
      bodyText: 'Do you have a SOC2 Type II report?',
      fromEmail: 'lead@startup.io',
    });

    // Both keywordAllAgent (priority 50) and keywordAnyAgent (priority 100) match; lower priority wins
    expect(res.agent?.id).toBe('agent-kw-all');
    expect(res.matchedScope).toBe('TRIGGER_KEYWORDS');
    expect(res.matchedRule).toBe('keywords(all):pricing,soc2');
  });

  it('skips TRIGGER_KEYWORDS (all mode) if only one keyword matches and falls through to (any mode)', () => {
    const res = resolveAgentForMessage(allAgents, {
      channel: 'email',
      subject: 'Enterprise Pricing Inquiry',
      bodyText: 'Tell me about your seats.',
      fromEmail: 'lead@startup.io',
    });

    expect(res.agent?.id).toBe('agent-kw-any');
    expect(res.matchedScope).toBe('TRIGGER_KEYWORDS');
    expect(res.matchedRule).toBe('keyword:enterprise');
  });

  it('falls back to WORKSPACE agent when no sender or keyword rules match', () => {
    const res = resolveAgentForMessage(allAgents, {
      channel: 'email',
      subject: 'Quick question',
      bodyText: 'Can you share more details about your product?',
      fromEmail: 'founder@smb.co',
    });

    expect(res.agent?.id).toBe('agent-ws');
    expect(res.matchedScope).toBe('WORKSPACE');
    expect(res.matchedRule).toBe('workspace-default');
  });

  it('breaks ties within the same scope tier by priority ASC, then ACTIVE over TESTING, then updatedAt DESC', () => {
    const olderHighPrio = makeAgent({
      id: 'ws-p10',
      name: 'High Prio WS',
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      configuration: { scopeType: 'WORKSPACE', priority: 10, connectedChannels: ['email'] },
    });
    const newerLowPrio = makeAgent({
      id: 'ws-p200',
      name: 'Low Prio WS',
      updatedAt: new Date('2026-12-22T00:00:00.000Z'),
      configuration: { scopeType: 'WORKSPACE', priority: 200, connectedChannels: ['email'] },
    });
    const res = resolveAgentForMessage([newerLowPrio, olderHighPrio], { channel: 'email' });
    expect(res.agent?.id).toBe('ws-p10');

    const testingAgent = makeAgent({
      id: 'ws-testing',
      name: 'Testing WS',
      status: 'TESTING',
      updatedAt: new Date('2026-12-22T12:00:00.000Z'),
      configuration: { scopeType: 'WORKSPACE', priority: 50, connectedChannels: ['email'] },
    });
    const activeAgent = makeAgent({
      id: 'ws-active',
      name: 'Active WS',
      status: 'ACTIVE',
      updatedAt: new Date('2026-12-20T12:00:00.000Z'),
      configuration: { scopeType: 'WORKSPACE', priority: 50, connectedChannels: ['email'] },
    });
    const res2 = resolveAgentForMessage([testingAgent, activeAgent], { channel: 'email' });
    expect(res2.agent?.id).toBe('ws-active');
  });

  it('respects connectedChannels isolation', () => {
    const linkedinOnly = makeAgent({
      id: 'li-only',
      name: 'LinkedIn Specialist',
      configuration: {
        connectedChannels: ['linkedin'],
        scopeType: 'WORKSPACE',
        priority: 1,
      },
    });
    const resEmail = resolveAgentForMessage([linkedinOnly, workspaceAgent], { channel: 'email' });
    expect(resEmail.agent?.id).toBe('agent-ws');

    const resLinkedin = resolveAgentForMessage([linkedinOnly, workspaceAgent], { channel: 'linkedin' });
    expect(resLinkedin.agent?.id).toBe('li-only');
  });

  it('returns NONE when only scoped agents exist and none match', () => {
    const res = resolveAgentForMessage([senderAgent, keywordAnyAgent], {
      channel: 'email',
      subject: 'General hello',
      bodyText: 'Nothing special here',
      fromEmail: 'someone@random.org',
    });
    expect(res.agent).toBeNull();
    expect(res.matchedScope).toBe('NONE');
    expect(res.matchedRule).toBeNull();
  });

  it('supports legacy automationRules fallback for keywords and mailboxIds', () => {
    const legacyMailboxAgent = makeAgent({
      id: 'legacy-mb',
      name: 'Legacy Mailbox Agent',
      configuration: {
        connectedChannels: ['email'],
        scopeType: 'SENDERS',
        senderEmails: [],
        automationRules: { inbound: { mailboxIds: ['mb-123'] } },
      },
    });
    const res = resolveAgentForMessage([legacyMailboxAgent, workspaceAgent], {
      channel: 'email',
      mailboxId: 'mb-123',
    });
    expect(res.agent?.id).toBe('legacy-mb');
    expect(res.matchedScope).toBe('SENDERS');
    expect(res.matchedRule).toBe('mailbox:mb-123');
  });
});
