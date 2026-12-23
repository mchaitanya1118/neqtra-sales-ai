import { describe, expect, it } from 'vitest';
import {
  evaluateQuietThreadEligibility,
  extractFollowUpPolicy,
  type QuietFollowUpPolicy,
  type QuietThreadEligibilityInput,
} from './modules/inbox/quiet-followup.service.js';

function makeBaseInput(overrides: Partial<QuietThreadEligibilityInput> = {}): QuietThreadEligibilityInput {
  const now = new Date('2026-12-22T15:00:00.000Z'); // Tuesday 15:00 UTC
  const fourDaysAgo = new Date(now.getTime() - 4 * 86_400_000);
  const policy: QuietFollowUpPolicy = {
    enabled: true,
    followUpDays: 3,
    followUpCount: 2,
    workingHours: null,
  };
  return {
    policy,
    now,
    workspaceTimezone: 'UTC',
    folder: 'INBOX',
    status: 'WAITING_FOR_CUSTOMER',
    intent: 'INTERESTED',
    contactOptedOut: false,
    contactDeleted: false,
    hasPendingApproval: false,
    latestMessageDirection: 'OUTBOUND',
    latestMessageSentAt: fourDaysAgo,
    priorFollowUpCount: 0,
    ...overrides,
  };
}

describe('Automated Quiet-Thread Follow-Up Scheduler (Item 4)', () => {
  it('extracts and clamps follow-up policy from agent configuration', () => {
    const disabled = extractFollowUpPolicy(null);
    expect(disabled).toEqual({
      enabled: false,
      followUpDays: 3,
      followUpCount: 2,
      workingHours: null,
    });

    const clamped = extractFollowUpPolicy({
      automationRules: {
        behaviour: { smartFollowUp: true, followUpCount: 99, followUpDays: 0 },
      },
      workingHours: { enabled: true, timezone: 'America/New_York', startHour: 9, endHour: 17 },
    });
    expect(clamped.enabled).toBe(true);
    expect(clamped.followUpCount).toBe(5);
    expect(clamped.followUpDays).toBe(1);
    expect(clamped.workingHours?.timezone).toBe('America/New_York');
  });

  it('marks a quiet outbound thread as eligible and increments attemptNumber', () => {
    const res = evaluateQuietThreadEligibility(makeBaseInput({ priorFollowUpCount: 1 }));
    expect(res).toEqual({ eligible: true, attemptNumber: 2, daysQuiet: 4 });
  });

  it('skips when smartFollowUp is disabled', () => {
    const base = makeBaseInput();
    const res = evaluateQuietThreadEligibility({
      ...base,
      policy: { ...base.policy, enabled: false },
    });
    expect(res).toEqual({ eligible: false, reason: 'policy_disabled' });
  });

  it('stops immediately when prospect has replied (latest message is INBOUND)', () => {
    const res = evaluateQuietThreadEligibility(
      makeBaseInput({ latestMessageDirection: 'INBOUND' })
    );
    expect(res).toEqual({ eligible: false, reason: 'awaiting_our_reply_not_prospect' });
  });

  it('skips when thread has not been quiet for followUpDays yet', () => {
    const now = new Date('2026-12-22T15:00:00.000Z');
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
    const res = evaluateQuietThreadEligibility(
      makeBaseInput({ now, latestMessageSentAt: twoDaysAgo })
    );
    expect(res).toEqual({ eligible: false, reason: 'not_quiet_long_enough' });
  });

  it('stops once max followUpCount has been reached', () => {
    const res = evaluateQuietThreadEligibility(makeBaseInput({ priorFollowUpCount: 2 }));
    expect(res).toEqual({ eligible: false, reason: 'max_followups_reached' });
  });

  it('blocks opted-out contacts, pending approvals, and negative intents', () => {
    expect(
      evaluateQuietThreadEligibility(makeBaseInput({ contactOptedOut: true }))
    ).toEqual({ eligible: false, reason: 'contact_opted_out' });

    expect(
      evaluateQuietThreadEligibility(makeBaseInput({ hasPendingApproval: true }))
    ).toEqual({ eligible: false, reason: 'pending_approval_exists' });

    expect(
      evaluateQuietThreadEligibility(makeBaseInput({ intent: 'UNSUBSCRIBE' }))
    ).toEqual({ eligible: false, reason: 'blocked_intent_unsubscribe' });

    expect(
      evaluateQuietThreadEligibility(makeBaseInput({ intent: 'NOT_INTERESTED' }))
    ).toEqual({ eligible: false, reason: 'blocked_intent_not_interested' });
  });

  it('enforces workingHours window when enabled on the agent', () => {
    const lateNightUtc = new Date('2026-12-22T23:30:00.000Z');
    const base = makeBaseInput({ now: lateNightUtc });
    const res = evaluateQuietThreadEligibility({
      ...base,
      policy: {
        ...base.policy,
        workingHours: { enabled: true, timezone: 'UTC', startHour: 9, endHour: 18 },
      },
    });
    expect(res).toEqual({ eligible: false, reason: 'outside_working_hours' });
  });
});
