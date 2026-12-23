import { describe, expect, it } from 'vitest';
import { buildTwoAgentTrace, normalizeCitations } from './modules/ai/trace.service.js';

describe('2-Agent Transparency Trace Builder (Item 2)', () => {
  it('builds a complete 2-stage trace with classifier, routing scope, composer metadata, and citations', () => {
    const createdAt = new Date('2026-12-22T13:00:00.000Z');
    const trace = buildTwoAgentTrace({
      execution: {
        agentId: 'agent-1',
        agent: { id: 'agent-1', name: 'Enterprise Sales Agent' },
        modelKey: 'gpt-4o-mini',
        providerType: 'OPENAI',
        latencyMs: 842,
        createdAt,
        structuredOutput: {
          classification: {
            intent: 'MEETING_REQUEST',
            sentiment: 'POSITIVE',
            priority: 'HIGH',
            confidence: 0.94,
            summary: 'Prospect asked for a 30-minute enterprise demo next Tuesday.',
          },
          safety: {
            safeToAutoSend: true,
            flags: [],
          },
          routing: {
            matchedScope: 'TRIGGER_KEYWORDS',
            matchedRule: 'keyword:enterprise',
          },
          autonomousOutcome: 'SENT_AUTONOMOUSLY',
        },
      },
      draft: {
        agentId: 'agent-1',
        tone: 'professional',
        citations: [
          {
            documentId: 'doc-1',
            documentTitle: 'Enterprise Security & SOC2 FAQ',
            content: 'NEQTRA AI supports SAML SSO, dedicated VPC deployments, and custom SLAs.',
            score: 0.9142,
          },
          {
            documentId: 'doc-2',
            title: 'Pricing Guide 2026',
            snippet: 'Scale tier includes 10 workspaces and 25,000 AI replies.',
            score: 0.821,
          },
        ],
      },
    });

    expect(trace).not.toBeNull();
    expect(trace!.agentId).toBe('agent-1');
    expect(trace!.agentName).toBe('Enterprise Sales Agent');
    expect(trace!.classifier).toEqual({
      intent: 'MEETING_REQUEST',
      sentiment: 'POSITIVE',
      priority: 'HIGH',
      confidence: 0.94,
      summary: 'Prospect asked for a 30-minute enterprise demo next Tuesday.',
      safeToAutoSend: true,
      safetyFlags: [],
      matchedScope: 'TRIGGER_KEYWORDS',
      matchedRule: 'keyword:enterprise',
    });
    expect(trace!.composer.modelKey).toBe('gpt-4o-mini');
    expect(trace!.composer.latencyMs).toBe(842);
    expect(trace!.composer.autonomousOutcome).toBe('SENT_AUTONOMOUSLY');
    expect(trace!.composer.citations).toHaveLength(2);
    expect(trace!.composer.citations[0]).toEqual({
      documentId: 'doc-1',
      documentTitle: 'Enterprise Security & SOC2 FAQ',
      excerpt: 'NEQTRA AI supports SAML SSO, dedicated VPC deployments, and custom SLAs.',
      score: 0.914,
    });
    expect(trace!.composer.citations[1].documentTitle).toBe('Pricing Guide 2026');
    expect(trace!.createdAt).toBe(createdAt.toISOString());
  });

  it('returns null when neither execution nor draft contains any AI signal', () => {
    expect(buildTwoAgentTrace({ execution: null, draft: null })).toBeNull();
    expect(
      buildTwoAgentTrace({
        execution: { structuredOutput: {} },
        draft: { citations: [] },
      })
    ).toBeNull();
  });

  it('captures safety flags and fallback agent when held for approval', () => {
    const trace = buildTwoAgentTrace({
      execution: {
        modelKey: 'gemini-2.0-flash',
        structuredOutput: {
          classification: { intent: 'COMPLAINT', confidence: 0.88 },
          safety: { safeToAutoSend: false, flags: ['COMPLAINT_DETECTED', 'ESCALATION_KEYWORD'] },
          routing: { matchedScope: 'SENDERS', matchedRule: 'sender:@vip.com' },
          autonomousOutcome: 'BLOCKED_SAFETY',
        },
      },
      fallbackAgent: { id: 'agent-vip', name: 'VIP Account Agent' },
    });

    expect(trace!.agentName).toBe('VIP Account Agent');
    expect(trace!.classifier.safeToAutoSend).toBe(false);
    expect(trace!.classifier.safetyFlags).toEqual(['COMPLAINT_DETECTED', 'ESCALATION_KEYWORD']);
    expect(trace!.classifier.matchedScope).toBe('SENDERS');
    expect(trace!.classifier.matchedRule).toBe('sender:@vip.com');
  });

  it('truncates long citation excerpts to 220 chars and caps at 6 citations', () => {
    const longContent = 'A'.repeat(400);
    const items = Array.from({ length: 10 }, (_, i) => ({
      documentTitle: `Doc ${i + 1}`,
      content: longContent,
      score: 0.5,
    }));
    const normalized = normalizeCitations(items);
    expect(normalized).toHaveLength(6);
    expect(normalized[0].excerpt).toHaveLength(220);
  });
});
