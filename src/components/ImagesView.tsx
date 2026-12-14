import { useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Download,
  Loader2,
  Trash2,
  AlertCircle,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { GeneratedImageItem } from '../types/model';
import {
  downloadPngFile,
  downloadSvgFile,
  formatCssFilter,
  readResizedImageFile,
  svgToDataUrl,
} from '../utils/imageExport';

interface ImagesViewProps {
  images: GeneratedImageItem[];
  onAddImage: (item: GeneratedImageItem) => void;
  onDeleteImage: (id: string) => void;
}

const ASPECT_RATIOS: Array<{
  value: '1:1' | '16:9' | '4:3' | '9:16';
  label: string;
}> = [
  { value: '1:1', label: '1:1 Square' },
  { value: '16:9', label: '16:9 Wide' },
  { value: '4:3', label: '4:3 Landscape' },
  { value: '9:16', label: '9:16 Portrait' },
];

const STYLES = [
  'Detailed Illustration',
  'Minimalist Vector',
  'Geometric Logo',
  'Technical Diagram',
  'Editorial Poster',
];

const SAMPLE_PROMPTS = [
  'A serene alpine mountain cabin at golden hour with warm glowing windows and pine forest reflections on a calm lake',
  'A minimalist geometric emblem of a falcon in cobalt blue and slate ink on a crisp white backdrop',
  'Isometric architectural cutaway of a modern solar-powered research greenhouse',
  'Futuristic orbital space station silhouetted against a deep indigo nebula and crescent moon',
];

export function ImagesView({
  images,
  onAddImage,
  onDeleteImage,
}: ImagesViewProps) {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '4:3' | '9:16'>('1:1');
  const [style, setStyle] = useState<string>('Detailed Illustration');
  const [editMode, setEditMode] = useState<'auto' | 'overlay' | 'restyle'>('auto');
  const [referenceImage, setReferenceImage] = useState<{
    name: string;
    mimeType: string;
    data: string;
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please select an image file (PNG, JPG, WebP, etc.).');
      return;
    }
    try {
      const resized = await readResizedImageFile(file, 1024);
      setReferenceImage({
        name: file.name,
        ...resized,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load the selected image.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleGenerate = async (e?: React.FormEvent, overridePrompt?: string) => {
    e?.preventDefault();
    const targetPrompt = (overridePrompt ?? prompt).trim();
    if (targetPrompt.length < 2 || isGenerating) return;

    setIsGenerating(true);
    setError(null);

    try {
      const activeRef = overridePrompt ? null : referenceImage;
      const res = await fetch('/api/model/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: targetPrompt,
          aspectRatio,
          style,
          ...(activeRef
            ? {
                referenceImage: {
                  mimeType: activeRef.mimeType,
                  data: activeRef.data,
                },
                editMode,
                imageWidth: activeRef.width,
                imageHeight: activeRef.height,
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Image generation failed.');
      }

      const item: GeneratedImageItem = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: data.title || 'Generated Artwork',
        svg: data.svg,
        aspectRatio: data.aspectRatio || aspectRatio,
        style: data.style || style,
        baseImageUrl:
          data.preserveBaseImage && activeRef ? activeRef.dataUrl : undefined,
        imageFilter: data.preserveBaseImage ? data.imageFilter : undefined,
        prompt: targetPrompt,
        createdAt: new Date().toISOString(),
      };
      onAddImage(item);
      if (!overridePrompt) setPrompt('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate image.'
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
              Rafay AI Images
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              Create new images or upload an existing photo to edit, restyle, add overlays, and export in PNG or SVG.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-zinc-400 shrink-0">
            {images.length} generated
          </span>
        </div>

        {/* Prompt & Upload Composer */}
        <form
          onSubmit={(e) => handleGenerate(e)}
          className="bg-zinc-50 border border-zinc-200 rounded-2xl p-5 space-y-4"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {referenceImage && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-white border border-zinc-200 rounded-xl">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={referenceImage.dataUrl}
                  alt={referenceImage.name}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-lg object-cover border border-zinc-200 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 truncate">
                    {referenceImage.name}
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    {referenceImage.width} × {referenceImage.height}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div
                  className="inline-flex items-center p-0.5 bg-zinc-100 rounded-lg"
                  role="group"
                  aria-label="Image edit mode"
                >
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'overlay', label: 'Edit Photo' },
                      { id: 'restyle', label: 'Redraw' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setEditMode(mode.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        editMode === mode.id
                          ? 'bg-white text-zinc-950 shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-950'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setReferenceImage(null)}
                  aria-label="Remove uploaded image"
                  className="p-1.5 text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 rounded-lg transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="img-prompt-input"
              className="block text-xs font-medium text-zinc-700"
            >
              {referenceImage
                ? 'Describe how you want to edit this image'
                : 'Describe the image you want to create'}
            </label>
            <textarea
              id="img-prompt-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                referenceImage
                  ? 'e.g. Add sunglasses and a golden sunset glow, or turn this into a minimalist vector poster...'
                  : 'e.g. A sleek architectural cabin overlooking a misty fjord at sunrise...'
              }
              className="w-full p-3.5 text-sm bg-white border border-zinc-200 rounded-xl text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isGenerating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-100 border border-zinc-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                {referenceImage ? 'Change Image' : 'Upload Image to Edit'}
              </button>

              {!referenceImage && (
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
              )}

              <select
                aria-label="Artwork style"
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
              disabled={isGenerating || prompt.trim().length < 2}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  {referenceImage ? 'Editing Image...' : 'Generating Image...'}
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  {referenceImage ? 'Edit Image' : 'Generate Image'}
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

        {/* Empty State / Sample Prompts */}
        {images.length === 0 ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-500">
              <ImageIcon className="w-4 h-4" aria-hidden="true" />
              <span>Try a sample prompt</span>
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
            {images.map((item) => (
              <div
                key={item.id}
                className="border border-zinc-200 rounded-2xl overflow-hidden bg-white flex flex-col"
              >
                <div className="bg-zinc-100 border-b border-zinc-200 flex items-center justify-center p-3">
                  <div className="relative w-full flex items-center justify-center rounded-lg overflow-hidden bg-white">
                    {item.baseImageUrl ? (
                      <div className="relative inline-block max-h-80">
                        <img
                          src={item.baseImageUrl}
                          alt={item.prompt}
                          referrerPolicy="no-referrer"
                          style={{ filter: formatCssFilter(item.imageFilter) }}
                          className="max-h-80 w-auto object-contain block"
                        />
                        <img
                          src={svgToDataUrl(item.svg)}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                        />
                      </div>
                    ) : (
                      <img
                        src={svgToDataUrl(item.svg)}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        className="max-h-80 w-full object-contain bg-white"
                      />
                    )}
                  </div>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs text-zinc-500">
                      {item.baseImageUrl ? 'Edited Photo' : item.style} ·{' '}
                      {item.aspectRatio}
                    </div>
                    <h2 className="text-sm font-semibold text-zinc-950">
                      {item.title}
                    </h2>
                    <p className="text-xs text-zinc-600 line-clamp-2">
                      {item.prompt}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-zinc-200/80 gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          downloadPngFile(
                            item.svg,
                            item.aspectRatio,
                            item.title,
                            item.baseImageUrl,
                            item.imageFilter
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        PNG
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSvgFile(item.svg, item.title)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        SVG
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteImage(item.id)}
                      aria-label={`Delete ${item.title}`}
                      className="p-1.5 text-zinc-400 hover:text-red-600 rounded transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
