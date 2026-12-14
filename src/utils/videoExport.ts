import type { GeneratedVideoData } from '../types/model';
import { formatCssFilter, svgToDataUrl } from './imageExport';

export interface LoadedVideoAssets {
  baseImages: Array<HTMLImageElement | null>;
  layerImages: Array<HTMLImageElement | null>;
}

export function getVideoDimensions(aspectRatio: string): { w: number; h: number } {
  switch (aspectRatio) {
    case '1:1':
      return { w: 720, h: 720 };
    case '9:16':
      return { w: 540, h: 960 };
    case '4:3':
      return { w: 800, h: 600 };
    case '16:9':
    default:
      return { w: 960, h: 540 };
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function preloadVideoAssets(
  video: GeneratedVideoData
): Promise<LoadedVideoAssets> {
  const baseFrames = video.baseFrames ?? [];
  const [baseImages, layerImages] = await Promise.all([
    Promise.all(
      baseFrames.map((frame) =>
        frame.imageUrl ? loadImg(frame.imageUrl) : Promise.resolve(null)
      )
    ),
    Promise.all(video.layers.map((layer) => loadImg(svgToDataUrl(layer.svg)))),
  ]);
  return { baseImages, layerImages };
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  effect: GeneratedVideoData['particleEffect'],
  w: number,
  h: number,
  currentSec: number,
  durationSec: number
) {
  if (!effect || effect === 'none') return;
  const count = effect === 'rain' ? 70 : 42;
  const norm = currentSec / Math.max(1, durationSec);

  ctx.save();
  for (let i = 0; i < count; i++) {
    const rx = pseudoRandom(i * 3 + 1);
    const ry = pseudoRandom(i * 3 + 2);
    const rs = pseudoRandom(i * 3 + 3);

    if (effect === 'stars') {
      const x = rx * w;
      const y = ry * h * 0.65;
      const alpha = 0.25 + 0.75 * Math.abs(Math.sin((norm * 4 + rs) * Math.PI));
      const r = 1 + rs * 2;
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === 'sparkles') {
      const x = ((rx + Math.sin(norm * Math.PI * 2 + i) * 0.03 + 1) % 1) * w;
      const y = ((ry - norm * (0.15 + rs * 0.25) + 1) % 1) * h;
      const alpha = 0.3 + 0.65 * Math.abs(Math.sin((norm * 6 + rs) * Math.PI));
      const r = 1.5 + rs * 2.5;
      ctx.fillStyle = `rgba(255, 245, 200, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === 'embers') {
      const x = (rx + Math.sin(norm * 5 + i) * 0.04) * w;
      const y = ((ry - norm * (0.45 + rs * 0.45) + 2) % 1) * h;
      const alpha = 0.35 + 0.55 * (1 - y / h);
      ctx.fillStyle = `rgba(255, 148, 56, ${clamp(alpha, 0, 0.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, 1.5 + rs * 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === 'snow') {
      const x = (rx + Math.sin(norm * 3 + i) * 0.03) * w;
      const y = ((ry + norm * (0.35 + rs * 0.35)) % 1) * h;
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.45 + rs * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, 1.8 + rs * 2.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === 'rain') {
      const x = ((rx - norm * 0.15 + 1) % 1) * w;
      const y = ((ry + norm * (1.2 + rs * 0.6)) % 1) * h;
      ctx.strokeStyle = `rgba(210, 232, 255, ${(0.25 + rs * 0.35).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 4, y + 14 + rs * 10);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderVideoFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  video: GeneratedVideoData,
  assets: LoadedVideoAssets,
  currentSec: number,
  w: number,
  h: number
): void {
  const duration = Math.max(1, video.durationSec || 5);
  const progress = clamp(currentSec / duration, 0, 1);
  const eased = easeInOutCubic(progress);

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, w, h);

  // 1. Render any uploaded base image frames with Ken Burns motion + crossfades
  const baseFrames = video.baseFrames ?? [];
  baseFrames.forEach((frame, idx) => {
    const img = assets.baseImages[idx];
    if (!img) return;
    if (currentSec < frame.startSec || currentSec > frame.endSec) return;

    const segDur = Math.max(0.1, frame.endSec - frame.startSec);
    const localProgress = clamp((currentSec - frame.startSec) / segDur, 0, 1);
    const localEased = easeInOutCubic(localProgress);

    let fadeAlpha = lerp(frame.startOpacity ?? 1, frame.endOpacity ?? 1, localEased);
    if (baseFrames.length > 1) {
      const fadeWindow = Math.min(0.45, segDur * 0.25);
      if (idx > 0 && currentSec - frame.startSec < fadeWindow) {
        fadeAlpha *= (currentSec - frame.startSec) / fadeWindow;
      }
      if (idx < baseFrames.length - 1 && frame.endSec - currentSec < fadeWindow) {
        fadeAlpha *= (frame.endSec - currentSec) / fadeWindow;
      }
    }

    const tx = (lerp(frame.startX ?? 0, frame.endX ?? 0, localEased) / 100) * w;
    const ty = (lerp(frame.startY ?? 0, frame.endY ?? 0, localEased) / 100) * h;
    const scale = clamp(lerp(frame.startScale ?? 1.05, frame.endScale ?? 1.14, localEased), 0.5, 2.5);
    const rotateDeg = lerp(frame.startRotate ?? 0, frame.endRotate ?? 0, localEased);

    // Cover-fit image to canvas dimensions
    const iw = img.naturalWidth || w;
    const ih = img.naturalHeight || h;
    const coverScale = Math.max(w / iw, h / ih);
    const dw = iw * coverScale;
    const dh = ih * coverScale;

    ctx.save();
    ctx.globalAlpha = clamp(fadeAlpha, 0, 1);
    ctx.filter = formatCssFilter(frame.filter);
    ctx.translate(w / 2 + tx, h / 2 + ty);
    if (rotateDeg !== 0) {
      ctx.rotate((rotateDeg * Math.PI) / 180);
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  });

  // 2. Render animated vector layers (full scene or transparent overlays over baseFrames)
  video.layers.forEach((layer, idx) => {
    const img = assets.layerImages[idx];
    if (!img) return;

    const tx = (lerp(layer.startX ?? 0, layer.endX ?? 0, eased) / 100) * w;
    const baseTy = (lerp(layer.startY ?? 0, layer.endY ?? 0, eased) / 100) * h;
    const bobAmp = layer.bobAmplitude ?? 0;
    const bobSpd = layer.bobSpeed ?? 1;
    const bobOffset =
      bobAmp !== 0 ? Math.sin(progress * Math.PI * 2 * bobSpd) * bobAmp : 0;
    const ty = baseTy + bobOffset;

    const scale = clamp(lerp(layer.startScale ?? 1, layer.endScale ?? 1, eased), 0.25, 2.5);
    const rotateDeg = lerp(layer.startRotate ?? 0, layer.endRotate ?? 0, eased);
    const opacity = clamp(lerp(layer.startOpacity ?? 1, layer.endOpacity ?? 1, eased), 0, 1);

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(w / 2 + tx, h / 2 + ty);
    if (rotateDeg !== 0) {
      ctx.rotate((rotateDeg * Math.PI) / 180);
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  });

  drawParticles(ctx, video.particleEffect, w, h, currentSec, duration);

  const activeCaption = video.captions?.find(
    (cap) => currentSec >= cap.startSec && currentSec <= cap.endSec
  );

  if (activeCaption?.text?.trim()) {
    ctx.save();
    const grad = ctx.createLinearGradient(0, h * 0.72, 0, h);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.78)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);

    const fontSize = Math.max(15, Math.round(w * 0.025));
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 8;
    ctx.fillText(activeCaption.text.trim(), w / 2, h - Math.max(18, h * 0.045), w * 0.86);
    ctx.restore();
  }
}

export async function exportVideoToWebm(
  video: GeneratedVideoData,
  onProgress?: (pct: number) => void
): Promise<void> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording is not supported in this browser.');
  }

  const { w, h } = getVideoDimensions(video.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas video capture is not supported in this browser.');
  }

  const assets = await preloadVideoAssets(video);
  const fps = 30;
  const durationSec = clamp(video.durationSec || 5, 2, 12);
  const totalFrames = Math.round(durationSec * fps);

  const preferredMimes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType =
    preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Failed to encode WebM video.'));
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  recorder.start(100);

  for (let frame = 0; frame <= totalFrames; frame++) {
    const tSec = (frame / totalFrames) * durationSec;
    renderVideoFrameToCanvas(ctx, video, assets, tSec, w, h);
    onProgress?.(Math.round((frame / totalFrames) * 100));
    await new Promise((r) => setTimeout(r, 1000 / fps));
  }

  recorder.stop();
  const blob = await stopped;
  stream.getTracks().forEach((tr) => tr.stop());

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${
    video.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'rafay-ai-video'
  }.webm`;
  a.click();
  URL.revokeObjectURL(url);
}
