import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUp,
  Square,
  Plus,
  Copy,
  Check,
  ExternalLink,
  AlertCircle,
  FileText,
  X,
  PanelLeftOpen,
  Image as ImageIcon,
  Video as VideoIcon,
  Download,
} from 'lucide-react';
import { RafayLogo } from './RafayLogo';
import { VideoPlayerCard } from './VideoPlayerCard';
import {
  downloadPngFile,
  downloadSvgFile,
  formatCssFilter,
  svgToDataUrl,
} from '../utils/imageExport';
import type {
  AttachmentPart,
  ChatMessage,
  CustomModelConfig,
  GeneratedImageItem,
  GeneratedVideoBaseFrame,
  GeneratedVideoItem,
} from '../types/model';

interface WorkbenchViewProps {
  model: CustomModelConfig;
  messages: ChatMessage[];
  onMessagesChange: (messages: ChatMessage[]) => void;
  onUpdateModel: (updated: CustomModelConfig) => void;
  isSidebarOpen: boolean;
  onOpenSidebar: () => void;
  onImageGenerated?: (item: GeneratedImageItem) => void;
  onVideoGenerated?: (item: GeneratedVideoItem) => void;
}

function formatLatency(ms?: number): string {
  if (!ms) return '';
  return `${(ms / 1000).toFixed(2)}s`;
}

function tryFormatJson(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return null;
  }
}

function isNaturalVideoPrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^\/video\b/i.test(trimmed)) return true;

  const videoNoun = '(?:videos?|animations?|animated\\s+clips?|clips?|movies?|reels?)';
  const createVerb =
    '(?:generate|create|make|animate|render|produce|craft|build|give\\s+me|show\\s+me)';

  const verbThenNoun = new RegExp(
    `\\b${createVerb}\\b[^.?!\\n]{0,40}\\b${videoNoun}\\b`,
    'i'
  );
  const directPrefix = new RegExp(`^${videoNoun}\\s+(?:of|for|about)\\b`, 'i');

  return verbThenNoun.test(trimmed) || directPrefix.test(trimmed);
}

function isNaturalImagePrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^\/image\b/i.test(trimmed)) return true;

  const visualNoun =
    '(?:images?|pictures?|pics?|photos?|photographs?|illustrations?|artworks?|art|logos?|icons?|posters?|wallpapers?|portraits?|drawings?|sketches?|graphics?|diagrams?|avatars?|banners?)';
  const createVerb =
    '(?:generate|create|make|draw|paint|sketch|render|design|illustrate|produce|craft|build|edit|modify|restyle|transform|turn|add|put|give\\s+me|show\\s+me)';

  const verbThenNoun = new RegExp(
    `\\b${createVerb}\\b[^.?!\\n]{0,40}\\b${visualNoun}\\b`,
    'i'
  );
  const directPrefix = new RegExp(`^${visualNoun}\\s+(?:of|for|about)\\b`, 'i');

  return verbThenNoun.test(trimmed) || directPrefix.test(trimmed);
}

function isImageEditInstruction(text: string): boolean {
  return /\b(?:edit|add|put|remove|change|turn|restyle|transform|make\s+it|draw|apply|filter|sunglasses|hat|background)\b/i.test(
    text
  );
}

function detectImageAspectRatio(text: string): '1:1' | '16:9' | '4:3' | '9:16' {
  if (/\b16:9\b|\bwide\b|\bwallpaper\b|\bbanner\b/i.test(text)) return '16:9';
  if (/\b9:16\b|\bportrait\b|\bvertical\b|\bphone\b/i.test(text)) return '9:16';
  if (/\b4:3\b|\blandscape\b/i.test(text)) return '4:3';
  return '1:1';
}

function detectVideoAspectRatio(text: string): '16:9' | '1:1' | '9:16' | '4:3' {
  if (/\b1:1\b|\bsquare\b/i.test(text)) return '1:1';
  if (/\b9:16\b|\bportrait\b|\bvertical\b|\breel\b|\bshort\b/i.test(text)) return '9:16';
  if (/\b4:3\b/i.test(text)) return '4:3';
  return '16:9';
}

