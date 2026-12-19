import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import {
  Users,
  Inbox,
  Bot,
  CalendarCheck,
  Clock,
  TrendingUp,
  AlertCircle,
  RefreshCw,
  ArrowUpRight,
  ArrowRight,
  ArrowDownLeft,
  BarChart2,
  Check,
  X,
  Plus,
  Plug,
  PencilLine,
  Send,
  Mail,
  MessageSquare,
} from 'lucide-react';
import { DEFAULT_DAYS, useDashboardMetrics, useSetupProgress } from '../../hooks/useDashboard';
import type { DashboardMetricsDTO } from '@neqtra/types';
import { useAuthStore } from '../../store/auth';
import { useAppRuntime } from '../../hooks/useAppRuntime';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';

const STEP_ICONS = { agent: MessageSquare, connect: Plug, draft: PencilLine, send: Send };

const readable = (value: string) => {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (24 * 60))}d ago`;
}

const GRID_BG_STYLE = {
  backgroundImage:
    'linear-gradient(to right, rgba(17,24,39,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,24,39,0.035) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

const HATCHED_SQUARE_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, #E5E7EB 0px, #E5E7EB 2px, #F9FAFB 2px, #F9FAFB 5px)',
};

/** What customers' replies were about, and what became of the AI's answers. */
function ReplyBreakdown({ data }: { data: DashboardMetricsDTO }) {
  const { intentBreakdown, receivedBreakdown, sentBreakdown } = data;
  if (!intentBreakdown) return null;
  const { positive, other, negative } = intentBreakdown;
  const cards: Array<{ title: string; note?: string; rows: Array<[string, number]> }> = [
    {
      title: 'Good replies',
      note: `${data.positiveRate ?? 0}% of all`,
      rows: [
        ['Want a meeting', positive.meetingRequest],
        ['Interested', positive.interested],
        ['Asked for information', positive.infoRequest],
        ['Partners and customers', positive.referral],
      ],
    },
    {
      title: 'Other replies',
      rows: [
        ['Later or out of office', other.followUp],
        ['Not sorted yet', other.uncategorized],
        ['Not interested', negative.notInterested],
        ['Unsubscribe or complaint', negative.unsubscribe + negative.doNotContact],
      ],
    },
    {
      title: 'Messages',
      rows: [
        ['Received', receivedBreakdown?.humanReplies ?? 0],
        ['Sent by agents', sentBreakdown?.sent ?? 0],
        ['Waiting for approval', sentBreakdown?.pending ?? 0],
        ['Could not be sent', sentBreakdown?.failed ?? 0],
      ],
    },
  ];
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
      {cards.map((card) => (
        <Card key={card.title} className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#111827]">{card.title}</h2>
            {card.note && <Badge variant="success">{card.note}</Badge>}
          </div>
          <dl className="space-y-2 text-xs">
            {card.rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3">
                <dt className="text-[#4B5563]">{label}</dt>
                <dd className="font-semibold text-[#111827] tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ))}
    </div>
  );
}

export function OverviewPage() {
  const navigate = useNavigate();
  const { activeOrgId, activeWorkspaceId, setActiveWorkspace } = useAuthStore();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [showHowItWorks, setShowHowItWorks] = useState(true);

  // Dismissal is remembered per workspace, so it is looked up again when the workspace changes
  const dismissKey = `neqtra_dashboard_setup_dismissed_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  let setupDismissed = dismissedKey === dismissKey;
  try {
    setupDismissed ||= localStorage.getItem(dismissKey) === '1';
  } catch {
    // ignore storage errors
  }

  const { data, isLoading, isError, error, refetch, isFetching } = useDashboardMetrics(days);
  const setup = useSetupProgress();
  // Which parts are shown, and the welcome text, can be changed in the admin area's App Studio
  const { data: runtime } = useAppRuntime();
  const dashboard = runtime?.effectiveExperience?.appExperience.dashboard;
  const shows = (key: string) => dashboard?.widgets.find((w) => w.key === key)?.visible !== false;
  const agentsQuery = setup.agents;
  const hasAgent = Boolean(agentsQuery.data?.length);

  const setupSteps = setup.steps.map((step, i) => ({
    ...step,
    num: `0${i + 1}`,
    icon: STEP_ICONS[step.id as keyof typeof STEP_ICONS],
  }));
  const completedSteps = setup.completed;
  const nextStep = setupSteps.find((s) => !s.done);
  const showSetupHero =
    shows('setup_hero') && setup.ready && !setupDismissed && completedSteps < setupSteps.length;

  const refreshAll = () => {
    void refetch();
    void agentsQuery.refetch();
  };

  const openConversation = (c: { id: string; workspaceId: string }) => {
    // From the all-workspaces view, switch to the one this conversation belongs to
    if (activeWorkspaceId !== c.workspaceId) setActiveWorkspace(c.workspaceId);
    navigate(`/app/inbox?conversation=${c.id}`);
  };

  const isEmptyWorkspace =
    !isLoading &&
    !isError &&
    data !== undefined &&
    data.totalLeads === 0 &&
    data.totalConversations === 0;

  const handleDismissSetup = () => {
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // ignore storage errors
    }
    setDismissedKey(dismissKey);
  };

  const kpis = data
    ? [
        { label: 'Total Leads', value: data.totalLeads, sub: `+${data.newLeadsToday} today`, icon: Users, to: '/app/leads' },
        { label: 'Conversations', value: data.totalConversations, sub: `${data.unreadConversations} unread in inbox`, icon: Inbox, to: '/app/inbox?folder=all' },
        { label: 'AI Replies Sent', value: data.aiRepliesSent, sub: `${data.activeAgents} active ${data.activeAgents === 1 ? 'agent' : 'agents'}`, icon: Bot, to: '/app/inbox?folder=sent' },
        { label: 'Awaiting Approval', value: data.repliesAwaitingApproval, sub: 'Replies to review', icon: Clock, to: '/app/agents?tab=approvals' },
        { label: 'Qualified Leads', value: data.qualifiedLeads, sub: `${data.meetingsBooked} ${data.meetingsBooked === 1 ? 'meeting' : 'meetings'} scheduled`, icon: CalendarCheck, to: '/app/pipeline' },
        { label: 'Conversion Rate', value: `${data.conversionRate}%`, sub: 'Leads that reached a meeting', icon: TrendingUp, to: '/app/analytics' },
      ]
    : [];

  return (
    <div className="space-y-5 sm:space-y-6 pb-4">
      {/* ==================== SETUP HERO BANNER (NEW USERS) ==================== */}
      {showSetupHero && (
        <section
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
          style={GRID_BG_STYLE}
        >
          {/* Top Row */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280]">
                Setup
              </p>
              <h1 className="text-xl sm:text-2xl font-display font-bold text-[#111827] mt-1">
                {dashboard?.setupHeroTitle || 'Get your first agent live'}
              </h1>
              <p className="text-xs text-[#6B7280] mt-1 flex flex-wrap items-center gap-2">
                <span>
                  Next: {nextStep ? nextStep.title.toLowerCase() : 'all steps completed'}
                </span>
                <span className="text-[#D1D5DB]">·</span>
                <button
                  type="button"
                  onClick={() => setShowHowItWorks((v) => !v)}
                  className="font-medium text-[#111827] hover:underline"
                >
                  {showHowItWorks ? 'Hide how it works' : 'Show how it works'}
                </button>
              </p>
            </div>

            <div className="flex items-start gap-3 shrink-0">
              <div className="text-right">
                <p className="text-2xl sm:text-3xl font-display font-bold text-[#111827] leading-none tabular-nums">
                  {completedSteps}
                  <span className="text-[#9CA3AF] font-normal">/{setupSteps.length}</span>
                </p>
                <div className="flex items-center justify-end gap-1.5 mt-2">
                  {setupSteps.map((s) => {
                    const isCurrent = nextStep?.num === s.num;
                    return (
                      <span
                        key={s.num}
                        className={`h-2 w-2 rounded-sm transition-colors ${
                          s.done
                            ? 'bg-emerald-500'
                            : isCurrent
                              ? 'border border-[#111827] bg-white'
                              : 'bg-[#E5E7EB]'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissSetup}
                aria-label="Dismiss setup card"
                className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#111827] hover:bg-white/80 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 4-Step Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {setupSteps.map((s) => {
              const Icon = s.icon;
              const isCurrent = nextStep?.num === s.num;
              return (
                <div
                  key={s.num}
                  onClick={() => navigate(s.to)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') navigate(s.to);
                  }}
                  className={`rounded-xl p-4 transition-all cursor-pointer flex flex-col justify-between ${
                    isCurrent
                      ? 'bg-white border border-[#E5E7EB] shadow-[0_4px_16px_rgba(16,24,40,0.06)]'
                      : 'bg-white/60 border border-transparent hover:bg-white hover:border-[#E5E7EB]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div
                        className={`h-9 w-9 rounded-xl flex items-center justify-center ${
                          s.done
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : isCurrent
                              ? 'bg-[#111827] text-white'
                              : 'bg-white text-[#6B7280] border border-[#E5E7EB]'
                        }`}
                      >
                        {s.done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </div>
                    </div>
                    <p className="text-[11px] font-mono text-[#9CA3AF]">{s.num}</p>
                    <h3
                      className={`text-sm font-semibold mt-0.5 ${
                        s.done ? 'text-[#6B7280] line-through' : 'text-[#111827]'
                      }`}
                    >
                      {s.title}
                    </h3>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">{s.description}</p>
                  </div>

                  {isCurrent && (
                    <div className="mt-4">
                      <span className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium">
                        Start <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Collapsible HOW NEQTRA AI WORKS */}
          {showHowItWorks && (
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280] mb-3.5">
                How Neqtra AI works
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <Mail className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">1</span>A lead replies
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      Your sequencer (Smartlead, Instantly, Gmail and others) passes every reply to
                      Neqtra AI.
                    </p>
                    <Link
                      to="/app/integrations"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Connected tools <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <MessageSquare className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">2</span>Your agent drafts an answer
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      It reads the thread, your company context and your calendar, sorts the lead,
                      and writes the reply.
                    </p>
                    <Link
                      to="/app/agents"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Your agents <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center text-[#374151] shrink-0">
                    <Send className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827]">
                      <span className="text-[#9CA3AF] mr-1.5">3</span>You approve, or it sends
                      itself
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                      Manual agents wait for your OK; auto-send agents reply straight away.
                      Anything unusual is escalated to you.
                    </p>
                    <Link
                      to="/app/inbox"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#111827] hover:underline mt-2"
                    >
                      Unified Inbox <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ==================== RESULTS SECTION (EMPTY PREVIEW vs LIVE METRICS) ==================== */}
      {isError && (
        <Card className="p-6 border-[#FECACA] bg-[#FEF2F2]">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-[#DC2626]" />
              <div>
                <p className="text-sm font-semibold text-[#991B1B]">
                  Failed to load dashboard metrics
                </p>
                <p className="text-xs text-[#B91C1C] mt-0.5">
                  {error instanceof Error ? error.message : 'Unable to reach API server'}
                </p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      {isError && !data ? null : isEmptyWorkspace ? (
        <section
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
          style={GRID_BG_STYLE}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Left: Sample Waffle Matrix */}
            <div className="lg:col-span-6 space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-[#6B7280]">
                  Your results
                </p>
                <h2 className="text-lg sm:text-xl font-display font-bold text-[#111827] mt-1">
                  Here&apos;s what you&apos;ll see once leads reply
                </h2>
                <p className="text-xs text-[#6B7280] mt-1">
                  Nothing to count yet. As soon as your first lead replies, this fills in on its
                  own.
                </p>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-20 gap-1 max-w-md" style={{ gridTemplateColumns: 'repeat(20, minmax(0, 1fr))' }}>
                  {Array.from({ length: 80 }).map((_, idx) => {
                    const col = idx % 20;
                    if (col < 8) {
                      return (
                        <div
                          key={idx}
                          className="aspect-square rounded-[3px] bg-emerald-200/80"
                        />
                      );
                    }
                    if (col < 13) {
                      return (
                        <div
                          key={idx}
                          className="aspect-square rounded-[3px] border border-[#E5E7EB]"
                          style={HATCHED_SQUARE_STYLE}
                        />
                      );
                    }
                    return (
                      <div
                        key={idx}
                        className="aspect-square rounded-[3px] bg-rose-200/75"
                      />
                    );
                  })}
                </div>
                <p className="text-[11px] text-[#6B7280]">
                  Sample: each square will be a slice of your leads
                </p>
              </div>
            </div>

            {/* Right: 2x2 Metric Explainer Cards */}
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                  Leads
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  Every person who replies, counted once and sorted into positive, other and
                  negative, with the reason behind each.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <ArrowDownLeft className="h-3.5 w-3.5" />
                  </span>
                  Received from leads
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  All replies that came in, with out-of-office and auto-replies split out so they
                  never count as leads.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </span>
                  Sent by your agents
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  What your agents sent, automatically or after your approval, and what is waiting,
                  failed or was rejected.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                  <span className="h-6 w-6 rounded-md bg-[#F3F4F6] flex items-center justify-center text-[#374151]">
                    <BarChart2 className="h-3.5 w-3.5" />
                  </span>
                  Leads per day
                </div>
                <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">
                  When your leads replied and how each day split, so you can spot good and bad
                  days.
                </p>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-display font-bold text-[#111827]">Overview</h2>
              <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                All-time totals for this workspace. Updates by itself.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button variant="secondary" size="sm" disabled={isFetching} onClick={refreshAll}>
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
                <span className="hidden xs:inline sm:inline">Refresh</span>
              </Button>
            </div>
          </div>

          {/* KPI Cards */}
          <div
            className={`${shows('kpi_strip') ? 'grid' : 'hidden'} grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4`}
          >
            {isLoading
              ? Array.from({ length: 6 }).map((_, idx) => (
                  <Card key={idx} className="p-3.5 sm:p-4 space-y-2.5">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-7 w-14" />
                    <Skeleton className="h-3 w-24" />
                  </Card>
                ))
              : kpis.map((kpi) => {
                  const Icon = kpi.icon;
                  return (
                    <Link key={kpi.label} to={kpi.to} className="block rounded-xl">
                      <Card className="p-3.5 sm:p-4 h-full hover:border-[#10B981]/50 transition-colors">
                        <div className="flex items-center justify-between gap-2 text-[#6B7280]">
                          <span className="text-[11px] sm:text-xs font-medium truncate">
                            {kpi.label}
                          </span>
                          <span className="h-6 w-6 rounded-lg bg-[#ECFDF5] text-[#059669] flex items-center justify-center shrink-0">
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                        </div>
                        <p className="text-xl sm:text-2xl font-display font-bold text-[#111827] mt-2 tabular-nums">
                          {kpi.value}
                        </p>
                        <p className="text-[11px] text-[#6B7280] mt-1 truncate">{kpi.sub}</p>
                      </Card>
                    </Link>
                  );
                })}
          </div>

          {shows('reply_funnel') && data?.intentBreakdown && <ReplyBreakdown data={data} />}

          {/* Charts + Recent Conversations */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
            <Card
              className={`${shows('daily_activity_chart') ? 'flex' : 'hidden'} lg:col-span-2 p-4 sm:p-5 flex-col`}
            >
              <div className="flex items-start sm:items-center justify-between gap-3 mb-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#111827]">Activity Trend</h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    New leads, AI replies sent and meetings scheduled each day
                  </p>
                </div>
                <select
                  aria-label="Date range"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="h-8 shrink-0 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#374151] focus:outline-none focus:border-[#10B981]"
                >
                  <option value={7}>Last 7 days</option>
                  <option value={14}>Last 14 days</option>
                  <option value={30}>Last 30 days</option>
                  <option value={90}>Last 90 days</option>
                </select>
              </div>

              {isLoading ? (
                <Skeleton className="h-52 sm:h-64 w-full" />
              ) : (
                <div className="h-52 sm:h-64 lg:h-auto lg:min-h-64 lg:flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data?.dailyActivity ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                        tickFormatter={(v: string) => v.slice(5)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                        axisLine={false}
                        tickLine={false}
                        width={32}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E5E7EB',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="leads"
                        name="Leads"
                        stroke="#111827"
                        fill="#111827"
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="aiReplies"
                        name="AI Replies"
                        stroke="#2563EB"
                        fill="#2563EB"
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="meetings"
                        name="Meetings"
                        stroke="#059669"
                        fill="#059669"
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                      <Legend iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card
              className={`${shows('recent_conversations') ? 'flex' : 'hidden'} p-4 sm:p-5 flex-col`}
            >
              <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#111827]">Recent Conversations</h2>
                  <p className="text-xs text-[#6B7280]">Newest first</p>
                </div>
                <Link
                  to="/app/inbox"
                  className="text-xs font-semibold text-[#059669] hover:text-[#047857] hover:underline flex items-center gap-0.5 whitespace-nowrap shrink-0"
                >
                  Inbox <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {isLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : !data?.recentConversations.length ? (
                <EmptyState
                  icon={<Inbox className="h-5 w-5" />}
                  title="No conversations yet"
                  description="Once channels are connected or leads reply, conversations will appear here in real time."
                  action={
                    <Link to="/app/integrations">
                      <Button variant="secondary" size="sm">
                        Connect Channels
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-[#E5E7EB]">
                  {data.recentConversations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => openConversation(c)}
                      className="w-full text-left py-3 flex items-center justify-between gap-3 hover:bg-[#FAFAFB] transition-colors"
                    >
                      <span className="min-w-0">
                        <span
                          className={`block text-xs text-[#111827] truncate ${
                            c.unreadCount > 0 ? 'font-bold' : 'font-medium'
                          }`}
                        >
                          {c.contactName}
                        </span>
                        <span className="block text-[11px] text-[#6B7280] truncate">
                          {c.contactEmail}
                        </span>
                      </span>
                      <span className="flex flex-col items-end gap-1 shrink-0">
                        <Badge variant={c.unreadCount > 0 ? 'brand' : 'neutral'}>
                          {readable(c.status)}
                        </Badge>
                        <span className="text-[10px] text-[#9CA3AF]">{timeAgo(c.lastMessageAt)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {/* ==================== BOTTOM SECTION: INBOX AGENTS ==================== */}
      <section
        className={shows('inbox_agents_summary') ? 'space-y-3 pt-1' : 'hidden'}
      >
        <div className="flex items-start sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-[#111827]">Inbox agents</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Agents read your campaign replies and draft answers for you.
            </p>
          </div>
          {hasAgent && (
            <Link
              to="/app/agents"
              className="text-xs font-semibold text-[#059669] hover:text-[#047857] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 mt-0.5 sm:mt-0"
            >
              Manage all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {(agentsQuery.data ?? []).slice(0, 5).map((agent) => (
            <Link key={agent.id} to={`/app/agents/${agent.id}/edit`} className="block">
              <Card className="p-4 sm:p-5 h-full flex flex-col justify-between gap-3 hover:border-[#10B981]/50 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#111827] truncate">{agent.name}</h3>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      {readable(agent.type)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      agent.status === 'ACTIVE'
                        ? 'success'
                        : agent.status === 'TESTING'
                          ? 'brand'
                          : 'neutral'
                    }
                  >
                    {readable(agent.status)}
                  </Badge>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-[#F1F3F6] text-[11px] text-[#6B7280]">
                  <span>{readable(agent.executionMode)}</span>
                  <span className="font-semibold text-[#059669] inline-flex items-center gap-1">
                    Open <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </Card>
            </Link>
          ))}

          {/* Add First / New Agent Dashed Card */}
          {setup.canCreateAgents && (
            <button
              type="button"
              onClick={() => navigate('/app/agents/new')}
              className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white hover:border-[#10B981] hover:bg-[#F8FAFC] px-4 py-4 sm:px-6 sm:py-10 text-left sm:text-center flex flex-row sm:flex-col items-center sm:justify-center gap-3.5 sm:gap-0 transition-colors sm:min-h-[180px]"
            >
              <div className="h-10 w-10 rounded-xl sm:rounded-full bg-[#ECFDF5] text-[#059669] flex items-center justify-center shrink-0 sm:mb-3">
                <Plus className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111827]">
                  {hasAgent ? 'Add another agent' : 'Add your first agent'}
                </p>
                <p className="text-xs text-[#6B7280] mt-0.5 sm:mt-1 sm:max-w-[240px] leading-relaxed">
                  Pick where it works, connect your tool, and it starts drafting replies for you.
                </p>
              </div>
            </button>
          )}
          {!setup.canCreateAgents && agentsQuery.data && !hasAgent && (
            <p className="text-xs text-[#6B7280]">No agents in this workspace yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
