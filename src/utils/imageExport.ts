import type { ImageFilterConfig } from '../types/model';

export function svgToDataUrl(svg: string): string {
  const encoded = encodeURIComponent(svg)
    .replace(/'/g, '%27')
    .replace(/"/g, '%22');
  return `data:image/svg+xml;charset=utf-8,${encoded}`;
}

export function formatCssFilter(filter?: ImageFilterConfig): string {
  if (!filter) return 'none';
  const parts: string[] = [];
  if (typeof filter.brightness === 'number' && filter.brightness !== 1) {
    parts.push(`brightness(${filter.brightness})`);
  }
  if (typeof filter.contrast === 'number' && filter.contrast !== 1) {
    parts.push(`contrast(${filter.contrast})`);
  }
  if (typeof filter.saturate === 'number' && filter.saturate !== 1) {
    parts.push(`saturate(${filter.saturate})`);
  }
  if (typeof filter.sepia === 'number' && filter.sepia > 0) {
    parts.push(`sepia(${filter.sepia})`);
  }
  if (typeof filter.hueRotate === 'number' && filter.hueRotate !== 0) {
    parts.push(`hue-rotate(${filter.hueRotate}deg)`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export async function readResizedImageFile(
  file: File,
  maxDim = 1024
): Promise<{
  mimeType: string;
  data: string;
  dataUrl: string;
  width: number;
  height: number;
}> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Unsupported image format.'));
    img.src = rawDataUrl;
  });

  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 512) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const commaIdx = rawDataUrl.indexOf(',');
    return {
      mimeType: file.type || 'image/png',
      data: commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl,
      dataUrl: rawDataUrl,
      width,
      height,
    };
  }

  ctx.drawImage(img, 0, 0, width, height);
  const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const outDataUrl = canvas.toDataURL(outMime, 0.88);
  const commaIdx = outDataUrl.indexOf(',');
  return {
    mimeType: outMime,
    data: commaIdx >= 0 ? outDataUrl.slice(commaIdx + 1) : outDataUrl,
    dataUrl: outDataUrl,
    width,
    height,
  };
}

export function downloadSvgFile(svg: string, filenameBase: string): void {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenameBase.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'rafay-ai-image'}.svg`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadPngFile(
  svg: string,
  aspectRatio: string,
  filenameBase: string,
  baseImageUrl?: string,
  imageFilter?: ImageFilterConfig
): Promise<void> {
  const dims: Record<string, { w: number; h: number }> = {
    '1:1': { w: 1024, h: 1024 },
    '16:9': { w: 1280, h: 720 },
    '4:3': { w: 1024, h: 768 },
    '9:16': { w: 720, h: 1280 },
  };
  let { w, h } = dims[aspectRatio] ?? dims['1:1'];

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image layer.'));
      img.src = src;
    });

  let baseImg: HTMLImageElement | null = null;
  if (baseImageUrl) {
    baseImg = await loadImg(baseImageUrl);
    if (baseImg.naturalWidth > 0 && baseImg.naturalHeight > 0) {
      w = baseImg.naturalWidth;
      h = baseImg.naturalHeight;
    }
  }

  const overlayImg = await loadImg(svgToDataUrl(svg));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable.');

  if (baseImg) {
    ctx.save();
    ctx.filter = formatCssFilter(imageFilter);
    ctx.drawImage(baseImg, 0, 0, w, h);
    ctx.restore();
  }

  ctx.drawImage(overlayImg, 0, 0, w, h);

  const pngUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = pngUrl;
  a.download = `${filenameBase.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'rafay-ai-image'}.png`;
  a.click();
}