export function WorkbenchView({
  model,
  messages,
  onMessagesChange,
  onUpdateModel,
  isSidebarOpen,
  onOpenSidebar,
  onImageGenerated,
  onVideoGenerated,
}: WorkbenchViewProps) {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentPart[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeGenerationKind, setActiveGenerationKind] = useState<
    'chat' | 'image' | 'video'
  >('chat');
  const [mediaMode, setMediaMode] = useState<'chat' | 'image' | 'video'>('chat');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onMessagesChangeRef = useRef(onMessagesChange);
  onMessagesChangeRef.current = onMessagesChange;

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isStreaming]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setAttachError(null);
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const nextAttachments: AttachmentPart[] = [];
    for (const file of files.slice(0, 4)) {
      if (file.size > 10 * 1024 * 1024) {
        setAttachError(`${file.name} exceeds the 10 MB attachment limit.`);
        continue;
      }

      const mimeType = file.type || 'text/plain';
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      const isImage = mimeType.startsWith('image/');
      nextAttachments.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mimeType,
        data: base64,
        size: file.size,
        previewUrl: isImage ? `data:${mimeType};base64,${base64}` : undefined,
      });
    }

    setAttachments((prev) => [...prev, ...nextAttachments].slice(0, 4));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const sendMessage = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? input).trim();
    if ((!promptText && attachments.length === 0) || isStreaming) return;

    const currentAttachments = [...attachments];
    const imageAttachment = currentAttachments.find((a) =>
      a.mimeType.startsWith('image/')
    );

    const rand = Math.random().toString(36).slice(2, 7);
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-${rand}-u`,
      role: 'user',
      text: promptText,
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      timestamp: new Date().toISOString(),
    };

    const assistantMsgId = `msg-${Date.now()}-${rand}-m`;
    const initialAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: 'model',
      text: '',
      timestamp: new Date().toISOString(),
    };

    const historyWithUser = [...messages, userMsg];
    let currentMessages = [...historyWithUser, initialAssistantMsg];
    onMessagesChangeRef.current(currentMessages);

    if (!overridePrompt) setInput('');
    setAttachments([]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const imageAttachments = currentAttachments.filter((a) =>
      a.mimeType.startsWith('image/')
    );

    const wantsVideo =
      mediaMode === 'video' ||
      isNaturalVideoPrompt(promptText);

    const wantsImage =
      !wantsVideo &&
      (mediaMode === 'image' ||
        (Boolean(imageAttachment) &&
          (isNaturalImagePrompt(promptText) || isImageEditInstruction(promptText))) ||
        (currentAttachments.length === 0 && isNaturalImagePrompt(promptText)));

    setActiveGenerationKind(wantsVideo ? 'video' : wantsImage ? 'image' : 'chat');

    try {
      if (wantsVideo) {
        const cleanVideoPrompt = promptText.replace(/^\/video\s+/i, '').trim();
        const res = await fetch('/api/model/generate-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: cleanVideoPrompt || promptText,
            aspectRatio: detectVideoAspectRatio(cleanVideoPrompt || promptText),
            style: 'Cinematic Motion',
            durationSec: 6,
            referenceImages: imageAttachments.map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Video generation failed (${res.status})`);
        }
        const hydratedBaseFrames: GeneratedVideoBaseFrame[] = Array.isArray(
          data.baseFrames
        )
          ? data.baseFrames.map((bf: GeneratedVideoBaseFrame) => ({
              ...bf,
              imageUrl: imageAttachments[bf.imageIndex]?.previewUrl,
            }))
          : [];
        const generatedVideo = {
          title: data.title || 'Generated Video',
          summary: data.summary || '',
          aspectRatio: (data.aspectRatio || '16:9') as
            | '16:9'
            | '1:1'
            | '9:16'
            | '4:3',
          style: data.style || 'Cinematic Motion',
          durationSec: data.durationSec || 6,
          particleEffect: data.particleEffect || 'none',
          baseFrames: hydratedBaseFrames,
          layers: data.layers || [],
          captions: data.captions || [],
        };
        onVideoGenerated?.({
          ...generatedVideo,
          id: `vid-${Date.now()}-${rand}`,
          prompt: cleanVideoPrompt || promptText,
          createdAt: new Date().toISOString(),
        });
        currentMessages = currentMessages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: data.summary || `Generated "${generatedVideo.title}".`,
                generatedVideo,
                usage: { latencyMs: data.latencyMs },
              }
            : m
        );
        onMessagesChangeRef.current(currentMessages);
        return;
      }

      if (wantsImage) {
        const cleanImagePrompt = promptText.replace(/^\/image\s+/i, '').trim();
        const res = await fetch('/api/model/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: cleanImagePrompt || promptText,
            aspectRatio: detectImageAspectRatio(cleanImagePrompt || promptText),
            style: 'Detailed Illustration',
            ...(imageAttachment
              ? {
                  referenceImage: {
                    mimeType: imageAttachment.mimeType,
                    data: imageAttachment.data,
                  },
                  editMode: 'auto',
                }
              : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Image generation failed (${res.status})`);
        }
        const generatedImage = {
          title: data.title || 'Generated Image',
          svg: data.svg,
          aspectRatio: (data.aspectRatio || '1:1') as
            | '1:1'
            | '16:9'
            | '4:3'
            | '9:16',
          style: data.style || 'Detailed Illustration',
          baseImageUrl:
            data.preserveBaseImage && imageAttachment?.previewUrl
              ? imageAttachment.previewUrl
              : undefined,
          imageFilter: data.preserveBaseImage ? data.imageFilter : undefined,
        };
        onImageGenerated?.({
          ...generatedImage,
          id: `img-${Date.now()}-${rand}`,
          prompt: cleanImagePrompt || promptText,
          createdAt: new Date().toISOString(),
        });
        currentMessages = currentMessages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: data.summary || `Generated "${generatedImage.title}".`,
                generatedImage,
                usage: { latencyMs: data.latencyMs },
              }
            : m
        );
        onMessagesChangeRef.current(currentMessages);
        return;
      }

      const payloadMessages = historyWithUser
        .filter((m) => !m.isError)
        .map((m) => ({
          role: m.role,
          text: m.text,
          attachments: m.attachments?.map((a) => ({
            mimeType: a.mimeType,
            data: a.data,
          })),
        }));

      const res = await fetch('/api/model/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          engineModel: model.engineModel,
          reasoningLevel: model.reasoningLevel,
          systemInstruction: model.systemInstruction,
          tone: model.tone,
          responseStyle: model.responseStyle,
          enableGoogleSearch: model.enableGoogleSearch,
          enableUrlContext: model.enableUrlContext,
          responseFormat: model.responseFormat,
          jsonSchemaFields: model.jsonSchemaFields,
          fewShotExamples: model.fewShotExamples,
          messages: payloadMessages,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        currentMessages = currentMessages.map((m) =>
          m.id === assistantMsgId ? { ...m, ...patch } : m
        );
        onMessagesChangeRef.current(currentMessages);
      };

      let accumulatedText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          const evt = JSON.parse(jsonStr);
          if (evt.type === 'chunk' && typeof evt.text === 'string') {
            accumulatedText += evt.text;
            patchAssistant({ text: accumulatedText });
          } else if (evt.type === 'metadata') {
            patchAssistant({
              groundingSources: evt.groundingSources,
              usage: evt.usage,
            });
          } else if (evt.type === 'error') {
            patchAssistant({
              text: evt.message || 'Model inference error.',
              isError: true,
            });
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errText =
          err instanceof Error
            ? err.message
            : 'Unable to reach inference server.';
        onMessagesChangeRef.current(
          currentMessages.map((m) =>
            m.id === assistantMsgId
              ? { ...m, text: errText, isError: true }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setActiveGenerationKind('chat');
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const modeSummary =
    model.engineModel === 'gemini-3.5-flash-lite'
      ? 'Fast'
      : 'Deep reasoning';

  const placeholderText =
    mediaMode === 'video'
      ? 'Describe the video scene you want Rafay AI to animate...'
      : mediaMode === 'image'
      ? attachments.some((a) => a.mimeType.startsWith('image/'))
        ? 'Describe how you want Rafay AI to edit your attached image...'
        : 'Describe the image you want Rafay AI to generate...'
      : 'Ask Rafay AI anything, or ask it to create or edit an image or video...';

  const promptBox = (
    <div className="w-full max-w-3xl mx-auto space-y-2">
      {attachError && <p className="text-xs text-red-600 px-2">{attachError}</p>}

      <div className="bg-zinc-50 border border-zinc-200 focus-within:bg-white focus-within:border-blue-600 focus-within:shadow-sm rounded-3xl p-3 transition-all duration-150">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 pb-2.5">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-white border border-zinc-200 rounded-xl text-xs text-zinc-700"
              >
                {att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded object-cover"
                  />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span className="truncate max-w-[160px]">{att.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="text-zinc-400 hover:text-zinc-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          rows={messages.length === 0 ? 2 : 1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholderText}
          className="w-full bg-transparent text-sm text-zinc-950 placeholder:text-zinc-400 resize-none px-2.5 py-1.5 max-h-44 focus:outline-none leading-relaxed"
        />

        <div className="flex items-center justify-between gap-2 pt-1.5 px-1">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,application/pdf,text/*,.md,.json,.csv,.ts,.tsx,.js,.py"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming}
              title="Add images, PDFs, or code files"
              aria-label="Add attachment"
              className="p-2 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/60 rounded-full transition-colors disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
            </button>

            <div
              className="inline-flex items-center p-0.5 bg-zinc-200/70 rounded-full"
              role="group"
              aria-label="Response speed mode"
            >
              <button
                type="button"
                onClick={() =>
                  onUpdateModel({
                    ...model,
                    engineModel: 'gemini-3.5-flash-lite',
                    reasoningLevel: 'LOW',
                    updatedAt: new Date().toISOString(),
                  })
                }
                className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  model.engineModel === 'gemini-3.5-flash-lite'
                    ? 'bg-white text-zinc-950 shadow-2xs'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                Fast
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateModel({
                    ...model,
                    engineModel: 'gemini-4-hydrogen',
                    reasoningLevel: 'HIGH',
                    updatedAt: new Date().toISOString(),
                  })
                }
                className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  model.engineModel === 'gemini-4-hydrogen'
                    ? 'bg-white text-zinc-950 shadow-2xs'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                Deep
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setMediaMode((prev) => (prev === 'image' ? 'chat' : 'image'))
              }
              aria-pressed={mediaMode === 'image'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                mediaMode === 'image'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-zinc-600 border-zinc-200 hover:text-zinc-950'
              }`}
            >
              <ImageIcon className="w-3 h-3" aria-hidden="true" />
              Image
            </button>

            <button
              type="button"
              onClick={() =>
                setMediaMode((prev) => (prev === 'video' ? 'chat' : 'video'))
              }
              aria-pressed={mediaMode === 'video'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                mediaMode === 'video'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-zinc-600 border-zinc-200 hover:text-zinc-950'
              }`}
            >
              <VideoIcon className="w-3 h-3" aria-hidden="true" />
              Video
            </button>
          </div>

          {isStreaming ? (
            <button
              type="button"
              onClick={handleStop}
              aria-label="Stop response"
              className="inline-flex items-center justify-center w-9 h-9 text-white bg-zinc-950 hover:bg-zinc-800 rounded-full transition-colors shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => sendMessage()}
              disabled={!input.trim() && attachments.length === 0}
              aria-label="Send message"
              className="inline-flex items-center justify-center w-9 h-9 text-white bg-blue-600 hover:bg-blue-700 disabled:bg-zinc-200 disabled:text-zinc-400 disabled:cursor-not-allowed rounded-full transition-colors shrink-0"
            >
              <ArrowUp className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex min-h-0 bg-white">
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Minimal Contextual Strip */}
        <div className="px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isSidebarOpen && (
              <button
                type="button"
                onClick={onOpenSidebar}
                aria-label="Open sidebar"
                title="Open sidebar"
                className="p-2 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 rounded-lg transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Open sidebar"
              className="md:hidden p-2 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 rounded-lg transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-zinc-500 truncate">
                <span className="font-semibold text-zinc-900 truncate">
                  {model.name}
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{modeSummary}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Welcome Centerpiece vs Active Chat */}
        {messages.length === 0 ? (
          <div className="flex-1 overflow-y-auto px-6 py-8 flex flex-col items-center justify-center">
            <div className="w-full max-w-3xl mx-auto space-y-8">
              <div className="space-y-3 text-center flex flex-col items-center">
                <RafayLogo size={52} />
                <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-950 text-balance">
                  Hello, I&apos;m {model.name}
                </h1>
                <p className="text-sm text-zinc-500 max-w-lg leading-relaxed">
                  {model.description}
                </p>
              </div>

              {promptBox}

              {model.starterPrompts.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-3xl mx-auto">
                  {model.starterPrompts.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      className="text-left px-4 py-3.5 bg-zinc-50/80 hover:bg-zinc-100 border border-zinc-200/80 rounded-2xl transition-colors duration-150"
                    >
                      <p className="text-xs sm:text-sm text-zinc-700 leading-snug">
                        {prompt}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-4">
              <div className="max-w-3xl mx-auto space-y-7 pb-6">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const formattedJson =
                    !isUser && model.responseFormat === 'json' && msg.text
                      ? tryFormatJson(msg.text)
                      : null;

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-2xl bg-zinc-100 border border-zinc-200/70 rounded-3xl px-5 py-3.5 text-sm text-zinc-900 space-y-2.5">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {msg.attachments.map((att) =>
                                att.previewUrl ? (
                                  <img
                                    key={att.id}
                                    src={att.previewUrl}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="max-h-48 rounded-xl border border-zinc-200 object-cover"
                                  />
                                ) : (
                                  <div
                                    key={att.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-700"
                                  >
                                    <FileText className="w-3.5 h-3.5 text-zinc-400" />
                                    <span className="truncate max-w-[180px]">
                                      {att.name}
                                    </span>
                                  </div>
                                )
                              )}
                            </div>
                          )}
                          {msg.text && (
                            <p className="whitespace-pre-wrap leading-relaxed">
                              {msg.text}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className="flex items-start gap-3.5">
                      <div className="shrink-0 mt-0.5">
                        <RafayLogo size={26} />
                      </div>

                      <div className="flex-1 min-w-0 space-y-2.5">
                        <div className="text-xs font-semibold text-zinc-900">
                          {model.name}
                        </div>

                        {msg.isError ? (
                          <div className="flex items-start gap-2.5 p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-2xl">
                            <AlertCircle
                              className="w-4 h-4 shrink-0 mt-0.5 text-red-600"
                              aria-hidden="true"
                            />
                            <span>{msg.text}</span>
                          </div>
                        ) : !msg.text &&
                          !msg.generatedImage &&
                          !msg.generatedVideo &&
                          isStreaming ? (
                          <div className="py-1 text-xs text-zinc-500">
                            {activeGenerationKind === 'video'
                              ? 'Creating video...'
                              : activeGenerationKind === 'image'
                              ? 'Creating image...'
                              : 'Thinking...'}
                          </div>
                        ) : msg.generatedVideo ? (
                          <div className="space-y-3">
                            <VideoPlayerCard
                              video={msg.generatedVideo}
                              compact
                            />
                            {msg.text && (
                              <p className="text-sm text-zinc-700 leading-relaxed">
                                {msg.text}
                              </p>
                            )}
                          </div>
                        ) : msg.generatedImage ? (
                          <div className="space-y-3">
                            <div className="max-w-md border border-zinc-200 rounded-2xl overflow-hidden bg-zinc-50">
                              <div className="relative bg-white flex items-center justify-center">
                                {msg.generatedImage.baseImageUrl ? (
                                  <div className="relative inline-block max-h-96">
                                    <img
                                      src={msg.generatedImage.baseImageUrl}
                                      alt={msg.generatedImage.title}
                                      referrerPolicy="no-referrer"
                                      style={{
                                        filter: formatCssFilter(
                                          msg.generatedImage.imageFilter
                                        ),
                                      }}
                                      className="max-h-96 w-auto object-contain block"
                                    />
                                    <img
                                      src={svgToDataUrl(msg.generatedImage.svg)}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                                    />
                                  </div>
                                ) : (
                                  <img
                                    src={svgToDataUrl(msg.generatedImage.svg)}
                                    alt={msg.generatedImage.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full max-h-96 object-contain bg-white"
                                  />
                                )}
                              </div>
                              <div className="px-4 py-3 border-t border-zinc-200 flex items-center justify-between gap-3 bg-white">
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-zinc-950 truncate">
                                    {msg.generatedImage.title}
                                  </div>
                                  <div className="text-[11px] text-zinc-500">
                                    {msg.generatedImage.baseImageUrl
                                      ? 'Edited Photo'
                                      : msg.generatedImage.style}{' '}
                                    · {msg.generatedImage.aspectRatio}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      downloadPngFile(
                                        msg.generatedImage!.svg,
                                        msg.generatedImage!.aspectRatio,
                                        msg.generatedImage!.title,
                                        msg.generatedImage!.baseImageUrl,
                                        msg.generatedImage!.imageFilter
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-md transition-colors"
                                  >
                                    <Download className="w-3 h-3" />
                                    PNG
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      downloadSvgFile(
                                        msg.generatedImage!.svg,
                                        msg.generatedImage!.title
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-md transition-colors"
                                  >
                                    <Download className="w-3 h-3" />
                                    SVG
                                  </button>
                                </div>
                              </div>
                            </div>
                            {msg.text && (
                              <p className="text-sm text-zinc-700 leading-relaxed">
                                {msg.text}
                              </p>
                            )}
                          </div>
                        ) : formattedJson ? (
                          <pre className="font-mono text-xs bg-zinc-950 text-zinc-100 p-4 rounded-2xl overflow-x-auto leading-relaxed">
                            <code>{formattedJson}</code>
                          </pre>
                        ) : (
                          <div className="prose-foundry">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {msg.text}
                            </ReactMarkdown>
                          </div>
                        )}

                        {msg.groundingSources &&
                          msg.groundingSources.length > 0 && (
                            <div className="pt-2 border-t border-zinc-200 space-y-1.5">
                              <p className="text-xs font-medium text-zinc-500">
                                Sources
                              </p>
                              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                                {msg.groundingSources.map((src, i) => (
                                  <a
                                    key={i}
                                    href={src.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline max-w-xs truncate"
                                  >
                                    <span className="truncate">{src.title}</span>
                                    <ExternalLink
                                      className="w-3 h-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}

                        {msg.text && !msg.isError && (
                          <div className="flex items-center justify-between pt-1 text-xs text-zinc-400 gap-3">
                            <div className="font-mono tabular-nums flex flex-wrap items-center gap-2">
                              {msg.usage?.latencyMs && (
                                <span>{formatLatency(msg.usage.latencyMs)}</span>
                              )}
                              {msg.usage?.totalTokens && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{msg.usage.totalTokens} tokens</span>
                                </>
                              )}
                              {msg.usage?.notice && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-sans text-zinc-500">
                                    {msg.usage.notice}
                                  </span>
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.text)}
                              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900 transition-colors"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
            </div>

            <div className="px-6 py-4 bg-white shrink-0">{promptBox}</div>
          </>
        )}
      </div>
    </div>
  );
}
