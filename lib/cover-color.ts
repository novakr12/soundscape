import { extractAmbientColor } from "./ambient-color";
import { releaseCanvas } from "./cover-canvas";
import { sizedCover } from "./cover-size";

const SAMPLE_SIZE = 24;
const MAX_CACHED_TINTS = 100;
const tintCache = new Map<string, string | null>();

function rememberTint(url: string, color: string | null) {
  if (tintCache.size >= MAX_CACHED_TINTS) {
    const oldest = tintCache.keys().next().value;
    if (oldest !== undefined) tintCache.delete(oldest);
  }
  tintCache.set(url, color);
}

export function cachedCoverColor(src: string): string | null | undefined {
  const url = sizedCover(src, 48) ?? src;
  return tintCache.has(url) ? (tintCache.get(url) ?? null) : undefined;
}

let sampleCanvas: HTMLCanvasElement | null = null;
let sampleContext: CanvasRenderingContext2D | null = null;

function getSampleSurface() {
  if (!sampleCanvas) {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true }) ?? canvas.getContext("2d");
    if (!context) {
      releaseCanvas(canvas);
      return null;
    }
    sampleCanvas = canvas;
    sampleContext = context;
  }
  return sampleContext ? { canvas: sampleCanvas, context: sampleContext } : null;
}

function sampleImageData(source: CanvasImageSource): string | null {
  const surface = getSampleSurface();
  if (!surface) return null;
  try {
    surface.context.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    surface.context.drawImage(source, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = surface.context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
    return extractAmbientColor(data);
  } catch {
    releaseCanvas(surface.canvas);
    sampleCanvas = null;
    sampleContext = null;
    return null;
  }
}

export async function sampleCoverColor(src: string, signal: AbortSignal): Promise<string | null> {
  const url = sizedCover(src, 48) ?? src;
  if (tintCache.has(url)) return tintCache.get(url) ?? null;

  let color: string | null = null;
  const inCanvasShell = (window as Window & { soundscapeCanvasCovers?: boolean }).soundscapeCanvasCovers === true;
  try {
    let decoded = false;
    if (typeof createImageBitmap === "function") {
      try {
        const response = await fetch(url, { signal });
        if (response.ok && !signal.aborted) {
          const blob = await response.blob();
          if (!signal.aborted) {
            const bitmap = await createImageBitmap(blob);
            try {
              if (!signal.aborted) {
                color = sampleImageData(bitmap);
                decoded = true;
              }
            } finally {
              bitmap.close();
            }
          }
        }
      } catch {
        // Fall through below when Image fallback is safe
      }
    }
    if (!decoded && !inCanvasShell && !signal.aborted) {
      color = await new Promise<string | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const cleanup = () => {
          signal.removeEventListener("abort", onAbort);
          img.onload = null;
          img.onerror = null;
        };
        const onAbort = () => {
          cleanup();
          resolve(null);
        };
        img.onload = () => {
          cleanup();
          resolve(sampleImageData(img));
        };
        img.onerror = () => {
          cleanup();
          resolve(null);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        img.src = url;
      });
    }
  } catch {
    color = null;
  }

  if (!signal.aborted) rememberTint(url, color);
  return color;
}
