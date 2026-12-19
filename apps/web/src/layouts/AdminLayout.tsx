import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Layers,
  LogOut,
  Menu,
  Palette,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { useLogout } from '../hooks/useSession';
import { useAdminContextStore } from '../store/adminContext';
import {
  ADMIN_MODES,
  type AdminOperatingMode,
  buildTenantNavGroups,
  filterNavGroupsByPermission,
  visibleAdminModes,
  getAllSearchableNavItems,
  requiredPermissionForNav,
  PLATFORM_NAV_GROUPS,
  resolveAdminContextMeta,
  STUDIO_NAV_GROUPS,
} from '../lib/admin-navigation';
import { Badge } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { AdminBreadcrumbs } from '../components/admin/AdminPrimitives';
import { ImpersonationBanner } from '../components/admin/ImpersonationBanner';
import { cn } from '../lib/cn';
import { hasAdminPermission, type AdminPermission } from '@neqtra/types';

interface OrgQuickOption {
  id: string;
  name: string;
  slug: string;
  status: string;
}

const MODE_ICONS: Record<AdminOperatingMode, typeof Shield> = {
  platform: Layers,
  studio: Palette,
  tenant: Building2,
};

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { orgId: routeOrgId } = useParams<{ orgId?: string }>();
  const { user } = useAuthStore();
  const logout = useLogout();
  const {
    selectedTenantOrgId,
    selectedTenantOrgName,
    setSelectedTenantOrg,
  } = useAdminContextStore();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

  const activeOrgId = routeOrgId ?? selectedTenantOrgId;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const healthQuery = useQuery({
    queryKey: ['admin-health'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        redis?: { connected: boolean; latencyMs?: number };
        process: { uptimeSec: number; rssMb: number; heapUsedMb: number; nodeVersion: string };
      }>('/admin/system-health'),
    refetchInterval: 30_000,
  });

  const orgOptionsQuery = useQuery({
    queryKey: ['admin-org-switcher-options'],
    queryFn: () => api.get<OrgQuickOption[]>('/admin/organizations?limit=50'),
    staleTime: 60_000,
  });

  const resolvedOrgName = useMemo(() => {
    if (!activeOrgId) return null;
    const found = orgOptionsQuery.data?.find((o) => o.id === activeOrgId);
    return found?.name ?? (selectedTenantOrgId === activeOrgId ? selectedTenantOrgName : null);
  }, [activeOrgId, orgOptionsQuery.data, selectedTenantOrgId, selectedTenantOrgName]);

  const contextMeta = useMemo(
    () => resolveAdminContextMeta(location.pathname, activeOrgId, resolvedOrgName),
    [location.pathname, activeOrgId, resolvedOrgName]
  );

  useEffect(() => {
    document.title = contextMeta.documentTitle;
  }, [contextMeta.documentTitle]);

  const canAdmin = useMemo(
    () => (p: AdminPermission) =>
      hasAdminPermission(Boolean(user?.isPlatformAdmin), user?.adminPermissions, p),
    [user?.isPlatformAdmin, user?.adminPermissions]
  );

  const activeSidebarGroups = useMemo(() => {
    const groups =
      contextMeta.mode === 'studio'
        ? STUDIO_NAV_GROUPS
        : contextMeta.mode === 'tenant'
          ? buildTenantNavGroups(activeOrgId)
          : PLATFORM_NAV_GROUPS;
    return filterNavGroupsByPermission(groups, canAdmin);
  }, [contextMeta.mode, activeOrgId, canAdmin]);

  const searchableItems = useMemo(
    () =>
      getAllSearchableNavItems(activeOrgId).filter((i) => {
        const p = requiredPermissionForNav(i.to);
        return !p || canAdmin(p);
      }),
    [activeOrgId, canAdmin]
  );

  const modes = useMemo(() => visibleAdminModes(canAdmin, activeOrgId), [canAdmin, activeOrgId]);

  const filteredNav = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return searchableItems;
    return searchableItems.filter(
      (n) =>
        n.label.toLowerCase().includes(q) ||
        n.to.toLowerCase().includes(q) ||
        (n.keywords && n.keywords.includes(q))
    );
  }, [cmdQuery, searchableItems]);

  const handleModeSwitch = (mode: AdminOperatingMode) => {
    if (mode === 'tenant' && activeOrgId) {
      navigate(`/admin/tenant/${activeOrgId}/overview`);
      setMobileOpen(false);
      return;
    }
    const target = modes.find((m) => m.id === mode);
    if (target) {
      navigate(target.defaultPath);
      setMobileOpen(false);
    }
  };

  const handleOrgSelectChange = (nextOrgId: string) => {
    if (!nextOrgId) {
      setSelectedTenantOrg(null);
      navigate('/admin/tenant');
      return;
    }
    const found = orgOptionsQuery.data?.find((o) => o.id === nextOrgId);
    if (found) {
      setSelectedTenantOrg({ id: found.id, name: found.name });
    }
    const sectionMatch = location.pathname.match(/^\/admin\/tenant\/[^/]+\/([^/]+)/);
    const section = sectionMatch?.[1] ?? 'overview';
    navigate(`/admin/tenant/${nextOrgId}/${section}`);
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'group relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[12.5px] leading-tight transition-all duration-150',
      isActive
        ? 'bg-emerald-500/15 text-emerald-300 font-semibold border border-emerald-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
        : 'text-slate-300/85 font-medium border border-transparent hover:bg-white/[0.06] hover:text-white',
      collapsed && 'justify-center px-2'
    );

  // Prefer the permission-adjusted mode so its links (breadcrumb root) open a page this admin can use.
  const activeModeMeta =
    modes.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES.find((m) => m.id === contextMeta.mode) ??
    ADMIN_MODES[0];

  const userInitials = (user?.fullName || user?.email || 'PA')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const renderSidebar = (isMobile = false) => (
    <div
      className="flex flex-col h-full bg-[#0A0F14] text-slate-200 relative overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 110% 35% at 50% 0%, rgba(16, 185, 129, 0.14), transparent 70%)',
      }}
    >
      {/* Brand Lockup */}
      <div className="h-14 border-b border-white/[0.08] px-3.5 flex items-center justify-between shrink-0">
        <Link to={modes[0]?.defaultPath ?? '/admin/overview'} className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-xl bg-white shadow-[0_2px_10px_rgba(16,185,129,0.22)] ring-1 ring-emerald-400/30 flex items-center justify-center p-1 shrink-0">
            <img src="/neqtra-mark.png" alt="Neqtra AI" className="h-4.5 w-auto object-contain" />
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p className="font-display font-bold text-[14px] text-white tracking-tight truncate leading-tight">
                Neqtra <span className="text-emerald-400">Control</span>
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34D399]" />
                <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold truncate">
                  {activeModeMeta.shortLabel} Console
                </p>
              </div>
            </div>
          )}
        </Link>
        {!isMobile && (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      {/* Mobile Operating Mode Switcher */}
      {isMobile && (
        <div className="px-3 pt-3 pb-2.5 border-b border-white/[0.08] space-y-1.5">
          <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Operating Mode
          </p>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleModeSwitch(m.id)}
                className={cn(
                  'px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-all text-center',
                  contextMeta.mode === m.id
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'bg-white/[0.05] border border-white/[0.08] text-slate-300 hover:bg-white/[0.1]'
                )}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Navigation Groups */}
      <nav className="flex-1 px-2.5 py-3.5 space-y-4 overflow-y-auto admin-sidebar-scroll">
        {activeSidebarGroups.map((group) => (
          <div key={group.heading} className="space-y-1">
            {(!collapsed || isMobile) && (
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500">
                {group.heading}
              </p>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isPlaceholderTenantLink =
                contextMeta.mode === 'tenant' && !activeOrgId && !item.end && item.to === '/admin/tenant';
              if (isPlaceholderTenantLink) {
                return (
                  <div
                    key={`${item.to}-${item.label}`}
                    title="Select an organization first"
                    className={cn(
                      'flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[12.5px] leading-tight text-slate-500/75 cursor-not-allowed select-none',
                      collapsed && 'justify-center px-2'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-slate-600" />
                    {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                  </div>
                );
              }
              return (
                <NavLink
                  key={`${item.to}-${item.label}`}
                  to={item.to}
                  end={item.end}
                  title={collapsed && !isMobile ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={navClass}
                >
                  {({ isActive }) => (
                    <>
                      {isActive && !collapsed && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-0.5 rounded-r-full bg-emerald-400" />
                      )}
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0 transition-colors',
                          isActive ? 'text-emerald-400' : 'text-slate-400 group-hover:text-slate-200'
                        )}
                      />
                      {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Super Admin Identity Footer */}
      <div className="border-t border-white/[0.08] p-2.5 shrink-0 bg-black/20">
        <div
          className={cn(
            'flex items-center gap-2.5 rounded-xl bg-white/[0.04] border border-white/[0.07] p-2',
            collapsed && !isMobile ? 'justify-center' : 'justify-between'
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-inner">
              {userInitials}
            </div>
            {(!collapsed || isMobile) && (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-semibold text-white truncate">{user?.fullName || 'Platform Admin'}</p>
                </div>
                <p className="text-[10.5px] text-slate-400 truncate">{user?.email}</p>
              </div>
            )}
          </div>
          {(!collapsed || isMobile) && (
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              aria-label="Log out"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition-colors shrink-0"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
        {collapsed && !isMobile && (
          <button
            type="button"
            onClick={() => void logout()}
            title="Sign out"
            aria-label="Log out"
            className="mt-1.5 w-full flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex admin-shell">
      <aside
        className={cn(
          'hidden lg:flex flex-col sticky top-0 h-screen border-r border-slate-900/90 bg-[#0A0F14] shrink-0 transition-all duration-200 z-40',
          collapsed ? 'w-[68px]' : 'w-[252px]'
        )}
      >
        {renderSidebar(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[268px] h-full bg-[#0A0F14] border-r border-white/10 relative shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3.5 right-3 z-10 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              aria-label="Close admin menu"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebar(true)}
          </div>
          <div className="flex-1 bg-slate-950/55 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-clip">
        <ImpersonationBanner />

        <header className="bg-white/85 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-30 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {/* Primary Utility Header */}
          <div className="h-14 px-4 lg:px-7 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 rounded-xl text-slate-600 hover:bg-slate-100 border border-slate-200/70"
                aria-label="Open admin menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="sm:hidden text-sm font-display font-bold text-slate-900 truncate">
                {contextMeta.pageLabel}
              </span>
              <div className="hidden sm:block min-w-0">
                <AdminBreadcrumbs
                  items={[
                    { label: activeModeMeta.label, to: activeModeMeta.defaultPath },
                    ...(contextMeta.mode === 'tenant' && resolvedOrgName && activeOrgId
                      ? [{ label: resolvedOrgName, to: `/admin/tenant/${activeOrgId}/overview` }]
                      : []),
                    { label: contextMeta.pageLabel },
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                className="hidden sm:inline-flex items-center gap-2.5 h-9 px-3 rounded-xl border border-slate-200/90 bg-slate-50/80 text-xs text-slate-500 hover:text-slate-900 hover:border-emerald-400/60 hover:bg-white hover:shadow-xs transition-all"
              >
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <span>Quick jump...</span>
                <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-semibold text-slate-500 bg-white border border-slate-200 rounded-md shadow-2xs">
                  ⌘K
                </kbd>
              </button>

              {healthQuery.data ? (
                <Link
                  to="/admin/system-health"
                  title="Inspect system health"
                  className={cn(
                    'inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border text-[11px] font-semibold transition-all',
                    healthQuery.data.redis?.connected === false
                      ? 'border-amber-200/90 bg-amber-50/80 text-amber-800 hover:bg-amber-50'
                      : 'border-emerald-200/90 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-50'
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      healthQuery.data.redis?.connected === false
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                    )}
                  />
                  <span className="hidden sm:inline tabular-nums">
                    DB {healthQuery.data.database.latencyMs}ms ·{' '}
                  </span>
                  <span>{healthQuery.data.redis?.connected ? 'Systems Live' : 'Redis Offline'}</span>
                </Link>
              ) : (
                <Badge variant="neutral">Telemetry...</Badge>
              )}
            </div>
          </div>

          {/* Operating-Mode & Scope Context Strip */}
          <div className="px-4 lg:px-7 py-2 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label="Control Center Operating Mode"
              className="grid w-full sm:w-auto sm:inline-flex items-center p-1 rounded-xl border border-slate-200/80 bg-white shadow-2xs max-w-full gap-0.5"
              style={{
                gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))`,
              }}
            >
              {modes.map((m) => {
                const Icon = MODE_ICONS[m.id];
                const active = contextMeta.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleModeSwitch(m.id)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 sm:py-1 rounded-lg text-[11.5px] whitespace-nowrap transition-all',
                      active
                        ? 'bg-[#0A0F14] text-white font-semibold shadow-xs'
                        : 'text-slate-600 font-medium hover:text-slate-900 hover:bg-slate-100/80'
                    )}
                  >
                    <Icon className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-emerald-400' : 'text-slate-400')} />
                    <span className="sm:hidden">{m.shortLabel}</span>
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              {contextMeta.mode === 'tenant' ? (
                <div className="inline-flex items-center gap-2 max-w-full">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 hidden md:inline">
                    Tenant Scope
                  </span>
                  <select
                    aria-label="Active Tenant Organization"
                    value={activeOrgId ?? ''}
                    onChange={(e) => handleOrgSelectChange(e.target.value)}
                    className="h-8 max-w-[240px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-900 shadow-2xs"
                  >
                    <option value="">All Organizations Directory</option>
                    {(orgOptionsQuery.data ?? []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.status})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1 rounded-lg border border-slate-200/80 bg-white text-[11px] font-semibold text-slate-700 shadow-2xs">
                  <Globe className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {contextMeta.mode === 'studio'
                      ? 'Experience Governance Scope'
                      : 'Global Platform Scope'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 lg:p-7 max-w-[1460px] w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>

      <Modal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        title="Command Palette — Neqtra Control"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              type="text"
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
              placeholder="Jump to Platform, Experience Studio, or Tenant Control..."
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-100">
            {filteredNav.map((item) => {
              const Icon = item.icon;
              const modeShort = ADMIN_MODES.find((m) => m.id === item.mode)?.shortLabel ?? item.mode;
              return (
                <button
                  key={`${item.mode}-${item.to}-${item.label}`}
                  type="button"
                  onClick={() => {
                    navigate(item.to);
                    setCmdOpen(false);
                    setCmdQuery('');
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs text-slate-900 hover:bg-emerald-50/60 transition-colors"
                >
                  <span className="flex items-center gap-2.5 font-medium min-w-0">
                    <span className="h-7 w-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate">{item.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold uppercase">
                      {modeShort}
                    </span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 truncate max-w-[160px]">
                    {item.to}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
