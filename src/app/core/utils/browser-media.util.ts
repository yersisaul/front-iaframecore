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

