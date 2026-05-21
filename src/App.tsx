import {
  Download,
  Film,
  ImagePlus,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  Upload,
  Volume2,
  VolumeX,
  ZoomIn
} from 'lucide-react';
import { ChangeEvent, DragEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

type PatternId =
  | 'fine-lines'
  | 'micro-lines'
  | 'wide-lines'
  | 'lens-lines'
  | 'diagonal'
  | 'cross'
  | 'dots'
  | 'dot-moire'
  | 'rings'
  | 'checker'
  | 'wave'
  | 'fan'
  | 'spiral'
  | 'mesh'
  | 'barcode'
  | 'diamonds'
  | 'halftone'
  | 'radar'
  | 'fabric'
  | 'ripples'
  | 'stair'
  | 'cells'
  | 'custom';

type Preset = {
  id: PatternId;
  label: string;
};

type SourceMode = 'image' | 'video' | null;
type BlendMode = 'multiply' | 'difference' | 'screen';
type ExportScale = 0.5 | 1 | 2 | 4;
type VideoExportSize = 720 | 1080 | 1440;
type PatternTarget = 'camera' | 'screen';

type RenderOptions = {
  exportScale?: number;
  mediaOverride?: HTMLVideoElement;
  forcePhase?: number;
  outputWidth?: number;
  outputHeight?: number;
  maxLongEdge?: number;
  maxInterferenceEdge?: number;
  draftPreview?: boolean;
};

type SourceDimensions = {
  width: number;
  height: number;
};

type SourceOffset = {
  x: number;
  y: number;
};

type PanState = {
  pointerId: number;
  startX: number;
  startY: number;
  baseX: number;
  baseY: number;
  maxX: number;
  maxY: number;
};

const PRESETS: Preset[] = [
  { id: 'fine-lines', label: 'fine lines' },
  { id: 'micro-lines', label: 'micro lines' },
  { id: 'wide-lines', label: 'wide lines' },
  { id: 'lens-lines', label: 'lens lines' },
  { id: 'diagonal', label: 'diagonal' },
  { id: 'cross', label: 'grid' },
  { id: 'dots', label: 'dots' },
  { id: 'dot-moire', label: 'dot moire' },
  { id: 'rings', label: 'rings' },
  { id: 'checker', label: 'checker' },
  { id: 'wave', label: 'wave' },
  { id: 'fan', label: 'burst' },
  { id: 'spiral', label: 'spiral' },
  { id: 'mesh', label: 'mesh' },
  { id: 'barcode', label: 'barcode' },
  { id: 'diamonds', label: 'diamonds' },
  { id: 'halftone', label: 'halftone' },
  { id: 'radar', label: 'radar' },
  { id: 'fabric', label: 'fabric' },
  { id: 'ripples', label: 'ripples' },
  { id: 'stair', label: 'stair' },
  { id: 'cells', label: 'cells' }
];

const CANVAS_SIZE = 1200;
const MIN_EXPORT_SIZE = 2400;
const PREVIEW_LONG_EDGE = 300;
const PREVIEW_INTERFERENCE_EDGE = 180;
const DRAFT_PREVIEW_LONG_EDGE = 220;
const DRAFT_PREVIEW_INTERFERENCE_EDGE = 110;
const DENSITY_MIN = 85;
const DENSITY_MAX = 185;
const IMAGE_EXPORT_SCALES: ExportScale[] = [0.5, 1, 2, 4];

const BLEND_OPTIONS: { id: BlendMode; label: string; title: string }[] = [
  { id: 'multiply', label: 'mult', title: 'Multiply: darkens the pattern into the image' },
  { id: 'difference', label: 'diff', title: 'Difference: emphasizes interference between layers' },
  { id: 'screen', label: 'screen', title: 'Screen: blends the pattern with lighter tones' }
];

function patternLabel(id: PatternId) {
  return PRESETS.find((preset) => preset.id === id)?.label ?? 'kendin';
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function clampOffset(offset: SourceOffset) {
  return {
    x: clamp(offset.x, -1, 1),
    y: clamp(offset.y, -1, 1)
  };
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function pseudoRandom(seed: number) {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

function hexToRgb(hex: string) {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((part) => part + part)
          .join('')
      : normalized;
  const value = Number.parseInt(full, 16);
  if (Number.isNaN(value)) return { r: 255, g: 0, b: 58 };
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255
  };
}

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b]
    .map((channel) => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function complementColor(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHex(255 - r, 255 - g, 255 - b);
}

function applyRadialChromaticAberration(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strength: number,
  color: string,
  exportScale: number
) {
  if (strength <= 0) return;

  const image = ctx.getImageData(0, 0, width, height);
  const source = image.data;
  const output = new Uint8ClampedArray(source);
  const primary = hexToRgb(color);
  const secondary = hexToRgb(complementColor(color));
  const centerX = width / 2;
  const centerY = height / 2;
  const maxRadius = Math.hypot(centerX, centerY);
  const maxOffset = (strength / 100) * 8 * exportScale;

  const sample = (x: number, y: number, channel: number) => {
    const xx = clamp(Math.round(x), 0, width - 1);
    const yy = clamp(Math.round(y), 0, height - 1);
    return source[(yy * width + xx) * 4 + channel];
  };

  const lumaAt = (x: number, y: number) => {
    const r = sample(x, y, 0);
    const g = sample(x, y, 1);
    const b = sample(x, y, 2);
    return r * 0.299 + g * 0.587 + b * 0.114;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const dx = x - centerX;
      const dy = y - centerY;
      const distance = Math.hypot(dx, dy) / maxRadius;
      const radial = Math.pow(distance, 1.45);
      const unitX = dx === 0 && dy === 0 ? 0 : dx / Math.max(1, Math.hypot(dx, dy));
      const unitY = dx === 0 && dy === 0 ? 0 : dy / Math.max(1, Math.hypot(dx, dy));
      const wave = Math.sin(y * 0.021 + x * 0.007) * 0.22 * exportScale;
      const offset = maxOffset * (0.2 + radial * 0.8);
      const ax = unitX * offset + wave;
      const ay = unitY * offset * 0.65;
      const l0 = lumaAt(x, y);
      const l1 = lumaAt(x - ax, y - ay);
      const l2 = lumaAt(x + ax, y + ay);
      const edge = clamp((Math.abs(l1 - l2) + Math.abs(l0 - l1) * 0.45 + Math.abs(l0 - l2) * 0.45) / 120, 0, 1);
      const alpha = edge * (strength / 100) * 0.82;

      if (alpha <= 0.002) continue;

      const primaryLuma = l1 / 255;
      const secondaryLuma = l2 / 255;
      output[index] = clamp(
        source[index] * (1 - alpha * 0.28) + primary.r * primaryLuma * alpha + secondary.r * secondaryLuma * alpha * 0.55,
        0,
        255
      );
      output[index + 1] = clamp(
        source[index + 1] * (1 - alpha * 0.28) + primary.g * primaryLuma * alpha + secondary.g * secondaryLuma * alpha * 0.55,
        0,
        255
      );
      output[index + 2] = clamp(
        source[index + 2] * (1 - alpha * 0.28) + primary.b * primaryLuma * alpha + secondary.b * secondaryLuma * alpha * 0.55,
        0,
        255
      );
    }
  }

  ctx.putImageData(new ImageData(output, width, height), 0, 0);
}

function applyLensDistortion(ctx: CanvasRenderingContext2D, width: number, height: number, amount: number) {
  if (amount === 0) return;

  const source = ctx.getImageData(0, 0, width, height);
  const sourceData = source.data;
  const output = new Uint8ClampedArray(sourceData.length);
  const strength = (clamp(amount, -100, 100) / 100) * 0.34;
  const coverScale = strength > 0 ? 1 + strength * 2.08 : 1 + Math.abs(strength) * 0.62;
  const halfWidth = width / 2;
  const halfHeight = height / 2;

  for (let y = 0; y < height; y += 1) {
    const normalizedY = ((y + 0.5 - halfHeight) / halfHeight);
    for (let x = 0; x < width; x += 1) {
      const normalizedX = ((x + 0.5 - halfWidth) / halfWidth);
      const radiusSq = normalizedX * normalizedX + normalizedY * normalizedY;
      const radial = (1 + strength * radiusSq) / coverScale;
      const sourceX = clamp(Math.round((normalizedX * radial * 0.5 + 0.5) * (width - 1)), 0, width - 1);
      const sourceY = clamp(Math.round((normalizedY * radial * 0.5 + 0.5) * (height - 1)), 0, height - 1);
      const sourceIndex = (sourceY * width + sourceX) * 4;
      const targetIndex = (y * width + x) * 4;
      output[targetIndex] = sourceData[sourceIndex];
      output[targetIndex + 1] = sourceData[sourceIndex + 1];
      output[targetIndex + 2] = sourceData[sourceIndex + 2];
      output[targetIndex + 3] = sourceData[sourceIndex + 3];
    }
  }

  ctx.putImageData(new ImageData(output, width, height), 0, 0);
}

function applyToneControls(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  shadows: number,
  highlights: number,
  exposure: number
) {
  if (shadows === 0 && highlights === 0 && exposure === 0) return;

  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  const exposureFactor = Math.pow(2, exposure / 100);
  const shadowShift = (shadows / 100) * 82;
  const highlightShift = (highlights / 100) * 82;

  for (let index = 0; index < data.length; index += 4) {
    const luma = (data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114) / 255;
    const shadowMask = Math.pow(1 - luma, 1.18);
    const highlightMask = Math.pow(luma, 1.22);
    const shift = shadowShift * shadowMask + highlightShift * highlightMask;
    data[index] = clamp(data[index] * exposureFactor + shift, 0, 255);
    data[index + 1] = clamp(data[index + 1] * exposureFactor + shift, 0, 255);
    data[index + 2] = clamp(data[index + 2] * exposureFactor + shift, 0, 255);
  }

  ctx.putImageData(image, 0, 0);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: string) {
  return new Promise<void>((resolve, reject) => {
    const onSuccess = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Video ${eventName} failed`));
    };
    const cleanup = () => {
      video.removeEventListener(eventName, onSuccess);
      video.removeEventListener('error', onError);
    };
    video.addEventListener(eventName, onSuccess, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

async function seekVideo(video: HTMLVideoElement, time: number) {
  if (Math.abs(video.currentTime - time) < 0.04) return;
  video.currentTime = time;
  await waitForVideoEvent(video, 'seeked');
}

function readableTime(seconds: number) {
  if (!Number.isFinite(seconds)) return '0:00';
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = `${whole % 60}`.padStart(2, '0');
  return `${minutes}:${rest}`;
}

function fitWithinLongEdge(sourceWidth: number, sourceHeight: number, longEdge: number) {
  if (!sourceWidth || !sourceHeight) {
    return { width: longEdge, height: longEdge };
  }

  const aspect = sourceWidth / sourceHeight;
  if (aspect >= 1) {
    return {
      width: longEdge,
      height: Math.max(1, Math.round(longEdge / aspect))
    };
  }

  return {
    width: Math.max(1, Math.round(longEdge * aspect)),
    height: longEdge
  };
}

function patternSpacing(amount: number, dense = false) {
  const normalized = (clamp(amount, DENSITY_MIN, DENSITY_MAX) - DENSITY_MIN) / (DENSITY_MAX - DENSITY_MIN);
  const minSpacing = dense ? 0.72 : 0.96;
  const maxSpacing = dense ? 7.2 : 9.2;
  return maxSpacing - (maxSpacing - minSpacing) * Math.pow(normalized, 1.5);
}

function isDensePattern(id: PatternId) {
  return id === 'fine-lines' || id === 'micro-lines' || id === 'lens-lines' || id === 'dots' || id === 'dot-moire';
}

function drawCustomPattern(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  size: number,
  spacing: number,
  rotation: number,
  opacity: number,
  phase: number
) {
  const tile = document.createElement('canvas');
  const tileSize = Math.max(64, Math.round(spacing * 5));
  tile.width = tileSize;
  tile.height = tileSize;
  const tileCtx = tile.getContext('2d');
  if (!tileCtx) return;

  tileCtx.fillStyle = '#fff';
  tileCtx.fillRect(0, 0, tileSize, tileSize);
  tileCtx.filter = 'grayscale(1) contrast(1.7)';
  tileCtx.drawImage(img, 0, 0, tileSize, tileSize);
  tileCtx.filter = 'none';

  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;

  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(rotation);
  ctx.translate(-size / 2 + phase, -size / 2 + phase);
  ctx.globalAlpha = opacity;
  ctx.fillStyle = pattern;
  ctx.fillRect(-size, -size, size * 3, size * 3);
  ctx.restore();
}

function drawRollingBands(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opacity: number,
  phase: number,
  exportScale: number
) {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  const offset = ((phase * 0.002) % 1 + 1) % 1;
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(clamp(offset - 0.08, 0, 1), 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(clamp(offset, 0, 1), `rgba(0, 0, 0, ${0.12 * opacity})`);
  gradient.addColorStop(clamp(offset + 0.12, 0, 1), 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.save();
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = 0.08 * opacity;
  ctx.fillStyle = '#fff';
  for (let y = 0; y < height; y += 44 * exportScale) {
    ctx.fillRect(0, y + ((phase * 0.2) % (44 * exportScale)), width, Math.max(1, exportScale));
  }
  ctx.restore();
}

function drawPattern(
  ctx: CanvasRenderingContext2D,
  id: PatternId,
  size: number,
  spacing: number,
  rotation: number,
  opacity: number,
  phase: number,
  customImage: HTMLImageElement | null,
  color = '#111'
) {
  if (id === 'custom' && customImage) {
    drawCustomPattern(ctx, customImage, size, spacing, rotation, opacity, phase);
    return;
  }

  const span = Math.hypot(size, size) * 1.3;
  const center = size / 2;
  const dot = clamp(spacing * 0.28, 1.4, 10);

  ctx.save();
  ctx.translate(center, center);
  ctx.rotate(rotation);
  ctx.translate(-center, -center);
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';

  if (id === 'fine-lines' || id === 'micro-lines' || id === 'wide-lines') {
    const lineStep = Math.max(id === 'micro-lines' ? spacing * 0.52 : spacing, 0.95);
    ctx.lineWidth = id === 'micro-lines' ? 0.72 : id === 'fine-lines' ? 1.4 : 3.4;
    for (let x = -span + (phase % lineStep); x < span * 2; x += lineStep) {
      line(ctx, x, -span, x, span * 2);
    }
  }

  if (id === 'lens-lines') {
    const lineStep = Math.max(spacing * 0.56, 1.05);
    ctx.lineWidth = 0.9;
    for (let x = -span + (phase % lineStep); x < span * 2; x += lineStep) {
      ctx.beginPath();
      for (let y = -span; y <= span * 2; y += 8) {
        const dx =
          Math.sin((y + phase) * 0.012) * spacing * 0.9 +
          Math.sin((y - center) * 0.004 + x * 0.018) * spacing * 2.15;
        const px = x + dx;
        if (y === -span) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.stroke();
    }
  }

  if (id === 'diagonal') {
    ctx.lineWidth = 2;
    ctx.rotate(Math.PI / 4);
    for (let x = -span + (phase % spacing); x < span * 2; x += spacing) {
      line(ctx, x, -span, x, span * 2);
    }
  }

  if (id === 'cross' || id === 'mesh' || id === 'fabric') {
    const meshStep = Math.max(id === 'mesh' ? spacing * 0.62 : spacing, 1.05);
    ctx.lineWidth = id === 'fabric' ? 2.2 : 1.5;
    for (let x = -span + (phase % meshStep); x < span * 2; x += meshStep) {
      line(ctx, x, -span, x + (id === 'fabric' ? Math.sin(x * 0.04) * 18 : 0), span * 2);
      line(ctx, -span, x, span * 2, x + (id === 'fabric' ? Math.cos(x * 0.04) * 18 : 0));
    }
  }

  if (id === 'dots' || id === 'dot-moire' || id === 'halftone' || id === 'cells') {
    const dotSpacing = Math.max(id === 'dot-moire' ? spacing * 0.58 : spacing, 1.45);
    for (let y = -dotSpacing + (phase % dotSpacing); y < size + dotSpacing; y += dotSpacing) {
      for (let x = -dotSpacing + (phase % dotSpacing); x < size + dotSpacing; x += dotSpacing) {
        const wobble = id === 'cells' ? pseudoRandom(x * 0.07 + y * 0.11) * spacing * 0.35 : 0;
        const radius =
          id === 'halftone'
            ? clamp(dot + Math.sin((x + y + phase) * 0.018) * dot * 0.82, 1, spacing * 0.46)
            : id === 'dot-moire'
              ? clamp(dotSpacing * 0.22, 0.8, 3.2)
            : dot;
        ctx.beginPath();
        ctx.arc(x + wobble, y - wobble, radius, 0, Math.PI * 2);
        ctx.fill();
        if (id === 'dot-moire' && ((Math.round(x / dotSpacing) + Math.round(y / dotSpacing)) % 2 === 0)) {
          ctx.beginPath();
          ctx.arc(x + dotSpacing * 0.42, y + dotSpacing * 0.34, radius * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  if (id === 'rings' || id === 'ripples' || id === 'radar') {
    ctx.lineWidth = id === 'radar' ? 1.1 : 2;
    const ringStep = Math.max(spacing, 1.25);
    for (let r = ringStep + (phase % ringStep); r < span; r += ringStep) {
      ctx.beginPath();
      ctx.arc(center, center, r + (id === 'ripples' ? Math.sin(r * 0.03 + phase * 0.08) * 7 : 0), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (id === 'radar') {
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 16) {
        line(ctx, center, center, center + Math.cos(angle) * span, center + Math.sin(angle) * span);
      }
    }
  }

  if (id === 'checker') {
    const cell = spacing * 1.35;
    for (let y = -cell + (phase % cell); y < size + cell; y += cell) {
      for (let x = -cell + (phase % cell); x < size + cell; x += cell) {
        if ((Math.round(x / cell) + Math.round(y / cell)) % 2 === 0) {
          ctx.fillRect(x, y, cell, cell);
        }
      }
    }
  }

  if (id === 'wave') {
    ctx.lineWidth = 2.2;
    for (let y = -spacing; y < size + spacing; y += spacing) {
      ctx.beginPath();
      for (let x = -spacing; x <= size + spacing; x += 8) {
        const yy = y + Math.sin(x * 0.025 + phase * 0.04) * spacing * 0.54;
        if (x === -spacing) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
  }

  if (id === 'fan') {
    ctx.lineWidth = 1.5;
    for (let angle = phase * 0.006; angle < Math.PI * 2 + phase * 0.006; angle += Math.PI / clamp(spacing * 0.62, 6, 26)) {
      line(ctx, center, center, center + Math.cos(angle) * span, center + Math.sin(angle) * span);
    }
  }

  if (id === 'spiral') {
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let t = 0; t < 1350; t += 2) {
      const angle = t * 0.045 + phase * 0.018;
      const radius = t * spacing * 0.006;
      const x = center + Math.cos(angle) * radius;
      const y = center + Math.sin(angle) * radius;
      if (t === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  if (id === 'barcode') {
    let x = -spacing + (phase % spacing);
    let seed = 0;
    while (x < size + spacing) {
      const width = spacing * (0.24 + pseudoRandom(seed) * 0.58);
      ctx.fillRect(x, -span, width, span * 2);
      x += width + spacing * (0.35 + pseudoRandom(seed + 10) * 0.9);
      seed += 1;
    }
  }

  if (id === 'diamonds' || id === 'stair') {
    ctx.lineWidth = 1.8;
    const step = Math.max(id === 'stair' ? spacing * 0.8 : spacing, 1.05);
    for (let x = -span + (phase % step); x < span * 2; x += step) {
      line(ctx, x, -span, x + span, span);
      line(ctx, x, span, x + span, -span);
    }
    if (id === 'stair') {
      for (let y = -span + (phase % step); y < span * 2; y += step * 2) {
        line(ctx, -span, y, span * 2, y);
      }
    }
  }

  ctx.restore();
}

function drawPatternRect(
  ctx: CanvasRenderingContext2D,
  id: PatternId,
  width: number,
  height: number,
  spacing: number,
  rotation: number,
  opacity: number,
  phase: number,
  customImage: HTMLImageElement | null,
  color = '#111'
) {
  const effectSize = Math.max(width, height);
  ctx.save();
  ctx.translate((width - effectSize) / 2, (height - effectSize) / 2);
  drawPattern(ctx, id, effectSize, spacing, rotation, opacity, phase, customImage, color);
  ctx.restore();
}

function drawPatternColorFringe(
  ctx: CanvasRenderingContext2D,
  id: PatternId,
  width: number,
  height: number,
  spacing: number,
  rotation: number,
  opacity: number,
  phase: number,
  customImage: HTMLImageElement | null,
  exportScale: number
) {
  const offset = Math.max(0.8, exportScale * 1.25);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(-offset, 0);
  drawPatternRect(ctx, id, width, height, spacing, rotation, opacity, phase, customImage, '#ff244f');
  ctx.translate(offset * 2, 0);
  drawPatternRect(ctx, id, width, height, spacing, rotation, opacity * 0.9, phase, customImage, '#2368ff');
  ctx.restore();
}

function triangleWave(value: number) {
  return 1 - Math.abs(((value % 1) + 1) % 1 * 2 - 1);
}

function patternSignal(
  id: PatternId,
  x: number,
  y: number,
  width: number,
  height: number,
  spacing: number,
  rotation: number,
  phase: number
) {
  const centerX = width / 2;
  const centerY = height / 2;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const localX = (x - centerX) * cosine + (y - centerY) * sine;
  const localY = -(x - centerX) * sine + (y - centerY) * cosine;
  const normalizedSpacing = Math.max(0.45, spacing);

  if (id === 'dots' || id === 'dot-moire' || id === 'halftone' || id === 'cells') {
    const dotSpacing = normalizedSpacing * (id === 'dot-moire' ? 0.62 : 1);
    const waveX = Math.cos((localX + phase) / dotSpacing * Math.PI * 2);
    const waveY = Math.cos((localY + phase * 0.93) / dotSpacing * Math.PI * 2);
    return Math.pow((waveX + 1) * (waveY + 1) * 0.25, id === 'halftone' ? 1.35 : 2.15);
  }

  if (id === 'rings' || id === 'ripples' || id === 'radar') {
    const distance = Math.hypot(localX, localY);
    return 0.5 + Math.cos((distance + phase * 0.42) / normalizedSpacing * Math.PI * 2) * 0.5;
  }

  if (id === 'cross' || id === 'mesh' || id === 'fabric') {
    const vertical = triangleWave((localX + phase) / normalizedSpacing);
    const horizontal = triangleWave((localY - phase * 0.72) / normalizedSpacing);
    return Math.max(vertical, horizontal);
  }

  if (id === 'lens-lines' || id === 'wave') {
    const warp =
      Math.sin(localY * 0.016 + phase * 0.018) * normalizedSpacing * 1.45 +
      Math.sin((localY - centerY) * 0.006 + localX * 0.012) * normalizedSpacing * 2.15;
    return triangleWave((localX + warp + phase) / normalizedSpacing);
  }

  if (id === 'diagonal' || id === 'diamonds' || id === 'stair') {
    return triangleWave((localX + localY * 0.42 + phase) / normalizedSpacing);
  }

  if (id === 'fan' || id === 'spiral') {
    const angle = Math.atan2(localY, localX);
    const distance = Math.hypot(localX, localY);
    return 0.5 + Math.cos(angle * 24 + distance / normalizedSpacing + phase * 0.025) * 0.5;
  }

  if (id === 'checker') {
    const value = Math.cos((localX + phase) / normalizedSpacing * Math.PI * 2) * Math.cos((localY - phase) / normalizedSpacing * Math.PI * 2);
    return value > 0 ? 1 : 0;
  }

  return triangleWave((localX + phase) / normalizedSpacing);
}

function drawMoireInterference(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cameraPattern: PatternId,
  screenPattern: PatternId,
  cameraSpacing: number,
  screenSpacing: number,
  cameraRotation: number,
  screenRotation: number,
  phase: number,
  opacity: number,
  maxEffectEdge = 520
) {
  const longEdge = Math.max(width, height);
  const scale = Math.min(1, maxEffectEdge / longEdge);
  const effectWidth = Math.max(1, Math.round(width * scale));
  const effectHeight = Math.max(1, Math.round(height * scale));
  const overlay = document.createElement('canvas');
  overlay.width = effectWidth;
  overlay.height = effectHeight;
  const overlayCtx = overlay.getContext('2d');
  if (!overlayCtx) return;

  const image = overlayCtx.createImageData(effectWidth, effectHeight);
  const data = image.data;
  const coordinateScaleX = width / effectWidth;
  const coordinateScaleY = height / effectHeight;
  const normalizedOpacity = clamp(opacity, 0, 1);

  for (let y = 0; y < effectHeight; y += 1) {
    const sourceY = (y + 0.5) * coordinateScaleY;
    for (let x = 0; x < effectWidth; x += 1) {
      const sourceX = (x + 0.5) * coordinateScaleX;
      const camera = patternSignal(cameraPattern, sourceX, sourceY, width, height, cameraSpacing, cameraRotation, phase * 0.32);
      const screen = patternSignal(screenPattern, sourceX, sourceY, width, height, screenSpacing, screenRotation, -phase * 0.27);
      const product = camera * screen;
      const beat = 1 - Math.abs(camera - screen);
      const envelope = Math.pow(clamp((beat - 0.2) / 0.8, 0, 1), 2.2);
      const lineLock = Math.pow(clamp(product, 0, 1), 1.35);
      const wave = 0.55 * envelope + 0.45 * lineLock;
      const index = (y * effectWidth + x) * 4;
      data[index] = 0;
      data[index + 1] = 0;
      data[index + 2] = 0;
      data[index + 3] = Math.round(clamp((wave - 0.16) * 1.5, 0, 1) * normalizedOpacity * 170);
    }
  }

  overlayCtx.putImageData(image, 0, 0);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(overlay, 0, 0, width, height);
  ctx.restore();
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const patternInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRef = useRef<HTMLVideoElement>(document.createElement('video'));
  const sourceObjectUrlRef = useRef<string | null>(null);
  const panStateRef = useRef<PanState | null>(null);
  const panFrameRef = useRef<number | null>(null);
  const pendingPanOffsetRef = useRef<SourceOffset | null>(null);
  const zoomFrameRef = useRef<number | null>(null);
  const pendingZoomRef = useRef<number | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const draftPreviewRef = useRef(false);

  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [sourceDimensions, setSourceDimensions] = useState<SourceDimensions | null>(null);
  const [customImage, setCustomImage] = useState<HTMLImageElement | null>(null);
  const [sourceMode, setSourceMode] = useState<SourceMode>(null);
  const [sourceName, setSourceName] = useState('moire');
  const [draftPreview, setDraftPreview] = useState(false);
  const [cameraPattern, setCameraPattern] = useState<PatternId>('micro-lines');
  const [screenPattern, setScreenPattern] = useState<PatternId>('lens-lines');
  const [activePatternTarget, setActivePatternTarget] = useState<PatternTarget | null>('screen');
  const [cameraAmount, setCameraAmount] = useState(138);
  const [screenAmount, setScreenAmount] = useState(145);
  const [opacity, setOpacity] = useState(68);
  const [cameraRotationDeg, setCameraRotationDeg] = useState(-0.8);
  const [screenRotationDeg, setScreenRotationDeg] = useState(1.2);
  const [sourceZoom, setSourceZoom] = useState(1);
  const [sourceOffset, setSourceOffset] = useState<SourceOffset>({ x: 0, y: 0 });
  const [lensDistortion, setLensDistortion] = useState(0);
  const [shadows, setShadows] = useState(0);
  const [highlights, setHighlights] = useState(0);
  const [exposure, setExposure] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [blendMode, setBlendMode] = useState<BlendMode>('multiply');
  const [dragActive, setDragActive] = useState(false);
  const [aberrationColor, setAberrationColor] = useState('#ff174d');
  const [aberrationStrength, setAberrationStrength] = useState(18);
  const [imageExportScale, setImageExportScale] = useState<ExportScale>(2);
  const [videoExportSize, setVideoExportSize] = useState<VideoExportSize>(1080);
  const [videoPaused, setVideoPaused] = useState(true);
  const [videoMuted, setVideoMuted] = useState(true);
  const [videoVolume, setVideoVolume] = useState(0.8);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState('');

  const cameraLabel = useMemo(() => patternLabel(cameraPattern), [cameraPattern]);
  const screenLabel = useMemo(() => patternLabel(screenPattern), [screenPattern]);
  const previewStyle = useMemo(
    () => {
      const width = sourceDimensions?.width ?? 16;
      const height = sourceDimensions?.height ?? 9;
      const aspect = width / height;
      return {
        aspectRatio: `${width} / ${height}`,
        maxWidth: `min(100%, calc(clamp(300px, calc(100vh - 510px), 560px) * ${aspect}))`
      };
    },
    [sourceDimensions]
  );

  const togglePatternTarget = useCallback((target: PatternTarget) => {
    setActivePatternTarget((current) => (current === target ? null : target));
  }, []);

  const markDraftPreview = useCallback(() => {
    if (!draftPreviewRef.current) {
      draftPreviewRef.current = true;
      setDraftPreview(true);
    }

    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
    }

    draftTimerRef.current = window.setTimeout(() => {
      draftTimerRef.current = null;
      draftPreviewRef.current = false;
      setDraftPreview(false);
    }, 130);
  }, []);

  const assignPattern = useCallback((pattern: PatternId) => {
    if (!activePatternTarget) return;

    if (activePatternTarget === 'camera') {
      if (cameraPattern === pattern) {
        setActivePatternTarget(null);
        return;
      }
      setCameraPattern(pattern);
    } else {
      if (screenPattern === pattern) {
        setActivePatternTarget(null);
        return;
      }
      setScreenPattern(pattern);
    }
  }, [activePatternTarget, cameraPattern, screenPattern]);

  const queueSourceZoom = useCallback((value: number) => {
    markDraftPreview();
    pendingZoomRef.current = value;
    if (zoomFrameRef.current !== null) return;

    zoomFrameRef.current = requestAnimationFrame(() => {
      zoomFrameRef.current = null;
      const nextZoom = pendingZoomRef.current;
      pendingZoomRef.current = null;
      if (nextZoom === null) return;
      setSourceZoom(nextZoom);
      if (nextZoom <= 1) setSourceOffset({ x: 0, y: 0 });
    });
  }, [markDraftPreview]);

  const presetTags = (pattern: PatternId) => {
    const tags: string[] = [];
    if (cameraPattern === pattern) tags.push('C');
    if (screenPattern === pattern) tags.push('S');
    return tags.join('/');
  };

  const clearSourceObjectUrl = useCallback(() => {
    if (sourceObjectUrlRef.current) {
      URL.revokeObjectURL(sourceObjectUrlRef.current);
      sourceObjectUrlRef.current = null;
    }
  }, []);

  const clearMediaElement = useCallback(() => {
    mediaRef.current.pause();
    mediaRef.current.srcObject = null;
    mediaRef.current.removeAttribute('src');
    mediaRef.current.load();
    setVideoPaused(true);
    setVideoTime(0);
    setVideoDuration(0);
  }, []);

  const loadPatternFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith('image/')) return;

      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        setCustomImage(image);
        assignPattern('custom');
        URL.revokeObjectURL(url);
      };
      image.src = url;
    },
    [assignPattern]
  );

  const loadSourceFile = useCallback(
    async (file: File) => {
      const name = file.name.replace(/\.[^.]+$/, '');

      if (file.type.startsWith('image/')) {
        clearMediaElement();
        clearSourceObjectUrl();
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
          setSourceImage(image);
        setSourceDimensions({ width: image.naturalWidth, height: image.naturalHeight });
        setSourceMode('image');
        setSourceName(name);
        setSourceOffset({ x: 0, y: 0 });
        URL.revokeObjectURL(url);
      };
        image.src = url;
        return;
      }

      if (file.type.startsWith('video/')) {
        clearMediaElement();
        clearSourceObjectUrl();
        const url = URL.createObjectURL(file);
        sourceObjectUrlRef.current = url;
        const video = mediaRef.current;
        video.srcObject = null;
        video.src = url;
        video.loop = true;
        video.muted = true;
        video.volume = videoVolume;
        video.playsInline = true;
        await waitForVideoEvent(video, 'loadedmetadata');
        setSourceImage(null);
        setSourceDimensions({ width: video.videoWidth, height: video.videoHeight });
        setSourceMode('video');
        setSourceName(name);
        setSourceOffset({ x: 0, y: 0 });
        setVideoMuted(true);
        setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0);
        setVideoTime(0);
        try {
          await video.play();
          setVideoPaused(false);
          setIsPlaying(true);
        } catch (error) {
          console.warn(error);
          setVideoPaused(true);
        }
      }
    },
    [clearMediaElement, clearSourceObjectUrl, videoVolume]
  );

  const handleUploadChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void loadSourceFile(file);
    event.target.value = '';
  };

  const handlePatternChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) loadPatternFile(file);
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void loadSourceFile(file);
  };

  const startSourcePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (sourceZoom <= 1) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const maxX = Math.max(1, ((sourceZoom - 1) * rect.width) / 2);
    const maxY = Math.max(1, ((sourceZoom - 1) * rect.height) / 2);
    panStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: sourceOffset.x,
      baseY: sourceOffset.y,
      maxX,
      maxY
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveSourcePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    pendingPanOffsetRef.current = clampOffset({
      x: pan.baseX + (event.clientX - pan.startX) / pan.maxX,
      y: pan.baseY + (event.clientY - pan.startY) / pan.maxY
    });

    if (panFrameRef.current !== null) return;
    panFrameRef.current = requestAnimationFrame(() => {
      panFrameRef.current = null;
      const nextOffset = pendingPanOffsetRef.current;
      if (nextOffset) setSourceOffset(nextOffset);
    });
  };

  const stopSourcePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panStateRef.current = null;
    if (panFrameRef.current !== null) {
      cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = null;
    }
    if (pendingPanOffsetRef.current) {
      setSourceOffset(pendingPanOffsetRef.current);
      pendingPanOffsetRef.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const reset = () => {
    clearMediaElement();
    clearSourceObjectUrl();
    setSourceImage(null);
    setSourceDimensions(null);
    setSourceMode(null);
    setSourceName('moire');
    setCameraPattern('micro-lines');
    setScreenPattern('lens-lines');
    setActivePatternTarget('screen');
    setCameraAmount(138);
    setScreenAmount(145);
    setOpacity(68);
    setCameraRotationDeg(-0.8);
    setScreenRotationDeg(1.2);
    setSourceZoom(1);
    setSourceOffset({ x: 0, y: 0 });
    setLensDistortion(0);
    setShadows(0);
    setHighlights(0);
    setExposure(0);
    setBlendMode('multiply');
    setIsPlaying(false);
    setAberrationColor('#ff174d');
    setAberrationStrength(18);
  };

  const shuffle = () => {
    const cameraIndex = Math.floor(Math.random() * PRESETS.length);
    const screenIndex = Math.floor(Math.random() * PRESETS.length);
    setCameraPattern(PRESETS[cameraIndex].id);
    setScreenPattern(PRESETS[screenIndex].id);
    setCameraAmount(Math.round(DENSITY_MIN + Math.random() * (DENSITY_MAX - DENSITY_MIN)));
    setScreenAmount(Math.round(DENSITY_MIN + Math.random() * (DENSITY_MAX - DENSITY_MIN)));
    setOpacity(Math.round(44 + Math.random() * 42));
    setCameraRotationDeg(Number((-8 + Math.random() * 16).toFixed(1)));
    setScreenRotationDeg(Number((-8 + Math.random() * 16).toFixed(1)));
    setLensDistortion(Math.round(-35 + Math.random() * 70));
    setBlendMode(Math.random() > 0.55 ? 'difference' : 'multiply');
  };

  const renderScene = useCallback(
    (canvas: HTMLCanvasElement, options: RenderOptions = {}) => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const media = options.mediaOverride ?? mediaRef.current;
      const hasVideo = (options.mediaOverride || sourceMode === 'video') && media.readyState >= 2;
      const sourceWidth = hasVideo ? media.videoWidth : sourceImage?.naturalWidth ?? 0;
      const sourceHeight = hasVideo ? media.videoHeight : sourceImage?.naturalHeight ?? 0;
      const exportScale = options.exportScale ?? 1;
      const renderLongEdge = options.maxLongEdge ?? CANVAS_SIZE * exportScale;
      const fallbackSize = Math.max(240, Math.round(renderLongEdge));
      const fitted = sourceWidth && sourceHeight ? fitWithinLongEdge(sourceWidth, sourceHeight, fallbackSize) : null;
      const width = Math.max(1, Math.round(options.outputWidth ?? fitted?.width ?? fallbackSize));
      const height = Math.max(1, Math.round(options.outputHeight ?? fitted?.height ?? fallbackSize));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      } else {
        ctx.clearRect(0, 0, width, height);
      }

      const phase = options.forcePhase ?? (isPlaying || sourceMode === 'video' ? performance.now() * 0.05 : screenAmount * 2.7);
      const screenSpacing = patternSpacing(screenAmount, isDensePattern(screenPattern));
      const cameraSpacing = patternSpacing(cameraAmount, isDensePattern(cameraPattern)) * 1.08;
      const screenRotation = (screenRotationDeg * Math.PI) / 180;
      const cameraRotation = (cameraRotationDeg * Math.PI) / 180;
      const cameraPatternOpacity = clamp(opacity / 500 + cameraAmount / 2600, 0.08, 0.24);
      const screenPatternOpacity = clamp(opacity / 430, 0.08, 0.24);
      const interferenceOpacity = clamp(opacity / 88, 0.34, 0.9);

      ctx.save();
      ctx.fillStyle = '#f9f9f5';
      ctx.fillRect(0, 0, width, height);

      if ((sourceImage || hasVideo) && sourceWidth && sourceHeight) {
        const cameraLayer = document.createElement('canvas');
        cameraLayer.width = width;
        cameraLayer.height = height;
        const cameraCtx = cameraLayer.getContext('2d');
        if (!cameraCtx) return;

        const drawWidth = width * sourceZoom;
        const drawHeight = height * sourceZoom;
        const panX = sourceOffset.x * Math.max(0, (drawWidth - width) / 2);
        const panY = sourceOffset.y * Math.max(0, (drawHeight - height) / 2);
        cameraCtx.save();
        cameraCtx.translate(width / 2, height / 2);
        cameraCtx.filter = `contrast(${1.01 + cameraAmount / 520}) saturate(${1.01 + cameraAmount / 740}) brightness(${0.99 + cameraAmount / 2200})`;
        if (hasVideo) {
          cameraCtx.drawImage(media, -drawWidth / 2 + panX, -drawHeight / 2 + panY, drawWidth, drawHeight);
        } else if (sourceImage) {
          cameraCtx.drawImage(sourceImage, -drawWidth / 2 + panX, -drawHeight / 2 + panY, drawWidth, drawHeight);
        }
        cameraCtx.restore();

        cameraCtx.save();
        cameraCtx.globalCompositeOperation = 'multiply';
        drawPatternRect(
          cameraCtx,
          cameraPattern,
          width,
          height,
          cameraSpacing * exportScale,
          cameraRotation,
          cameraPatternOpacity,
          phase * 0.46,
          customImage,
          '#181818'
        );
        cameraCtx.restore();

        cameraCtx.save();
        cameraCtx.globalCompositeOperation = 'soft-light';
        drawPatternRect(
          cameraCtx,
          cameraPattern,
          width,
          height,
          cameraSpacing * exportScale * 0.62,
          cameraRotation + Math.PI / 960,
          clamp(cameraPatternOpacity * 0.42, 0.03, 0.12),
          phase * 0.7,
          customImage,
          '#fff'
        );
        cameraCtx.restore();

        ctx.drawImage(cameraLayer, 0, 0);

        ctx.save();
        ctx.globalCompositeOperation = blendMode;
        drawPatternRect(
          ctx,
          screenPattern,
          width,
          height,
          screenSpacing * exportScale,
          screenRotation,
          screenPatternOpacity,
          phase,
          customImage,
          blendMode === 'screen' ? '#d0d0d0' : '#202020'
        );
        ctx.restore();

        drawPatternColorFringe(
          ctx,
          screenPattern,
          width,
          height,
          screenSpacing * exportScale,
          screenRotation,
          clamp(opacity / 1050, 0.02, 0.08),
          phase,
          customImage,
          exportScale
        );

        drawMoireInterference(
          ctx,
          width,
          height,
          cameraPattern,
          screenPattern,
          cameraSpacing * exportScale,
          screenSpacing * exportScale,
          cameraRotation,
          screenRotation,
          phase,
          interferenceOpacity,
          options.maxInterferenceEdge ?? 520
        );

        drawRollingBands(ctx, width, height, clamp(opacity / 260, 0.1, 0.34), phase, exportScale);
      } else {
        drawPatternRect(
          ctx,
          cameraPattern,
          width,
          height,
          cameraSpacing * exportScale,
          cameraRotation - Math.PI / 94,
          0.22,
          phase * 0.46,
          customImage,
          '#151515'
        );
      }

      if (!sourceImage && !hasVideo) {
        ctx.globalCompositeOperation = blendMode;
        drawPatternRect(
          ctx,
          screenPattern,
          width,
          height,
          screenSpacing * exportScale,
          screenRotation,
          opacity / 100,
          phase,
          customImage,
          '#050505'
        );
      }

      ctx.globalCompositeOperation = 'source-over';
      ctx.restore();

      applyRadialChromaticAberration(ctx, width, height, aberrationStrength, aberrationColor, exportScale);
      applyLensDistortion(ctx, width, height, lensDistortion);
      applyToneControls(ctx, width, height, shadows, highlights, exposure);
    },
    [
      aberrationColor,
      aberrationStrength,
      blendMode,
      cameraAmount,
      cameraPattern,
      cameraRotationDeg,
      customImage,
      exposure,
      highlights,
      isPlaying,
      lensDistortion,
      opacity,
      screenAmount,
      screenPattern,
      screenRotationDeg,
      sourceImage,
      sourceOffset,
      sourceZoom,
      sourceMode,
      shadows
    ]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let frame = 0;
    let disposed = false;
    const draw = () => {
      if (disposed) return;
      renderScene(canvas, {
        maxLongEdge: draftPreview ? DRAFT_PREVIEW_LONG_EDGE : PREVIEW_LONG_EDGE,
        maxInterferenceEdge: draftPreview ? DRAFT_PREVIEW_INTERFERENCE_EDGE : PREVIEW_INTERFERENCE_EDGE,
        draftPreview
      });
      if (isPlaying || (sourceMode === 'video' && !videoPaused)) {
        frame = requestAnimationFrame(draw);
      }
    };

    frame = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
    };
  }, [renderScene, isPlaying, sourceMode, videoPaused, draftPreview]);

  useEffect(() => {
    const video = mediaRef.current;
    const updateTime = () => setVideoTime(video.currentTime || 0);
    const updateDuration = () => setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0);
    const updatePlayState = () => setVideoPaused(video.paused);
    const updateVolume = () => {
      setVideoMuted(video.muted);
      setVideoVolume(video.volume);
    };

    video.addEventListener('timeupdate', updateTime);
    video.addEventListener('loadedmetadata', updateDuration);
    video.addEventListener('play', updatePlayState);
    video.addEventListener('pause', updatePlayState);
    video.addEventListener('volumechange', updateVolume);

    return () => {
      video.removeEventListener('timeupdate', updateTime);
      video.removeEventListener('loadedmetadata', updateDuration);
      video.removeEventListener('play', updatePlayState);
      video.removeEventListener('pause', updatePlayState);
      video.removeEventListener('volumechange', updateVolume);
    };
  }, []);

  useEffect(
    () => () => {
      if (panFrameRef.current !== null) {
        cancelAnimationFrame(panFrameRef.current);
      }
      if (zoomFrameRef.current !== null) {
        cancelAnimationFrame(zoomFrameRef.current);
      }
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
      }
      clearMediaElement();
      clearSourceObjectUrl();
    },
    [clearMediaElement, clearSourceObjectUrl]
  );

  const safeSourceName = `${sourceName || 'moire'}-camera-${cameraLabel}-screen-${screenLabel}`
    .toLowerCase()
    .replace(/\s+/g, '-');

  const exportImage = () => {
    const exportCanvas = document.createElement('canvas');
    const sourceSize =
      sourceDimensions ?? (sourceImage ? { width: sourceImage.naturalWidth, height: sourceImage.naturalHeight } : null);
    const outputWidth = sourceSize
      ? Math.max(1, Math.round(sourceSize.width * imageExportScale))
      : Math.max(1, Math.round(CANVAS_SIZE * imageExportScale));
    const outputHeight = sourceSize
      ? Math.max(1, Math.round(sourceSize.height * imageExportScale))
      : Math.max(1, Math.round(CANVAS_SIZE * imageExportScale));
    const outputScale = Math.max(outputWidth, outputHeight) / CANVAS_SIZE;

    renderScene(exportCanvas, {
      exportScale: outputScale,
      outputWidth,
      outputHeight
    });
    exportCanvas.toBlob(
      (blob) => {
        if (blob) downloadBlob(blob, `${safeSourceName}-${outputWidth}x${outputHeight}.jpg`);
      },
      'image/jpeg',
      0.94
    );
  };

  const createVideoClone = async () => {
    if (!sourceObjectUrlRef.current) return null;
    const video = document.createElement('video');
    video.src = sourceObjectUrlRef.current;
    video.loop = false;
    video.muted = videoMuted;
    video.volume = videoVolume;
    video.playsInline = true;
    video.preload = 'auto';
    await waitForVideoEvent(video, 'loadedmetadata');
    return video;
  };

  const exportGif = async () => {
    const video = sourceMode === 'video' ? await createVideoClone() : null;

    setIsExporting(true);
    setExportProgress('gif 0%');
    try {
      const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
      const gif = GIFEncoder();
      const exportCanvas = document.createElement('canvas');
      const ctx = exportCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const duration = video ? Math.min(video.duration || 6, 8) : 3;
      const fps = 12;
      const frameCount = Math.max(1, Math.floor(duration * fps));
      const gifLongEdge = Math.min(sourceMode === 'video' ? videoExportSize : 720, 720);
      const gifSourceSize =
        sourceDimensions ??
        (sourceImage ? { width: sourceImage.naturalWidth, height: sourceImage.naturalHeight } : null);
      const gifSize = gifSourceSize
        ? fitWithinLongEdge(gifSourceSize.width, gifSourceSize.height, gifLongEdge)
        : { width: gifLongEdge, height: gifLongEdge };
      const gifScale = Math.max(gifSize.width, gifSize.height) / CANVAS_SIZE;

      for (let frame = 0; frame < frameCount; frame += 1) {
        const time = (frame / frameCount) * duration;
        if (video) await seekVideo(video, time);
        renderScene(exportCanvas, {
          exportScale: gifScale,
          mediaOverride: video ?? undefined,
          forcePhase: time * 72,
          outputWidth: gifSize.width,
          outputHeight: gifSize.height,
          maxInterferenceEdge: 420
        });
        const imageData = ctx.getImageData(0, 0, exportCanvas.width, exportCanvas.height);
        const palette = quantize(imageData.data, 256);
        const index = applyPalette(imageData.data, palette);
        gif.writeFrame(index, exportCanvas.width, exportCanvas.height, {
          palette,
          delay: Math.round(1000 / fps)
        });
        setExportProgress(`gif ${Math.round(((frame + 1) / frameCount) * 100)}%`);
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      gif.finish();
      const gifBytes = gif.bytes();
      const gifBuffer = new ArrayBuffer(gifBytes.byteLength);
      new Uint8Array(gifBuffer).set(gifBytes);
      downloadBlob(new Blob([gifBuffer], { type: 'image/gif' }), `${safeSourceName}-${gifLongEdge}px.gif`);
    } finally {
      video?.pause();
      setIsExporting(false);
      setExportProgress('');
    }
  };

  const exportVideo = async () => {
    const video = await createVideoClone();
    if (!video) return;

    setIsExporting(true);
    setExportProgress('video 0%');
    try {
      const exportCanvas = document.createElement('canvas');
      renderScene(exportCanvas, { exportScale: videoExportSize / CANVAS_SIZE, mediaOverride: video, forcePhase: 0 });
      const canvasStream = exportCanvas.captureStream(30);
      const captureStream = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream;
      const capturedVideo = captureStream ? captureStream.call(video) : null;
      const audioTracks = !videoMuted && capturedVideo ? capturedVideo.getAudioTracks() : [];
      const stream = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
      const mimeType =
        ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) =>
          MediaRecorder.isTypeSupported(type)
        ) ?? '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start();
      await seekVideo(video, 0);
      await video.play();
      const duration = Math.min(video.duration || 6, 12);
      const startedAt = performance.now();

      await new Promise<void>((resolve) => {
        const drawFrame = () => {
          const elapsed = Math.min(duration, (performance.now() - startedAt) / 1000);
          renderScene(exportCanvas, {
            exportScale: videoExportSize / CANVAS_SIZE,
            mediaOverride: video,
            forcePhase: elapsed * 72
          });
          setExportProgress(`video ${Math.round((elapsed / duration) * 100)}%`);

          if (elapsed < duration && !video.ended) {
            requestAnimationFrame(drawFrame);
          } else {
            resolve();
          }
        };
        drawFrame();
      });

      recorder.stop();
      await stopped;
      stream.getTracks().forEach((track) => track.stop());
      downloadBlob(new Blob(chunks, { type: mimeType || 'video/webm' }), `${safeSourceName}-${videoExportSize}px.webm`);
    } finally {
      video.pause();
      setIsExporting(false);
      setExportProgress('');
    }
  };

  const toggleVideoPlayback = async () => {
    const video = mediaRef.current;
    if (video.paused) {
      await video.play();
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const updateVideoTime = async (time: number) => {
    const video = mediaRef.current;
    video.currentTime = time;
    setVideoTime(time);
  };

  const toggleVideoMute = () => {
    mediaRef.current.muted = !mediaRef.current.muted;
    setVideoMuted(mediaRef.current.muted);
  };

  const updateVideoVolume = (value: number) => {
    const volume = clamp(value, 0, 1);
    mediaRef.current.volume = volume;
    mediaRef.current.muted = volume === 0 ? true : false;
    setVideoVolume(volume);
    setVideoMuted(mediaRef.current.muted);
  };

  return (
    <main className="app-shell">
      <section className="artboard" aria-label="moire generator">
        <div className="workspace">
          <div className="left-pane">
            <div className="source-tools">
              <label>
                <ZoomIn size={15} />
                <span>zoom</span>
                <input
                  type="range"
                  min="1"
                  max="12"
                  step="0.01"
                  value={sourceZoom}
                  onChange={(event) => queueSourceZoom(Number(event.target.value))}
                />
                <output>{sourceZoom.toFixed(2)}x</output>
              </label>
              <div className="top-actions" aria-label="tools and export">
                <button type="button" className="icon-button" onClick={() => uploadInputRef.current?.click()} title="Load image / video">
                  <Upload size={18} />
                </button>
                <button type="button" className="icon-button" onClick={() => setIsPlaying((value) => !value)} title="Play / pause">
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <button type="button" className="icon-button" onClick={shuffle} title="Shuffle">
                  <Shuffle size={18} />
                </button>
                <button type="button" className="icon-button" onClick={reset} title="Reset">
                  <RotateCcw size={18} />
                </button>
                {sourceMode === 'video' ? (
                  <>
                    {[720, 1080, 1440].map((size) => (
                      <button
                        type="button"
                        key={size}
                        className={`toolbar-button ${videoExportSize === size ? 'is-selected' : ''}`}
                        onClick={() => setVideoExportSize(size as VideoExportSize)}
                      >
                        {size}
                      </button>
                    ))}
                    <button type="button" className="action-button" onClick={() => void exportGif()} disabled={isExporting}>
                      <Film size={17} />
                      GIF
                    </button>
                    <button type="button" className="action-button" onClick={() => void exportVideo()} disabled={isExporting}>
                      <Download size={17} />
                      VIDEO
                    </button>
                  </>
                ) : (
                  <>
                    {isPlaying && (
                      <button type="button" className="action-button" onClick={() => void exportGif()} disabled={isExporting}>
                        <Film size={17} />
                        GIF
                      </button>
                    )}
                    {IMAGE_EXPORT_SCALES.map((scale) => (
                      <button
                        type="button"
                        key={scale}
                        className={`toolbar-button ${imageExportScale === scale ? 'is-selected' : ''}`}
                        onClick={() => setImageExportScale(scale)}
                      >
                        {scale}x
                      </button>
                    ))}
                    <button type="button" className="action-button" onClick={exportImage} disabled={isExporting}>
                      <Download size={17} />
                      JPG
                    </button>
                  </>
                )}
                {isExporting && <span className="toolbar-status">{exportProgress}</span>}
              </div>
            </div>
            <div
              className={`canvas-dropzone ${dragActive ? 'is-dragging' : ''} ${sourceZoom > 1 ? 'is-pannable' : ''}`}
              style={previewStyle}
              onPointerDown={startSourcePan}
              onPointerMove={moveSourcePan}
              onPointerUp={stopSourcePan}
              onPointerCancel={stopSourcePan}
              onDragEnter={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
            >
              <canvas ref={canvasRef} className="preview-canvas" width={CANVAS_SIZE} height={CANVAS_SIZE} />
              {!sourceMode && (
                <button type="button" className="drop-label" onClick={() => uploadInputRef.current?.click()}>
                  Load image or video / drop here
                </button>
              )}
            </div>

            {sourceMode === 'video' && (
              <div className="video-controls">
                <button type="button" className="icon-button" onClick={() => void toggleVideoPlayback()} title="Video oynat / durdur">
                  {videoPaused ? <Play size={18} /> : <Pause size={18} />}
                </button>
                <span>{readableTime(videoTime)}</span>
                <input
                  type="range"
                  min="0"
                  max={videoDuration || 0}
                  step="0.01"
                  value={videoTime}
                  onChange={(event) => void updateVideoTime(Number(event.target.value))}
                />
                <span>{readableTime(videoDuration)}</span>
                <button type="button" className="icon-button" onClick={toggleVideoMute} title="Mute / unmute">
                  {videoMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  className="volume-range"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={videoVolume}
                  onChange={(event) => updateVideoVolume(Number(event.target.value))}
                />
              </div>
            )}

            <div className="control-stack">
              <div className="layer-control-grid">
                <div className={`range-row ${activePatternTarget === 'camera' ? 'is-targeting' : ''}`}>
                  <button
                    type="button"
                    className="pattern-slot"
                    onClick={() => togglePatternTarget('camera')}
                    aria-pressed={activePatternTarget === 'camera'}
                  >
                    <span>1. Camera</span>
                    <strong>{cameraLabel}</strong>
                  </button>
                  <div className="vertical-controls">
                    <label className="vertical-control">
                      <span>density</span>
                      <input
                        aria-label="Camera density"
                        type="range"
                        min={DENSITY_MIN}
                        max={DENSITY_MAX}
                        value={cameraAmount}
                        onChange={(event) => {
                          markDraftPreview();
                          setCameraAmount(Number(event.target.value));
                        }}
                      />
                      <output>{cameraAmount}</output>
                    </label>
                    <label className="vertical-control">
                      <span>rotate</span>
                      <input
                        aria-label="Camera rotate"
                        type="range"
                        min="-45"
                        max="45"
                        step="0.1"
                        value={cameraRotationDeg}
                        onChange={(event) => {
                          markDraftPreview();
                          setCameraRotationDeg(Number(event.target.value));
                        }}
                      />
                      <output>{cameraRotationDeg.toFixed(1)}°</output>
                    </label>
                  </div>
                </div>
                <div className={`range-row ${activePatternTarget === 'screen' ? 'is-targeting' : ''}`}>
                  <button
                    type="button"
                    className="pattern-slot"
                    onClick={() => togglePatternTarget('screen')}
                    aria-pressed={activePatternTarget === 'screen'}
                  >
                    <span>2. Screen</span>
                    <strong>{screenLabel}</strong>
                  </button>
                  <div className="vertical-controls">
                    <label className="vertical-control">
                      <span>density</span>
                      <input
                        aria-label="Screen density"
                        type="range"
                        min={DENSITY_MIN}
                        max={DENSITY_MAX}
                        value={screenAmount}
                        onChange={(event) => {
                          markDraftPreview();
                          setScreenAmount(Number(event.target.value));
                        }}
                      />
                      <output>{screenAmount}</output>
                    </label>
                    <label className="vertical-control">
                      <span>rotate</span>
                      <input
                        aria-label="Screen rotate"
                        type="range"
                        min="-45"
                        max="45"
                        step="0.1"
                        value={screenRotationDeg}
                        onChange={(event) => {
                          markDraftPreview();
                          setScreenRotationDeg(Number(event.target.value));
                        }}
                      />
                      <output>{screenRotationDeg.toFixed(1)}°</output>
                    </label>
                  </div>
                </div>
              </div>
              <div className="compact-controls">
                <label>
                  mix
                  <input
                    type="range"
                    min="20"
                    max="95"
                    value={opacity}
                    onChange={(event) => {
                      markDraftPreview();
                      setOpacity(Number(event.target.value));
                    }}
                  />
                </label>
                <label>
                  Lens
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={lensDistortion}
                    onChange={(event) => {
                      markDraftPreview();
                      setLensDistortion(Number(event.target.value));
                    }}
                  />
                </label>
                <div className="segmented" aria-label="blend mode">
                  {BLEND_OPTIONS.map((mode) => (
                    <button
                      type="button"
                      key={mode.id}
                      className={blendMode === mode.id ? 'is-selected' : ''}
                      onClick={() => setBlendMode(mode.id)}
                      title={mode.title}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tone-controls">
                <label>
                  shadows
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={shadows}
                    onChange={(event) => {
                      markDraftPreview();
                      setShadows(Number(event.target.value));
                    }}
                  />
                  <output>{shadows}</output>
                </label>
                <label>
                  highlights
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={highlights}
                    onChange={(event) => {
                      markDraftPreview();
                      setHighlights(Number(event.target.value));
                    }}
                  />
                  <output>{highlights}</output>
                </label>
                <label>
                  exposure
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={exposure}
                    onChange={(event) => {
                      markDraftPreview();
                      setExposure(Number(event.target.value));
                    }}
                  />
                  <output>{exposure}</output>
                </label>
              </div>
              <div className="aberration-controls">
                <div className="color-control">
                  <span>chromatic aberration</span>
                  <input
                    type="color"
                    value={aberrationColor}
                    onChange={(event) => {
                      markDraftPreview();
                      setAberrationColor(event.target.value);
                    }}
                    aria-label="chromatic aberration color"
                  />
                </div>
                <label>
                  strength
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={aberrationStrength}
                    onChange={(event) => {
                      markDraftPreview();
                      setAberrationStrength(Number(event.target.value));
                    }}
                  />
                </label>
                <output>{aberrationStrength}</output>
              </div>
            </div>
          </div>

          <aside className="preset-pane">
            <h1>Presets</h1>
            <div className="preset-grid">
              {PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.id}
                  className={[
                    'preset-card',
                    `pattern-${preset.id}`,
                    activePatternTarget === 'camera' && cameraPattern === preset.id ? 'is-active' : '',
                    activePatternTarget === 'screen' && screenPattern === preset.id ? 'is-active' : '',
                    cameraPattern === preset.id ? 'is-camera' : '',
                    screenPattern === preset.id ? 'is-screen' : ''
                  ].join(' ')}
                  data-tags={presetTags(preset.id)}
                  onClick={() => assignPattern(preset.id)}
                  title={preset.label}
                  aria-label={preset.label}
                />
              ))}
              <button
                type="button"
                className={[
                  'preset-card',
                  'custom-card',
                  activePatternTarget === 'camera' && cameraPattern === 'custom' ? 'is-active' : '',
                  activePatternTarget === 'screen' && screenPattern === 'custom' ? 'is-active' : '',
                  cameraPattern === 'custom' ? 'is-camera' : '',
                  screenPattern === 'custom' ? 'is-screen' : ''
                ].join(' ')}
                data-tags={presetTags('custom')}
                onClick={() => patternInputRef.current?.click()}
                title="Load custom pattern"
              >
                <ImagePlus size={16} />
                <span>Custom</span>
              </button>
            </div>
          </aside>
        </div>
      </section>

      <input ref={uploadInputRef} type="file" accept="image/*,video/*" hidden onChange={handleUploadChange} />
      <input ref={patternInputRef} type="file" accept="image/*" hidden onChange={handlePatternChange} />
    </main>
  );
}

export default App;
