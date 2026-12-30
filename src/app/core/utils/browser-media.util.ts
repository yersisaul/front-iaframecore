const SNAPSHOT_JPEG_QUALITY = 0.95;

const SLOT_VIDEO_PREFIXES = ['video-feed-', 'pip-video-feed-', 'video-feed-fullscreen-'] as const;

/** Fotograma actual de un `<video>` como dataURL (JPEG por defecto), o `null` si aún no hay imagen decodificada. */
export function captureVideoFrame(
  video: HTMLVideoElement,
  type: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = SNAPSHOT_JPEG_QUALITY
): string | null {
  if (!video.videoWidth || !video.videoHeight || typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL(type, quality);
}

/** `<video>` fuera de la vista con resolución real de decodificación (el navegador no decodifica uno oculto). */
export function createOffscreenVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  Object.assign(video.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '320px',
    height: '240px',
    opacity: '0.001',
    pointerEvents: 'none',
    zIndex: '-99999'
  });
  document.body.appendChild(video);
  return video;
}

/** Primer elemento `<video>` visible asociado al `slotId` (grilla principal, PiP o pantalla completa). */
export function findSlotVideoElement(slotId: string): HTMLVideoElement | null {
  if (typeof document === 'undefined') return null;
  for (const prefix of SLOT_VIDEO_PREFIXES) {
    const el = document.getElementById(`${prefix}${slotId}`) as HTMLVideoElement | null;
    if (el) return el;
  }
  return null;
}

/** Todos los elementos `<video>` asociados al `slotId` (incluidos los marcados con `data-slot-id`). */
export function findAllSlotVideoElements(slotId: string): HTMLVideoElement[] {
  if (typeof document === 'undefined') return [];
  const results: HTMLVideoElement[] = [];
  for (const prefix of SLOT_VIDEO_PREFIXES) {
    const el = document.getElementById(`${prefix}${slotId}`) as HTMLVideoElement | null;
    if (el) results.push(el);
  }
  const byQuery = document.querySelectorAll(`video[data-slot-id="${slotId}"]`);
  byQuery.forEach(el => {
    const video = el as HTMLVideoElement;
    if (!results.includes(video)) {
      results.push(video);
    }
  });
  return results;
}

/** Separación mínima entre campanadas (ms): una ráfaga de avisos suena una sola vez. */
export const BELL_CHIME_GAP_MS = 2000;
/** Margen para desbloquear el audio (ms): pasado ese tiempo el aviso ya no viene a cuento y no suena. */
const BELL_UNLOCK_MS = 500;
/** Dos toques (s) y parciales [múltiplo de la nota, volumen, caída en s] que dan el timbre metálico. */
const BELL_STRIKES = [0, 0.4];
const BELL_PARTIALS = [[1, 0.14, 1.2], [2, 0.07, 0.8], [2.76, 0.04, 0.5]];
const BELL_NOTE_HZ = 880;

let bellContext: AudioContext | null = null;
let lastBellAt = -Infinity;

/**
 * Campana de aviso, sintetizada para no cargar ningún archivo. El navegador no deja sonar nada hasta que el
 * usuario interactúa con la página: esos avisos se descartan en vez de acumularse.
 */
export function playBellChime(): void {
  const now = performance.now();
  if (typeof AudioContext === 'undefined' || now - lastBellAt < BELL_CHIME_GAP_MS) return;
  const ctx = bellContext ??= new AudioContext();
  ctx.resume().then(() => {
    const ready = performance.now();
    if (ready - now > BELL_UNLOCK_MS || ready - lastBellAt < BELL_CHIME_GAP_MS) return;
    lastBellAt = ready;
    for (const strike of BELL_STRIKES) {
      for (const [ratio, volume, decay] of BELL_PARTIALS) {
        const start = ctx.currentTime + strike;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.frequency.value = BELL_NOTE_HZ * ratio;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
        oscillator.connect(gain).connect(ctx.destination);
        oscillator.start(start);
        oscillator.stop(start + decay);
      }
    }
  }).catch(() => { /* Sin salida de audio: queda el aviso visual */ });
}

/** Dispara una descarga de archivo en el navegador mediante un `<a>` temporal. */
export function triggerBrowserDownload(href: string, fileName: string, openInNewTab = false): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  if (openInNewTab) {
    a.target = '_blank';
  }
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

