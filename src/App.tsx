import { useEffect, useRef, useState } from 'react';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { GeminiSidebar } from './components/GeminiSidebar';
import { WorkbenchView } from './components/WorkbenchView';
import { ImagesView } from './components/ImagesView';
import { VideosView } from './components/VideosView';
import { PRESET_MODELS } from './data/presets';
import type {
  ChatMessage,
  ChatSession,
  CustomModelConfig,
  GeneratedImageItem,
  GeneratedVideoItem,
} from './types/model';

const SESSIONS_STORAGE_KEY = 'rafay_chat_sessions_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'rafay_active_session_id_v1';
const IMAGES_STORAGE_KEY = 'rafay_generated_images_v1';
const VIDEOS_STORAGE_KEY = 'rafay_generated_videos_v1';
const RAFAY_SETTINGS_STORAGE_KEY = 'rafay_ai_runtime_v1';

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadInitialSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const deduped = new Map<string, ChatSession>();
        for (const item of parsed) {
          if (item && typeof item.id === 'string' && !deduped.has(item.id)) {
            deduped.set(item.id, item);
          }
        }
        return Array.from(deduped.values());
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function loadInitialRafayModel(): CustomModelConfig {
  const base = PRESET_MODELS[0];
  try {
    const raw = localStorage.getItem(RAFAY_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...base,
        engineModel:
          parsed.engineModel === 'gemini-4-hydrogen'
            ? 'gemini-4-hydrogen'
            : 'gemini-3.5-flash-lite',
        reasoningLevel: ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(
          parsed.reasoningLevel
        )
          ? parsed.reasoningLevel
          : 'LOW',
      };
    }
  } catch {
    // ignore
  }
  return base;
}

function deriveSessionTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim());
  if (!firstUser) return 'New chat';
  const clean = firstUser.text.trim().replace(/\s+/g, ' ');
  return clean.length > 42 ? `${clean.slice(0, 42)}...` : clean;
}

export default function App() {
  const [rafayModel, setRafayModel] = useState<CustomModelConfig>(
    loadInitialRafayModel
  );
  const [sessions, setSessions] = useState<ChatSession[]>(loadInitialSessions);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const activeSessionIdRef = useRef<string | null>(activeSessionId);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('workbench');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  const [generatedImages, setGeneratedImages] = useState<GeneratedImageItem[]>(() => {
    try {
      const raw = localStorage.getItem(IMAGES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [generatedVideos, setGeneratedVideos] = useState<GeneratedVideoItem[]>(() => {
    try {
      const raw = localStorage.getItem(VIDEOS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? null;

  useEffect(() => {
    try {
      localStorage.setItem(
        RAFAY_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          engineModel: rafayModel.engineModel,
          reasoningLevel: rafayModel.reasoningLevel,
        })
      );
    } catch {
      // ignore
    }
  }, [rafayModel]);

  useEffect(() => {
    try {
      const lightweightSessions: ChatSession[] = sessions
        .slice(0, 40)
        .map((session) => ({
          ...session,
          messages: session.messages.slice(-30).map((msg) => ({
            ...msg,
            attachments: msg.attachments?.map((att) => ({
              ...att,
              data: '',
              previewUrl: undefined,
            })),
          })),
        }));
      localStorage.setItem(
        SESSIONS_STORAGE_KEY,
        JSON.stringify(lightweightSessions)
      );
    } catch {
      // ignore
    }
  }, [sessions]);

  useEffect(() => {
    try {
      if (activeSessionId) {
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSessionId);
      } else {
        localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, [activeSessionId]);

  useEffect(() => {
    try {
      localStorage.setItem(
        IMAGES_STORAGE_KEY,
        JSON.stringify(generatedImages.slice(0, 30))
      );
    } catch {
      // ignore
    }
  }, [generatedImages]);

  useEffect(() => {
    try {
      localStorage.setItem(
        VIDEOS_STORAGE_KEY,
        JSON.stringify(generatedVideos.slice(0, 20))
      );
    } catch {
      // ignore
    }
  }, [generatedVideos]);

  const handleNewChat = () => {
    activeSessionIdRef.current = null;
    setActiveSessionId(null);
    setActiveTab('workbench');
  };

  const handleSelectSession = (sessionId: string) => {
    const target = sessions.find((s) => s.id === sessionId);
    if (target) {
      activeSessionIdRef.current = target.id;
      setActiveSessionId(target.id);
      setActiveTab('workbench');
    }
  };

  const handleDeleteSession = (sessionId: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    if (activeSessionIdRef.current === sessionId) {
      activeSessionIdRef.current = null;
      setActiveSessionId(null);
    }
  };

  const handleSessionMessagesChange = (nextMessages: ChatMessage[]) => {
    const currentId = activeSessionIdRef.current;
    if (!currentId) {
      const newId = uniqueId('chat');
      activeSessionIdRef.current = newId;
      setActiveSessionId(newId);
      const newSession: ChatSession = {
        id: newId,
        title: deriveSessionTitle(nextMessages),
        modelId: rafayModel.id,
        messages: nextMessages,
        updatedAt: new Date().toISOString(),
      };
      setSessions((prev) => [newSession, ...prev.filter((s) => s.id !== newId)]);
      return;
    }

    setSessions((prev) => {
      const exists = prev.some((s) => s.id === currentId);
      if (!exists) {
        return [
          {
            id: currentId,
            title: deriveSessionTitle(nextMessages),
            modelId: rafayModel.id,
            messages: nextMessages,
            updatedAt: new Date().toISOString(),
          },
          ...prev,
        ];
      }
      return prev.map((s) =>
        s.id === currentId
          ? {
              ...s,
              title:
                s.title === 'New chat' || s.messages.length === 0
                  ? deriveSessionTitle(nextMessages)
                  : s.title,
              modelId: rafayModel.id,
              messages: nextMessages,
              updatedAt: new Date().toISOString(),
            }
          : s
      );
    });
  };

  const activeMessages = activeSession?.messages ?? [];

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white text-zinc-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewChat={handleNewChat}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <GeminiSidebar
          isOpen={isSidebarOpen}
          onCloseMobile={() => {
            if (window.innerWidth < 768) setIsSidebarOpen(false);
          }}
          onToggleCollapse={() => setIsSidebarOpen(false)}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={handleSelectSession}
          onNewChat={handleNewChat}
          onDeleteSession={handleDeleteSession}
        />

        <main className="flex-1 flex min-w-0 min-h-0">
          {activeTab === 'workbench' && (
            <WorkbenchView
              model={rafayModel}
              messages={activeMessages}
              onMessagesChange={handleSessionMessagesChange}
              onUpdateModel={setRafayModel}
              isSidebarOpen={isSidebarOpen}
              onOpenSidebar={() => setIsSidebarOpen(true)}
              onImageGenerated={(item) =>
                setGeneratedImages((prev) => [item, ...prev])
              }
              onVideoGenerated={(item) =>
                setGeneratedVideos((prev) => [item, ...prev])
              }
            />
          )}

          {activeTab === 'images' && (
            <ImagesView
              images={generatedImages}
              onAddImage={(item) =>
                setGeneratedImages((prev) => [item, ...prev])
              }
              onDeleteImage={(id) =>
                setGeneratedImages((prev) => prev.filter((img) => img.id !== id))
              }
            />
          )}

          {activeTab === 'videos' && (
            <VideosView
              videos={generatedVideos}
              onAddVideo={(item) =>
                setGeneratedVideos((prev) => [item, ...prev])
              }
              onDeleteVideo={(id) =>
                setGeneratedVideos((prev) => prev.filter((vid) => vid.id !== id))
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}
