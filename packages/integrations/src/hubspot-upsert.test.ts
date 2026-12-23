import { afterEach, describe, expect, it } from 'vitest';
import { setOutboundTransportForTests, type OutboundTransport } from './core/secure-fetch.js';
import { getProviderAdapter } from './providers/tier-adapters.js';

type Call = { method: string; path: string; body: unknown };
function recorder(routes: Record<string, { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const t: OutboundTransport = async (url, method, _headers, raw) => {
    const text = raw == null ? '' : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
    calls.push({ method, path: url.pathname, body: text ? JSON.parse(text) : null });
    const r = routes[`${method} ${url.pathname}`] ?? { status: 404, body: { message: 'not found' } };
    return { status: r.status, statusText: '', headers: new Headers(), body: Buffer.from(JSON.stringify(r.body)) };
  };
  setOutboundTransportForTests(t);
  return calls;
}
afterEach(() => setOutboundTransportForTests(null));

const upsert = (contact: Record<string, string>) =>
  getProviderAdapter('HUBSPOT')!.upsertContact!({ apiKey: 'pat-test' } as never, contact as never);

describe('HubSpot upsertContact', () => {
  it('updates the existing contact found by email instead of creating a duplicate', async () => {
    const calls = recorder({
      'POST /crm/v3/objects/contacts/search': { status: 200, body: { results: [{ id: '501' }] } },
      'PATCH /crm/v3/objects/contacts/501': { status: 200, body: { id: '501' } },
    });
    const r = await upsert({ email: 'Lead@Example.test', firstName: 'Ada' });
    expect(r).toEqual({ ok: true, externalId: '501' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /crm/v3/objects/contacts/search',
      'PATCH /crm/v3/objects/contacts/501',
    ]);
    expect(JSON.stringify(calls[0].body)).toContain('lead@example.test');
    // Empty fields are not sent, so they never blank out values already in HubSpot
    expect(calls[1].body).toEqual({ properties: { email: 'Lead@Example.test', firstname: 'Ada' } });
  });

  it('creates the contact when the search finds nothing', async () => {
    const calls = recorder({
      'POST /crm/v3/objects/contacts/search': { status: 200, body: { results: [] } },
      'POST /crm/v3/objects/contacts': { status: 201, body: { id: '777' } },
    });
    expect(await upsert({ email: 'new@example.test' })).toEqual({ ok: true, externalId: '777' });
    expect(calls).toHaveLength(2);
  });

  it('updates the existing id when a concurrent create answers 409', async () => {
    recorder({
      'POST /crm/v3/objects/contacts/search': { status: 200, body: { results: [] } },
      'POST /crm/v3/objects/contacts': { status: 409, body: { message: 'Contact already exists. Existing ID: 888' } },
      'PATCH /crm/v3/objects/contacts/888': { status: 200, body: { id: '888' } },
    });
    expect(await upsert({ email: 'race@example.test' })).toEqual({ ok: true, externalId: '888' });
  });
});
