import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Bot,
  Building2,
  Cpu,
  DollarSign,
  Flag,
  Layers,
  MailWarning,
  Receipt,
  Users,
  Workflow,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, ApiClientError } from '../../lib/api';
import { Badge, Card, EmptyState } from '../../components/ui/Primitives';
import {
  ChartPanel,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';

interface OverviewDTO {
  days: number;
  totalTenants: number;
  activeTenants: number;
  payingTenants: number;
  trialTenants: number;
  suspendedTenants: number;
  totalUsers: number;
  activeUsersWindow: number;
  newRegistrations: number;
  totalWorkspaces: number;
  totalLeads: number;
  totalConversations: number;
  totalMeetings: number;
  mrrCents: number;
  arrCents: number;
  subscriptionsBreakdown?: {
    active: number;
    trial: number;
    cancelled: number;
    pastDue: number;
  };
  revenueActual?: {
    collectedCents: number;
    collectedCount: number;
    failedPaymentsCount: number;
    refundedCents: number;
    refundedCount: number;
  };
  aiRequests: number;
  totalTokens: number;
  estimatedAiCostUsd: number;
  aiWindow?: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  usageByModel?: Array<{
    providerType: string;
    modelKey: string;
    requests: number;
    tokens: number;
    estimatedCostUsd: number;
  }>;
  agentsHealth?: {
    executionsWindow: number;
    failedWindow: number;
    successRate: number | null;
  };
  workflowExecutions: number;
  platformOps?: {
    redisConnected: boolean;
    bullmqAvailable: boolean;
    queues: Record<string, { waiting: number; active: number; delayed: number; failed: number }>;
    emailFailuresCount: number;
    integrationErrorsCount: number;
  };
  recentTenants: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    createdAt: string;
    subscription?: { plan?: { name: string } | null } | null;
    _count: { members: number; workspaces: number };
  }>;
  recentUsers: Array<{
    id: string;
    email: string;
    fullName: string;
    isPlatformAdmin: boolean;
    createdAt: string;
  }>;
}

