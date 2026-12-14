import { SquarePen } from 'lucide-react';
import { RafayLogo } from './RafayLogo';

export type WorkspaceTab = 'workbench' | 'images' | 'videos';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onNewChat: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'workbench', label: 'Chat' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
];

export function TopBar({ activeTab, onSelectTab, onNewChat }: TopBarProps) {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-zinc-200 px-6 flex items-center justify-between gap-8">
      <button
        type="button"
        onClick={() => onSelectTab('workbench')}
        className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
      >
        <RafayLogo size={26} />
        <span>Rafay AI</span>
      </button>

      <nav aria-label="Primary" className="flex items-center gap-6">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                isActive ? 'text-zinc-950' : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onNewChat}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-900 rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          <SquarePen className="w-3.5 h-3.5" aria-hidden="true" />
          New Chat
        </button>
      </div>
    </header>
  );
}
