import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

describe('All-Workspaces Agency Inbox (Item 7)', () => {
  let tokenA = '';
  let orgA = '';
  let wsA1 = '';
  let wsA2 = '';
  let convA1Id = '';
  let convA2Id = '';

  let orgB = '';
  let convBId = '';

  const asA = (req: request.Test, wsId = wsA1) =>
    req
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgA)
      .set('X-Workspace-Id', wsId);

  beforeAll(async () => {
    // Organization A (Agency with 2 client workspaces)
    const regA = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `agency-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'Agency Owner',
        organizationName: `Agency Org ${runId}`,
      })
      .expect(201);

    tokenA = regA.body.data.accessToken;
    orgA = regA.body.data.user.organizations[0].id;
    wsA1 = regA.body.data.user.organizations[0].workspaces[0].id;

    const ws2 = await prisma.workspace.create({
      data: {
        organizationId: orgA,
        name: 'Client Beta Workspace',
        slug: `client-beta-${runId}`,
      },
    });
    wsA2 = ws2.id;

    // Seed 1 unread conversation in WS A1 and 1 unread conversation in WS A2
    const c1 = await prisma.contact.create({
      data: { organizationId: orgA, workspaceId: wsA1, email: `lead1-${runId}@alpha.io`, firstName: 'Alpha' },
    });
    const conv1 = await prisma.conversation.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA1,
        contactId: c1.id,
        channel: 'email',
        subject: 'Alpha Deal',
        status: 'OPEN',
        folder: 'INBOX',
        unreadCount: 1,
        lastMessageAt: new Date(),
      },
    });
    convA1Id = conv1.id;

    const c2 = await prisma.contact.create({
      data: { organizationId: orgA, workspaceId: wsA2, email: `lead2-${runId}@beta.io`, firstName: 'Beta' },
    });
    const conv2 = await prisma.conversation.create({
      data: {
        organizationId: orgA,
        workspaceId: wsA2,
        contactId: c2.id,
        channel: 'email',
        subject: 'Beta Deal',
        status: 'OPEN',
        folder: 'INBOX',
        unreadCount: 1,
        lastMessageAt: new Date(),
      },
    });
    convA2Id = conv2.id;

    // Organization B (Separate tenant — MUST NEVER leak into Org A's allWorkspaces=true view!)
    const regB = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `other-org-${runId}@neqtra-test.com`,
        password: 'Password123!',
        fullName: 'Other Tenant',
        organizationName: `Other Org ${runId}`,
      })
      .expect(201);

    orgB = regB.body.data.user.organizations[0].id;
    const wsB = regB.body.data.user.organizations[0].workspaces[0].id;
    const cB = await prisma.contact.create({
      data: { organizationId: orgB, workspaceId: wsB, email: `secret-${runId}@other.io`, firstName: 'Secret' },
    });
    const convB = await prisma.conversation.create({
      data: {
        organizationId: orgB,
        workspaceId: wsB,
        contactId: cB.id,
        channel: 'email',
        subject: 'Confidential Other Org',
        status: 'OPEN',
        folder: 'INBOX',
        unreadCount: 1,
        lastMessageAt: new Date(),
      },
    });
    convBId = convB.id;
  });

  afterAll(async () => {
    if (orgA) await prisma.organization.delete({ where: { id: orgA } }).catch(() => {});
    if (orgB) await prisma.organization.delete({ where: { id: orgB } }).catch(() => {});
  });

  it('returns only active workspace threads by default, and all org workspaces when allWorkspaces=true (strictly isolated from other orgs)', async () => {
    const single = await asA(request(app).get('/api/v1/conversations?folder=inbox')).expect(200);
    const singleIds = (single.body.data as Array<{ id: string }>).map((c) => c.id);
    expect(singleIds).toContain(convA1Id);
    expect(singleIds).not.toContain(convA2Id);
    expect(singleIds).not.toContain(convBId);

    const all = await asA(
      request(app).get('/api/v1/conversations?folder=inbox&allWorkspaces=true')
    ).expect(200);
    const allRows = all.body.data as Array<{ id: string; workspace?: { id: string; name: string } }>;
    const allIds = allRows.map((c) => c.id);

    expect(allIds).toContain(convA1Id);
    expect(allIds).toContain(convA2Id);
    expect(allIds).not.toContain(convBId);

    const betaRow = allRows.find((r) => r.id === convA2Id);
    expect(betaRow?.workspace?.name).toBe('Client Beta Workspace');
  });

  it('aggregates folder unread counts across all workspaces when allWorkspaces=true', async () => {
    const singleFolders = await asA(request(app).get('/api/v1/conversations/folders')).expect(200);
    expect(singleFolders.body.data.counts.inbox).toBe(1);

    const allFolders = await asA(
      request(app).get('/api/v1/conversations/folders?allWorkspaces=true')
    ).expect(200);
    expect(allFolders.body.data.counts.inbox).toBe(2);
  });

  it('allows opening a sibling workspace thread with allWorkspaces=true while blocking cross-org access', async () => {
    const detail = await asA(
      request(app).get(`/api/v1/conversations/${convA2Id}?allWorkspaces=true`)
    ).expect(200);
    expect(detail.body.data.id).toBe(convA2Id);
    expect(detail.body.data.workspace?.name).toBe('Client Beta Workspace');

    // Cross-org thread must return 404 even with allWorkspaces=true
    await asA(request(app).get(`/api/v1/conversations/${convBId}?allWorkspaces=true`)).expect(404);
  });
});
