import { useRef, useState } from 'react';
import {
  Video as VideoIcon,
  Loader2,
  Trash2,
  AlertCircle,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { GeneratedVideoBaseFrame, GeneratedVideoItem } from '../types/model';
import { readResizedImageFile } from '../utils/imageExport';
import { VideoPlayerCard } from './VideoPlayerCard';

interface VideosViewProps {
  videos: GeneratedVideoItem[];
  onAddVideo: (item: GeneratedVideoItem) => void;
  onDeleteVideo: (id: string) => void;
}

interface UploadedVideoImage {
  id: string;
  name: string;
  mimeType: string;
  data: string;
  dataUrl: string;
}

const ASPECT_RATIOS: Array<{
  value: '16:9' | '1:1' | '9:16' | '4:3';
  label: string;
}> = [
  { value: '16:9', label: '16:9 Wide' },
  { value: '1:1', label: '1:1 Square' },
  { value: '9:16', label: '9:16 Portrait' },
  { value: '4:3', label: '4:3 Classic' },
];

const DURATIONS = [4, 6, 8];

const STYLES = [
  'Cinematic Motion',
  '2D Animation',
  'Editorial Title Sequence',
  'Abstract Loop',
];

const SAMPLE_PROMPTS = [
  'A spacecraft lifting off from a desert launchpad into a star-filled twilight sky with glowing exhaust',
  'Golden hour sunlight drifting across layered alpine mountains and a calm reflecting lake',
  'A futuristic neon-lit electric train gliding across a coastal bridge under light rain',
  'Floating autumn leaves drifting gently over a quiet Japanese wooden bridge and koi pond',
];

export function VideosView({
  videos,
  onAddVideo,
  onDeleteVideo,
}: VideosViewProps) {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '1:1' | '9:16' | '4:3'>('16:9');
  const [style, setStyle] = useState<string>('Cinematic Motion');
  const [durationSec, setDurationSec] = useState<number>(6);
  const [uploadedImages, setUploadedImages] = useState<UploadedVideoImage[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const addImageFiles = async (files: FileList | File[]) => {
    setError(null);
    const imageFiles = Array.from(files).filter((f) =>
      f.type.startsWith('image/')
    );
    if (imageFiles.length === 0) {
      setError('Please select image files (PNG, JPG, WebP).');
      return;
    }

    const availableSlots = Math.max(0, 4 - uploadedImages.length);
    if (availableSlots === 0) {
      setError('You can upload up to 4 images per video.');
      return;
    }

    const nextItems: UploadedVideoImage[] = [];
    for (const file of imageFiles.slice(0, availableSlots)) {
      try {
        const resized = await readResizedImageFile(file, 960);
        nextItems.push({
          id: `vimg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: resized.mimeType,
          data: resized.data,
          dataUrl: resized.dataUrl,
        });
      } catch {
        setError(`Failed to process ${file.name}.`);
      }
    }

    if (nextItems.length > 0) {
      setUploadedImages((prev) => [...prev, ...nextItems].slice(0, 4));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await addImageFiles(e.target.files);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await addImageFiles(e.dataTransfer.files);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items || []);
    const pastedImages = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null);
    if (pastedImages.length > 0) {
      e.preventDefault();
      await addImageFiles(pastedImages);
    }
  };

  const handleGenerate = async (e?: React.FormEvent, overridePrompt?: string) => {
    e?.preventDefault();
    const targetPrompt = (overridePrompt ?? prompt).trim();
    const activeImages = overridePrompt ? [] : uploadedImages;
    if ((targetPrompt.length < 2 && activeImages.length === 0) || isGenerating) {
      return;
    }

    setIsGenerating(true);
    setError(null);

    try {
      const res = await fetch('/api/model/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: targetPrompt,
          aspectRatio,
          style,
          durationSec,
          referenceImages: activeImages.map((img) => ({
            mimeType: img.mimeType,
            data: img.data,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Video generation failed.');
      }

      const hydratedBaseFrames: GeneratedVideoBaseFrame[] = Array.isArray(
        data.baseFrames
      )
        ? data.baseFrames.map((bf: GeneratedVideoBaseFrame) => ({
            ...bf,
            imageUrl: activeImages[bf.imageIndex]?.dataUrl,
          }))
        : [];

      const item: GeneratedVideoItem = {
        id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: data.title || 'Generated Video',
        summary: data.summary || '',
        aspectRatio: data.aspectRatio || aspectRatio,
        style: data.style || style,
        durationSec: data.durationSec || durationSec,
        particleEffect: data.particleEffect || 'none',
        baseFrames: hydratedBaseFrames,
        layers: data.layers || [],
        captions: data.captions || [],
        prompt:
          targetPrompt ||
          `Animated video from ${activeImages.length} uploaded image${
            activeImages.length > 1 ? 's' : ''
          }`,
        createdAt: new Date().toISOString(),
      };
      onAddVideo(item);
      if (!overridePrompt) setPrompt('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate video.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-zinc-200">
          <div>
            <h1 className="text-xl font-semibold text-zinc-950">
              Rafay AI Videos
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              Describe a scene or upload photos to animate them with smooth camera motion, particle effects, captions, and WebM video export.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-zinc-400 shrink-0">
            {videos.length} generated
          </span>
        </div>

        <form
          onSubmit={(e) => handleGenerate(e)}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`border rounded-2xl p-5 space-y-4 transition-colors ${
            isDragging
              ? 'bg-blue-50/50 border-blue-500'
              : 'bg-zinc-50 border-zinc-200'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Easy Image Dropzone / Upload Bar */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isGenerating}
                className="flex-1 flex items-center justify-center gap-2.5 px-4 py-3 bg-white hover:bg-zinc-100/70 border border-dashed border-zinc-300 hover:border-blue-500 rounded-xl text-xs font-medium text-zinc-700 transition-colors"
              >
                <Upload className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                <span>
                  Click to upload images, drag &amp; drop, or paste (up to 4 photos)
                </span>
              </button>

              {uploadedImages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUploadedImages([])}
                  className="px-3 py-3 text-xs font-medium text-zinc-500 hover:text-zinc-900 bg-white border border-zinc-200 rounded-xl transition-colors whitespace-nowrap shrink-0"
                >
                  Clear ({uploadedImages.length})
                </button>
              )}
            </div>

            {uploadedImages.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {uploadedImages.map((img, idx) => (
                  <div
                    key={img.id}
                    className="relative group bg-white border border-zinc-200 rounded-xl overflow-hidden"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-24 object-cover block"
                    />
                    <div className="px-2 py-1.5 flex items-center justify-between gap-1.5 text-[11px] text-zinc-600">
                      <span className="font-mono tabular-nums truncate">
                        {idx + 1}. {img.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setUploadedImages((prev) =>
                            prev.filter((item) => item.id !== img.id)
                          )
                        }
                        aria-label={`Remove ${img.name}`}
                        className="p-0.5 text-zinc-400 hover:text-red-600 rounded shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vid-prompt-input"
              className="block text-xs font-medium text-zinc-700"
            >
              {uploadedImages.length > 0
                ? 'Describe how to animate your uploaded image(s) (optional)'
                : 'Describe the video scene and motion'}
            </label>
            <textarea
              id="vid-prompt-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={handlePaste}
              placeholder={
                uploadedImages.length > 0
                  ? 'e.g. Gentle zoom in with drifting clouds, golden sunlight, and floating sparkles...'
                  : 'e.g. A rocket rising through twilight clouds into orbit with glowing stars...'
              }
              className="w-full p-3.5 text-sm bg-white border border-zinc-200 rounded-xl text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-zinc-200/70 rounded-lg">
                {ASPECT_RATIOS.map((ar) => (
                  <button
                    key={ar.value}
                    type="button"
                    onClick={() => setAspectRatio(ar.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      aspectRatio === ar.value
                        ? 'bg-white text-zinc-950 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-950'
                    }`}
                  >
                    {ar.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-1 bg-zinc-200/70 rounded-lg">
                {DURATIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDurationSec(sec)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                      durationSec === sec
                        ? 'bg-white text-zinc-950 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-950'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>

              <select
                aria-label="Video motion style"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:border-blue-600"
              >
                {STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={
                isGenerating ||
                (prompt.trim().length < 2 && uploadedImages.length === 0)
              }
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Generating Video...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  {uploadedImages.length > 0
                    ? 'Animate into Video'
                    : 'Generate Video'}
                </>
              )}
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </form>

        {videos.length === 0 ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-500">
              <VideoIcon className="w-4 h-4" aria-hidden="true" />
              <span>Try a sample video prompt</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    setPrompt(sample);
                    handleGenerate(undefined, sample);
                  }}
                  className="text-left p-4 bg-zinc-50 hover:bg-white border border-zinc-200 hover:border-zinc-300 rounded-xl transition-colors text-xs sm:text-sm text-zinc-700 hover:text-zinc-950"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {videos.map((item) => (
              <div key={item.id} className="space-y-2">
                <VideoPlayerCard video={item} onError={setError} />
                <div className="flex items-center justify-between gap-2 px-1">
                  <p className="text-xs text-zinc-600 line-clamp-1">
                    {item.prompt}
                  </p>
                  <button
                    type="button"
                    onClick={() => onDeleteVideo(item.id)}
                    aria-label={`Delete ${item.title}`}
                    className="p-1 text-zinc-400 hover:text-red-600 rounded transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