export function AdminOverviewPage() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30');

  const overviewQuery = useQuery({
    queryKey: ['admin-overview', days],
    queryFn: () => api.get<OverviewDTO>(`/admin/overview?days=${days}`),
  });

  const healthQuery = useQuery({
    queryKey: ['admin-health'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        redis?: { connected: boolean; latencyMs?: number };
        process: { uptimeSec: number; rssMb: number; heapUsedMb: number; nodeVersion: string };
      }>('/admin/system-health'),
  });

  const o = overviewQuery.data;
  const h = healthQuery.data;
  const totalFailedQueue = Object.values(o?.platformOps?.queues ?? {}).reduce(
    (s, q) => s + q.failed,
    0
  );
  const totalWaitingQueue = Object.values(o?.platformOps?.queues ?? {}).reduce(
    (s, q) => s + q.waiting + q.active + q.delayed,
    0
  );

  return (
    <div className="space-y-6">
      {/* Executive Command Hero Banner */}
      <div
        className="relative overflow-hidden rounded-2xl bg-[#0A0F14] text-white p-5 sm:p-6 border border-slate-800 shadow-[0_12px_32px_-16px_rgba(10,15,20,0.45)]"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 65% 110% at 100% 0%, rgba(16, 185, 129, 0.22), transparent 65%), radial-gradient(ellipse 40% 80% at 0% 100%, rgba(16, 185, 129, 0.08), transparent 60%)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 mb-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Control Plane Telemetry
            </div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-tight">
              Executive Platform Overview
            </h1>
            <p className="text-xs sm:text-[13px] text-slate-400 mt-1 max-w-2xl">
              Real-time business metrics, AI runtime consumption, and infrastructure health across Neqtra AI.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-white/[0.06] border border-white/10">
              {(['7', '30', '90'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                    days === d
                      ? 'bg-emerald-500 text-slate-950 shadow-xs'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
            <Link
              to="/admin/tenant"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors shadow-xs"
            >
              Tenant Control <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/admin/studio/website"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 bg-white/[0.06] text-xs font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white transition-colors"
            >
              Experience Studio
            </Link>
            <Link
              to="/admin/feature-flags"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 bg-white/[0.06] text-xs font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white transition-colors"
            >
              <Flag className="h-3.5 w-3.5 text-emerald-400" /> Feature Flags
            </Link>
          </div>
        </div>
      </div>

      {overviewQuery.isError ? (
        <ErrorState
          message={
            overviewQuery.error instanceof ApiClientError
              ? overviewQuery.error.message
              : 'Unable to fetch executive overview'
          }
          onRetry={() => overviewQuery.refetch()}
        />
      ) : overviewQuery.isLoading || !o ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* Business Metrics */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Business &amp; Subscription Telemetry ({o.days}d window)
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <MetricCard
                label="Estimated MRR / ARR"
                value={`$${(o.mrrCents / 100).toLocaleString()}`}
                subtext={`Est. ARR $${(o.arrCents / 100).toLocaleString()} · ${o.payingTenants} active paid`}
                icon={<DollarSign className="h-4 w-4" />}
              />
              <MetricCard
                label={`Collected Revenue (${o.days}d)`}
                value={`$${((o.revenueActual?.collectedCents ?? 0) / 100).toLocaleString()}`}
                subtext={`${o.revenueActual?.failedPaymentsCount ?? 0} failed · $${((o.revenueActual?.refundedCents ?? 0) / 100).toFixed(2)} refunded`}
                icon={<Receipt className="h-4 w-4" />}
                tone={(o.revenueActual?.failedPaymentsCount ?? 0) > 0 ? 'warning' : 'success'}
              />
              <MetricCard
                label="Organizations & Workspaces"
                value={`${o.totalTenants} / ${o.totalWorkspaces}`}
                subtext={`${o.activeTenants} active · ${o.trialTenants} trial · ${o.suspendedTenants} suspended`}
                icon={<Building2 className="h-4 w-4" />}
              />
              <MetricCard
                label="Users & Signups"
                value={o.totalUsers}
                subtext={`+${o.newRegistrations} registered · ${o.activeUsersWindow} logged in`}
                icon={<Users className="h-4 w-4" />}
              />
            </div>
          </section>

          {/* AI & Operations Metrics */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              AI Runtime &amp; Platform Infrastructure
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <MetricCard
                label={`AI Requests (${o.days}d)`}
                value={(o.aiWindow?.requests ?? o.aiRequests).toLocaleString()}
                subtext={`${((o.aiWindow?.inputTokens ?? 0) + (o.aiWindow?.outputTokens ?? 0)).toLocaleString()} tokens · est. $${(o.aiWindow?.estimatedCostUsd ?? o.estimatedAiCostUsd).toFixed(4)}`}
                icon={<Cpu className="h-4 w-4" />}
              />
              <MetricCard
                label={`Agent Executions (${o.days}d)`}
                value={o.agentsHealth?.executionsWindow ?? 0}
                subtext={
                  o.agentsHealth?.successRate !== null && o.agentsHealth?.successRate !== undefined
                    ? `${o.agentsHealth.successRate}% success · ${o.agentsHealth.failedWindow} failed`
                    : `${o.workflowExecutions} workflow runs total`
                }
                icon={<Bot className="h-4 w-4" />}
              />
              <MetricCard
                label="BullMQ Queues & Jobs"
                value={totalWaitingQueue}
                subtext={`active/queued · ${totalFailedQueue} failed · Redis ${o.platformOps?.redisConnected ? 'OK' : 'offline'}`}
                icon={<Workflow className="h-4 w-4" />}
                tone={totalFailedQueue > 0 || !o.platformOps?.redisConnected ? 'warning' : 'success'}
              />
              <MetricCard
                label="Integration & Mail Failures"
                value={`${o.platformOps?.integrationErrorsCount ?? 0} / ${o.platformOps?.emailFailuresCount ?? 0}`}
                subtext="Error integrations / Failed outbound messages"
                icon={<MailWarning className="h-4 w-4" />}
                tone={(o.platformOps?.emailFailuresCount ?? 0) > 0 ? 'warning' : 'default'}
              />
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <ChartPanel
              title="AI Usage by Model & Provider"
              subtitle={`Actual recorded requests in the last ${o.days} days`}
              className="lg:col-span-2"
              action={
                <Link to="/admin/ai-usage" className="text-xs font-medium text-[#059669] hover:underline">
                  Full AI ledger
                </Link>
              }
            >
              {o.usageByModel && o.usageByModel.length > 0 ? (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={o.usageByModel} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEF" />
                      <XAxis dataKey="modelKey" tick={{ fontSize: 11, fill: '#6B7280' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E5E5E5' }}
                      />
                      <Bar
                        dataKey="requests"
                        name="Requests"
                        fill="#059669"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  icon={<Cpu className="h-4 w-4" />}
                  title="No AI model telemetry in selected period"
                  description="AI request metrics appear once workspaces execute classifications or draft replies."
                />
              )}
            </ChartPanel>

            <Card className="p-5 rounded-2xl border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h3 className="text-[14px] font-display font-bold text-slate-900">Live Infrastructure</h3>
                  <Badge variant={h?.redis?.connected ? 'success' : 'warning'}>
                    <Activity className="h-3 w-3" /> {h?.status ?? 'checking'}
                  </Badge>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">PostgreSQL Latency</span>
                    <span className="font-mono font-semibold text-slate-900">{h?.database.latencyMs ?? 0} ms</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Redis Status</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {h?.redis?.connected ? `OK (${h.redis.latencyMs ?? 0}ms)` : 'Disconnected'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Subscription Split</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {o.subscriptionsBreakdown?.active ?? 0}A / {o.subscriptionsBreakdown?.trial ?? 0}T /{' '}
                      {o.subscriptionsBreakdown?.cancelled ?? 0}C
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">CRM Entities</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {o.totalLeads} leads · {o.totalConversations} threads
                    </span>
                  </div>
                </div>
              </div>
              <Link
                to="/admin/system-health"
                className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 rounded-xl bg-[#0A0F14] text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
              >
                <Layers className="h-3.5 w-3.5 text-emerald-400" /> Inspect System Health
              </Link>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 rounded-2xl border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100">
                <h3 className="text-[14px] font-display font-bold text-slate-900">Recent Organizations</h3>
                <Link to="/admin/organizations" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700">
                  View all →
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {o.recentTenants.map((t) => (
                  <Link
                    key={t.id}
                    to={`/admin/tenant/${t.id}/overview`}
                    className="py-3 flex items-center justify-between gap-3 text-xs hover:bg-emerald-50/40 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-8 w-8 rounded-xl bg-slate-100 text-slate-700 font-bold text-[11px] flex items-center justify-center shrink-0 ring-1 ring-slate-200/80">
                        {t.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{t.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {t._count.members} members · {t._count.workspaces} workspaces ·{' '}
                          {t.subscription?.plan?.name ?? 'No plan'}
                        </p>
                      </div>
                    </div>
                    <StatusIndicator status={t.status} />
                  </Link>
                ))}
              </div>
            </Card>

            <Card className="p-5 rounded-2xl border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100">
                <h3 className="text-[14px] font-display font-bold text-slate-900">Recent Users</h3>
                <Link to="/admin/users" className="text-xs font-semibold text-emerald-600 hover:text-emerald-700">
                  Manage users →
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {o.recentUsers.map((u) => (
                  <div key={u.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`h-8 w-8 rounded-xl font-bold text-[11px] flex items-center justify-center shrink-0 ${
                          u.isPlatformAdmin
                            ? 'bg-[#0A0F14] text-emerald-400 ring-1 ring-emerald-500/30'
                            : 'bg-slate-100 text-slate-700 ring-1 ring-slate-200/80'
                        }`}
                      >
                        {(u.fullName || u.email).slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{u.fullName}</p>
                        <p className="text-[11px] text-slate-500 truncate">{u.email}</p>
                      </div>
                    </div>
                    {u.isPlatformAdmin ? <Badge variant="brand">Platform Admin</Badge> : <Badge variant="neutral">User</Badge>}
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
