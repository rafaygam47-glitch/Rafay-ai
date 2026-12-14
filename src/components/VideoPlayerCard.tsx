import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Pause, Play, RotateCcw } from 'lucide-react';
import type { GeneratedVideoData } from '../types/model';
import {
  exportVideoToWebm,
  getVideoDimensions,
  preloadVideoAssets,
  renderVideoFrameToCanvas,
  type LoadedVideoAssets,
} from '../utils/videoExport';

interface VideoPlayerCardProps {
  video: GeneratedVideoData;
  compact?: boolean;
  onError?: (message: string) => void;
}

function formatSeconds(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function VideoPlayerCard({
  video,
  compact = false,
  onError,
}: VideoPlayerCardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const assetsRef = useRef<LoadedVideoAssets>({ baseImages: [], layerImages: [] });
  const [isLoaded, setIsLoaded] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentSec, setCurrentSec] = useState(0);
  const [exportPct, setExportPct] = useState<number | null>(null);

  const durationSec = Math.max(1, video.durationSec || 5);
  const { w, h } = getVideoDimensions(video.aspectRatio);

  useEffect(() => {
    let active = true;
    setIsLoaded(false);
    preloadVideoAssets(video).then((assets) => {
      if (!active) return;
      assetsRef.current = assets;
      setIsLoaded(true);
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        renderVideoFrameToCanvas(ctx, video, assets, 0, w, h);
      }
    });
    return () => {
      active = false;
    };
  }, [video, w, h]);

  useEffect(() => {
    if (!isLoaded) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    renderVideoFrameToCanvas(ctx, video, assetsRef.current, currentSec, w, h);
  }, [isLoaded, currentSec, video, w, h]);

  useEffect(() => {
    if (!isLoaded || !isPlaying) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setCurrentSec((prev) => {
        const next = prev + dt;
        return next >= durationSec ? 0 : next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isLoaded, isPlaying, durationSec]);

  const handleDownloadWebm = async () => {
    if (exportPct !== null) return;
    try {
      setExportPct(0);
      await exportVideoToWebm(video, (pct) => setExportPct(pct));
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : 'Unable to export WebM video.'
      );
    } finally {
      setExportPct(null);
    }
  };

  return (
    <div
      className={`${
        compact ? 'max-w-lg' : 'w-full'
      } border border-zinc-200 rounded-2xl overflow-hidden bg-white`}
    >
      <div className="relative bg-zinc-950 flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={w}
          height={h}
          onClick={() => setIsPlaying((p) => !p)}
          className="w-full max-h-96 object-contain cursor-pointer block"
        />
        {!isLoaded && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/80 text-xs text-zinc-300 gap-2">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Preparing video frames...</span>
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-zinc-200 space-y-2.5 bg-white">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            aria-label={isPlaying ? 'Pause video' : 'Play video'}
            className="p-1.5 text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-md transition-colors shrink-0"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setCurrentSec(0);
              setIsPlaying(true);
            }}
            aria-label="Restart video"
            className="p-1.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 rounded-md transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={durationSec}
            step={0.05}
            value={currentSec}
            aria-label="Video timeline"
            onChange={(e) => {
              setIsPlaying(false);
              setCurrentSec(Number(e.target.value));
            }}
            className="flex-1 accent-blue-600 cursor-pointer h-1.5"
          />

          <span className="text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
            {formatSeconds(currentSec)} / {formatSeconds(durationSec)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-zinc-950 truncate">
              {video.title}
            </div>
            <div className="text-[11px] text-zinc-500">
              {video.style} · {video.aspectRatio} · {durationSec}s
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadWebm}
            disabled={exportPct !== null || !isLoaded}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {exportPct !== null ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                <span>Saving {exportPct}%</span>
              </>
            ) : (
              <>
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>WebM</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
