import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  GitBranch,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export interface TwoAgentTraceCitation {
  documentId?: string | null;
  documentTitle: string;
  excerpt: string;
  score: number | null;
}

export interface TwoAgentTrace {
  agentId: string | null;
  agentName: string | null;
  classifier: {
    intent: string | null;
    sentiment: string | null;
    priority: string | null;
    confidence: number | null;
    summary: string | null;
    safeToAutoSend: boolean | null;
    safetyFlags: string[];
    matchedScope: 'EXPLICIT' | 'SENDERS' | 'TRIGGER_KEYWORDS' | 'WORKSPACE' | 'NONE' | null;
    matchedRule: string | null;
  };
  composer: {
    modelKey: string | null;
    providerType: string | null;
    latencyMs: number | null;
    tone: string | null;
    autonomousOutcome: string | null;
    citations: TwoAgentTraceCitation[];
  };
  createdAt: string | null;
}

function readableLabel(value: string): string {
  return value
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function intentTone(intent: string | null): string {
  switch ((intent ?? '').toUpperCase()) {
    case 'INTERESTED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'MEETING_REQUEST':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'QUESTION':
    case 'INFORMATION_REQUEST':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'REFERRAL':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'COMPLAINT':
    case 'UNSUBSCRIBE':
    case 'NOT_INTERESTED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-zinc-100 text-zinc-700 border-zinc-200';
  }
}

function scopeLabel(scope: TwoAgentTrace['classifier']['matchedScope']): { label: string; cls: string } | null {
  switch (scope) {
    case 'SENDERS':
      return { label: 'Senders scope', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    case 'TRIGGER_KEYWORDS':
      return { label: 'Keywords scope', cls: 'bg-violet-50 text-violet-700 border-violet-200' };
    case 'WORKSPACE':
      return { label: 'Workspace scope', cls: 'bg-zinc-100 text-zinc-700 border-zinc-200' };
    case 'EXPLICIT':
      return { label: 'Manual agent', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    default:
      return null;
  }
}

export function TwoAgentTraceCard({
  trace,
  defaultExpanded = false,
}: {
  trace: TwoAgentTrace | null | undefined;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  if (!trace) return null;

  const { classifier, composer } = trace;
  const confPct =
    typeof classifier.confidence === 'number' ? Math.round(classifier.confidence * 100) : null;
  const scopeInfo = scopeLabel(classifier.matchedScope);

  return (
    <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.1))] bg-white/80 overflow-hidden text-xs">
      {/* Compact Header Bar — always visible */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-zinc-50/70 transition-colors"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--cb-text,#14202a)] mr-1">
            <Sparkles className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            2-Agent Trace
          </span>

          {classifier.intent && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${intentTone(
                classifier.intent
              )}`}
            >
              {readableLabel(classifier.intent)}
            </span>
          )}

          {confPct !== null && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
                confPct >= 80
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : confPct >= 60
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              {confPct}% conf
            </span>
          )}

          {scopeInfo && (
            <span
              title={classifier.matchedRule ?? undefined}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${scopeInfo.cls}`}
            >
              <GitBranch className="h-2.5 w-2.5" />
              {scopeInfo.label}
            </span>
          )}

          {composer.citations.length > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-zinc-100 text-zinc-700 border border-zinc-200">
              <BookOpen className="h-2.5 w-2.5" />
              {composer.citations.length} {composer.citations.length === 1 ? 'source' : 'sources'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--cb-faint,#64748b)]">
          {trace.agentName && <span className="hidden sm:inline truncate max-w-[140px]">{trace.agentName}</span>}
          {composer.modelKey && (
            <span className="hidden md:inline font-mono text-[10px] bg-zinc-100 px-1.5 py-0.5 rounded">
              {composer.modelKey}
            </span>
          )}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </div>
      </button>

      {/* Expanded 2-Stage Pipeline Detail */}
      {expanded && (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--cb-line,rgba(20,32,42,0.08))] space-y-3 bg-zinc-50/40">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {/* Stage 1: Classifier & Router */}
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3 text-emerald-600" />
                  Agent 1 · Classifier &amp; Router
                </span>
                {classifier.safeToAutoSend !== null && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      classifier.safeToAutoSend
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {classifier.safeToAutoSend ? (
                      <>
                        <CheckCircle2 className="h-2.5 w-2.5" /> Safe to auto-send
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-2.5 w-2.5" /> Held for approval
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-600">
                {classifier.sentiment && (
                  <span>
                    Sentiment: <strong className="text-zinc-900">{readableLabel(classifier.sentiment)}</strong>
                  </span>
                )}
                {classifier.priority && (
                  <span>
                    Priority: <strong className="text-zinc-900">{readableLabel(classifier.priority)}</strong>
                  </span>
                )}
                {classifier.matchedRule && (
                  <span>
                    Rule: <code className="text-[10.5px] bg-zinc-100 px-1 py-0.5 rounded">{classifier.matchedRule}</code>
                  </span>
                )}
              </div>

              {classifier.summary && (
                <p className="text-[11px] text-zinc-600 leading-relaxed pt-0.5">{classifier.summary}</p>
              )}

              {classifier.safetyFlags.length > 0 && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10.5px] text-rose-700 flex items-center gap-1.5">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    <strong>Safety flags:</strong> {classifier.safetyFlags.map(readableLabel).join(', ')}
                  </span>
                </div>
              )}
            </div>

            {/* Stage 2: Composer & Model Metadata */}
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                  <Cpu className="h-3 w-3 text-sky-600" />
                  Agent 2 · Knowledge &amp; Composer
                </span>
                {composer.autonomousOutcome && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700">
                    {readableLabel(composer.autonomousOutcome)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-600">
                {trace.agentName && (
                  <span>
                    Agent: <strong className="text-zinc-900">{trace.agentName}</strong>
                  </span>
                )}
                {composer.modelKey && (
                  <span>
                    Model: <code className="text-[10.5px] bg-zinc-100 px-1 py-0.5 rounded">{composer.modelKey}</code>
                  </span>
                )}
                {typeof composer.latencyMs === 'number' && (
                  <span>
                    Latency: <strong className="text-zinc-900">{composer.latencyMs}ms</strong>
                  </span>
                )}
                {composer.tone && (
                  <span>
                    Tone: <strong className="text-zinc-900">{readableLabel(composer.tone)}</strong>
                  </span>
                )}
              </div>

              {composer.citations.length === 0 && (
                <p className="text-[11px] text-zinc-400 italic pt-0.5">
                  Drafted from agent instructions &amp; company profile (no external knowledge chunks retrieved).
                </p>
              )}
            </div>
          </div>

          {/* Knowledge Base Citations */}
          {composer.citations.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 inline-flex items-center gap-1">
                <BookOpen className="h-3 w-3" />
                Knowledge Base Citations ({composer.citations.length})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {composer.citations.map((c, idx) => (
                  <div
                    key={`${c.documentTitle}-${idx}`}
                    className="rounded-xl border border-zinc-200/80 bg-white px-3 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-zinc-900 truncate">{c.documentTitle}</p>
                      {typeof c.score === 'number' && (
                        <span className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          {Math.round(c.score * 100)}%
                        </span>
                      )}
                    </div>
                    {c.excerpt && (
                      <p className="text-[10.5px] text-zinc-600 line-clamp-2 leading-snug">
                        “{c.excerpt}”
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
