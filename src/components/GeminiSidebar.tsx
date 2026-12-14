import { useMemo, useState } from 'react';
import {
  SquarePen,
  MessageSquare,
  Trash2,
  PanelLeftClose,
  Search,
} from 'lucide-react';
import type { ChatSession } from '../types/model';

interface GeminiSidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  sessions: ChatSession[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewChat: () => void;
  onDeleteSession: (sessionId: string) => void;
}

export function GeminiSidebar({
  isOpen,
  onCloseMobile,
  onToggleCollapse,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
}: GeminiSidebarProps) {
  const [filterText, setFilterText] = useState('');

  const filteredSessions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const seen = new Set<string>();
    const unique: ChatSession[] = [];
    const sorted = [...sessions].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    for (const s of sorted) {
      if (!s.id || seen.has(s.id)) continue;
      seen.add(s.id);
      if (!q || s.title.toLowerCase().includes(q)) {
        unique.push(s);
      }
    }
    return unique;
  }, [sessions, filterText]);

  const sidebarInner = (
    <div className="w-68 bg-zinc-50 border-r border-zinc-200 flex flex-col h-full select-none">
      {/* Top Action Row */}
      <div className="p-3.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex-1 inline-flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-zinc-900 bg-white hover:bg-zinc-100 border border-zinc-200 rounded-xl transition-colors whitespace-nowrap shadow-2xs"
        >
          <SquarePen className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
          <span>New chat</span>
        </button>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="hidden md:inline-flex p-2.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 rounded-xl transition-colors"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Search Chats */}
      <div className="px-3.5 pb-2">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Search recent chats..."
            aria-label="Search recent chats"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {/* Scrollable Recent Chats */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
        <div className="px-2 pb-1 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-500">Recent</span>
          <span className="text-xs font-mono tabular-nums text-zinc-400">
            {filteredSessions.length}
          </span>
        </div>

        {filteredSessions.length === 0 ? (
          <p className="px-2 py-2 text-xs text-zinc-400">
            {filterText ? 'No matching chats.' : 'Your recent chats appear here.'}
          </p>
        ) : (
          filteredSessions.map((session) => {
            const isActive = session.id === activeSessionId;
            return (
              <div
                key={session.id}
                className={`group flex items-center gap-1 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-blue-50/80 text-blue-950'
                    : 'hover:bg-zinc-200/50 text-zinc-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession(session.id);
                    onCloseMobile();
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left text-xs font-medium"
                >
                  <MessageSquare
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-blue-600' : 'text-zinc-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{session.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(session.id)}
                  aria-label={`Delete ${session.title}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-1 text-zinc-400 hover:text-red-600 rounded transition-opacity"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {isOpen && <aside className="hidden md:flex shrink-0 h-full">{sidebarInner}</aside>}

      {isOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-zinc-950/35"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full shadow-xl">{sidebarInner}</aside>
        </div>
      )}
    </>
  );
}
