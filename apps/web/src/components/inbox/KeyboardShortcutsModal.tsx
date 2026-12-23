import { useEffect, useMemo, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';

interface ShortcutEntry {
  label: string;
  keys: Array<string[]>; // outer array joined by "or", inner array joined by "+"
}

interface ShortcutSection {
  title: string;
  column: 'left' | 'right';
  items: ShortcutEntry[];
}

const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: 'NAVIGATION',
    column: 'left',
    items: [
      { label: 'Next conversation', keys: [['J'], ['⌘', '↓']] },
      { label: 'Previous conversation', keys: [['K'], ['⌘', '↑']] },
      { label: 'Back to list', keys: [['Esc']] },
      { label: 'Focus search', keys: [['/']] },
    ],
  },
  {
    title: 'VIEW',
    column: 'left',
    items: [
      { label: 'All channels tab', keys: [['1']] },
      { label: 'Email tab', keys: [['2']] },
      { label: 'LinkedIn tab', keys: [['3']] },
      { label: 'Toggle focus / split view', keys: [['F']] },
      { label: 'Keyboard shortcuts', keys: [['⌘', 'K']] },
    ],
  },
  {
    title: 'CONVERSATION',
    column: 'right',
    items: [
      { label: 'Approve pending draft', keys: [['A']] },
      { label: 'Compose reply', keys: [['C']] },
      { label: 'Star / unstar', keys: [['S']] },
      { label: 'Mark read / unread', keys: [['U']] },
      { label: 'Refresh inbox', keys: [['R']] },
    ],
  },
  {
    title: 'WHILE WRITING A REPLY',
    column: 'right',
    items: [
      { label: 'Insert or edit link', keys: [['⌘', 'K']] },
      { label: 'Send (save in the draft editor)', keys: [['⌘', 'Enter']] },
      { label: 'Bold', keys: [['⌘', 'B']] },
      { label: 'Italic', keys: [['⌘', 'I']] },
      { label: 'Underline', keys: [['⌘', 'U']] },
      { label: 'Numbered list', keys: [['⌘', 'Shift', '7']] },
      { label: 'Bulleted list', keys: [['⌘', 'Shift', '8']] },
      { label: 'Quote', keys: [['⌘', 'Shift', '9']] },
      { label: 'Strikethrough', keys: [['⌥', 'Shift', '5']] },
      { label: 'Remove formatting', keys: [['⌘', '\\']] },
    ],
  },
];

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-md border border-zinc-200 bg-zinc-50 text-[11px] font-medium text-zinc-700 shadow-[0_1px_0_rgba(0,0,0,0.04)] font-sans">
      {children}
    </kbd>
  );
}

export function KeyboardShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_SECTIONS;
    return SHORTCUT_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          sec.title.toLowerCase().includes(q) ||
          it.keys.flat().join(' ').toLowerCase().includes(q)
      ),
    })).filter((sec) => sec.items.length > 0);
  }, [query]);

  if (!open) return null;

  const leftSections = filtered.filter((s) => s.column === 'left');
  const rightSections = filtered.filter((s) => s.column === 'right');

  const renderSection = (sec: ShortcutSection) => (
    <div key={sec.title} className="space-y-3">
      <h4 className="text-[11px] font-semibold tracking-wider uppercase text-zinc-500">
        {sec.title}
      </h4>
      <div className="space-y-2.5">
        {sec.items.map((item) => (
          <div key={item.label} className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-zinc-800 truncate">{item.label}</span>
            <div className="inline-flex items-center gap-1.5 shrink-0">
              {item.keys.map((combo, cIdx) => (
                <span key={cIdx} className="inline-flex items-center gap-1">
                  {cIdx > 0 && <span className="text-[11px] text-zinc-400 px-0.5">or</span>}
                  {combo.map((k, kIdx) => (
                    <span key={kIdx} className="inline-flex items-center gap-1">
                      {kIdx > 0 && <span className="text-[10px] text-zinc-400">+</span>}
                      <KeyCap>{k}</KeyCap>
                    </span>
                  ))}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-[#14202a]/40 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[22px] bg-white border border-zinc-200 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4 space-y-3.5 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-zinc-900 flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-zinc-700" />
                Keyboard shortcuts
              </h3>
              <p className="text-xs text-zinc-500 leading-relaxed">
                Work the inbox without leaving the keyboard. Inbox shortcuts pause while you type in a field; the writing shortcuts work in the reply and draft editors.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close keyboard shortcuts"
              className="h-7 w-7 rounded-full hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center shrink-0 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shortcuts..."
              className="w-full h-10 pl-10 pr-4 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
            />
          </div>
        </div>

        {/* 2-Column Body */}
        <div className="px-6 pb-6 pt-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-500">
              No shortcuts match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-7">
              <div className="space-y-7">{leftSections.map(renderSection)}</div>
              <div className="space-y-7">{rightSections.map(renderSection)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
