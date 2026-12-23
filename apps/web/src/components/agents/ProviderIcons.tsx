import React from 'react';

/** Crisp brand-accurate SVG icons for the Inbox Agent Setup Wizard. */
export function ProviderBrandIcon({ id, className = 'h-9 w-9' }: { id: string; className?: string }) {
  switch (id) {
    /* ── Calendars ── */
    case 'GOOGLE_CALENDAR':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <circle cx="20" cy="20" r="19" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1" />
          <rect x="11" y="11" width="18" height="18" rx="3" fill="#4285F4" />
          <rect x="14" y="14" width="12" height="12" rx="1.5" fill="#FFFFFF" />
          <path d="M25 29h4a3 3 0 0 0 3-3v-4h-7v7z" fill="#EA4335" />
          <path d="M29 14v8h-3v-8h3z" fill="#FBBC04" />
          <path d="M14 26h11v3H14a3 3 0 0 1-3-3v-1h3v1z" fill="#34A853" />
          <text x="20" y="23.5" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#1A73E8" fontFamily="ui-sans-serif, system-ui, sans-serif">
            31
          </text>
        </svg>
      );

    case 'OUTLOOK_CALENDAR':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <circle cx="20" cy="20" r="19" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1" />
          <rect x="16" y="11" width="14" height="18" rx="2.5" fill="#0A64AD" />
          <rect x="16" y="15" width="14" height="5" fill="#28A8EA" />
          <rect x="16" y="20" width="14" height="5" fill="#0078D4" />
          <rect x="10" y="14" width="12" height="12" rx="2" fill="#0364B8" />
          <circle cx="16" cy="20" r="3.4" fill="none" stroke="#FFFFFF" strokeWidth="1.9" />
        </svg>
      );

    case 'CALENDLY':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <circle cx="20" cy="20" r="17" fill="#006BFF" />
          <circle cx="20" cy="20" r="13.5" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeDasharray="62 22" strokeLinecap="round" />
          <path d="M24.2 15.8a6.2 6.2 0 1 0 0 8.4" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );

    case 'CALCOM':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <rect x="3" y="3" width="34" height="34" rx="9" fill="#111111" />
          <text x="20" y="24.5" textAnchor="middle" fontSize="13.5" fontWeight="800" fill="#FFFFFF" fontFamily="ui-sans-serif, system-ui, sans-serif" letterSpacing="-0.5">
            Cal
          </text>
        </svg>
      );

    case 'ICLOSED':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <circle cx="20" cy="20" r="19" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1" />
          <path d="M12.5 14.5l15-2-7.8 16.2-3.4-8.7-3.8-5.5z" fill="#18181B" />
          <circle cx="20" cy="21" r="1.5" fill="#FFFFFF" />
        </svg>
      );

    case 'HUBSPOT':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <circle cx="20" cy="20" r="18" fill="#FF7A59" />
          <circle cx="20.5" cy="21.5" r="4.8" fill="none" stroke="#FFFFFF" strokeWidth="2.4" />
          <circle cx="20.5" cy="12" r="2.1" fill="#FFFFFF" />
          <line x1="20.5" y1="14" x2="20.5" y2="16.8" stroke="#FFFFFF" strokeWidth="2.2" />
          <circle cx="28" cy="21.5" r="2.2" fill="#FFFFFF" />
          <line x1="25.2" y1="21.5" x2="26.2" y2="21.5" stroke="#FFFFFF" strokeWidth="2.2" />
          <circle cx="13.5" cy="26.5" r="2.2" fill="#FFFFFF" />
          <line x1="15.3" y1="25.2" x2="17" y2="24" stroke="#FFFFFF" strokeWidth="2.2" />
        </svg>
      );

    case 'GOHIGHLEVEL':
      return (
        <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
          <rect x="3" y="3" width="34" height="34" rx="9" fill="#0B1F3A" />
          <path d="M12 28V16m0 0l-3 3m3-3l3 3" stroke="#FACC15" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 28V12m0 0l-3 3m3-3l3 3" stroke="#38BDF8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M28 28V16m0 0l-3 3m3-3l3 3" stroke="#22C55E" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    /* ── LinkedIn Tools ── */
    case 'linkedin_badge':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect width="24" height="24" rx="4" fill="#0A66C2" />
          <path d="M7.5 10v7M7.5 7.2v.1M11 17v-4.2a2.2 2.2 0 0 1 4.4 0V17M11 10v7" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    case 'heyreach':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="hrg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#EC4899" />
              <stop offset="50%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="32" height="32" rx="8" fill="url(#hrg)" />
          <path d="M12 22c1-4 4-8 7-9 1 2 1 5-1 7l4-4c1.5 1.5 1.5 4.5-1 7.5-2.5 3-6.5 3-9-1.5z" fill="#FFFFFF" />
        </svg>
      );

    case 'prosp':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <path d="M18 28l-8.5-8.5a6 6 0 0 1 8.5-8.5 6 6 0 0 1 8.5 8.5L18 28z" fill="#7C3AED" />
          <path d="M18 28l8.5-8.5a6 6 0 0 0-8.5-8.5V28z" fill="#3B82F6" opacity="0.85" />
        </svg>
      );

    case 'salesrobot':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="8" y="13" width="20" height="14" rx="5" fill="#38BDF8" />
          <line x1="18" y1="8" x2="18" y2="13" stroke="#0284C7" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="18" cy="7.5" r="2" fill="#0284C7" />
          <circle cx="14" cy="19.5" r="2" fill="#FFFFFF" />
          <circle cx="22" cy="19.5" r="2" fill="#FFFFFF" />
          <path d="M14.5 23.5h7" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );

    case 'aimfox':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <path d="M7 22l18-12-4 13-6-2-8 1z" fill="#F97316" />
          <path d="M15 21l6 2-3 5-3-7z" fill="#EA580C" />
        </svg>
      );

    case 'gelee':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <path d="M10 18a8 8 0 0 1 16 0c0 2-1.5 3-3 3H13c-1.5 0-3-1-3-3z" fill="#18181B" />
          <path d="M13.5 22v5M18 22v6M22.5 22v5" stroke="#18181B" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'getsales':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="#EF4444" />
          <text x="18" y="21.5" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#FFFFFF" fontFamily="ui-sans-serif, system-ui, sans-serif">
            Get
          </text>
        </svg>
      );

    case 'reactin':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="7" fill="#4F46E5" />
          <text x="18" y="23.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="#FFFFFF" fontFamily="ui-sans-serif, system-ui, sans-serif">
            R
          </text>
        </svg>
      );

    case 'expandi':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <path d="M12 23a5 5 0 0 1-.5-9.9A6.5 6.5 0 0 1 24 14a4.5 4.5 0 0 1 .5 9H12z" fill="none" stroke="#0284C7" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M15 19l3-3 3 3" stroke="#10B981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    /* ── Cold Email Tools ── */
    case 'smartlead':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#6366F1" />
          <path d="M11 19l12-6-3.5 13-3-4.5L11 19z" fill="#FFFFFF" />
        </svg>
      );

    case 'instantly':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#2563EB" />
          <path d="M20 9l-8 10h6l-2 8 8-10h-6l2-8z" fill="#FFFFFF" />
        </svg>
      );

    case 'emailbison':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#EFF6FF" />
          <path d="M10 21c0-5 3.5-8 8-8s8 3 8 8v3h-4v-2h-8v2h-4v-3z" fill="#1D4ED8" />
        </svg>
      );

    case 'manyreach':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#18181B" />
          <path d="M11 23V13l7 5 7-5v10" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    case 'reachinbox':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#F4F4F5" stroke="#E4E4E7" />
          <path d="M10 24V12l8 7 8-7v12" stroke="#18181B" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    case 'plusvibe':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#F43F5E" />
          <path d="M13 24V12h5a4 4 0 0 1 0 8h-5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    case 'sendkit':
      return (
        <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
          <rect x="4" y="4" width="28" height="28" rx="8" fill="#EFF6FF" />
          <rect x="11" y="10" width="8" height="5" rx="1.5" fill="#2563EB" />
          <rect x="17" y="16" width="8" height="5" rx="1.5" fill="#3B82F6" />
          <rect x="11" y="22" width="8" height="5" rx="1.5" fill="#60A5FA" />
        </svg>
      );

    case 'slack':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path d="M6 15a2 2 0 1 1-2-2h2v2zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5z" fill="#E01E5A" />
          <path d="M9 6a2 2 0 1 1 2-2v2H9zm0 1a2 2 0 1 1 0 4H4a2 2 0 1 1 0-4h5z" fill="#36C5F0" />
          <path d="M18 9a2 2 0 1 1 2 2h-2V9zm-1 0a2 2 0 1 1-4 0V4a2 2 0 1 1 4 0v5z" fill="#2EB67D" />
          <path d="M15 18a2 2 0 1 1-2 2v-2h2zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5z" fill="#ECB22E" />
        </svg>
      );

    default:
      return (
        <span className={`inline-flex items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 font-bold text-xs ${className}`}>
          {id.slice(0, 2).toUpperCase()}
        </span>
      );
  }
}
