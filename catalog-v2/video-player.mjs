/** Native first-party player with explicit waiting/error states and request cancellation. */
export function mountProductVideo(stage, { url, poster, title }) {
  const video = document.createElement('video');
  video.controls = true; video.playsInline = true; video.preload = 'metadata';
  video.setAttribute('aria-label', title);
  if (poster) video.poster = poster;
  const status = document.createElement('div');
  status.className = 'catalog-video-status'; status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const spinner = document.createElement('span'); spinner.className = 'catalog-video-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  const retry = document.createElement('button'); retry.type = 'button';
  retry.textContent = 'تلاش دوباره برای ویدئو'; retry.hidden = true;
  status.append(spinner, text, retry); stage.append(video, status);
  let disposed = false;
  const waiting = () => {
    if (disposed) return;
    status.hidden = false; retry.hidden = true; spinner.hidden = false;
    text.textContent = 'در حال بارگذاری ویدئو…'; stage.setAttribute('aria-busy', 'true');
  };
  const ready = () => {
    if (disposed) return;
    status.hidden = true; stage.setAttribute('aria-busy', 'false');
  };
  const failed = () => {
    if (disposed) return;
    status.hidden = false; retry.hidden = false; spinner.hidden = true;
    text.textContent = 'ویدئو بارگذاری نشد. دوباره تلاش کنید.';
    stage.setAttribute('aria-busy', 'false');
  };
  const handlers = { loadstart: waiting, waiting, stalled: waiting, seeking: waiting,
    loadedmetadata: ready, canplay: ready, playing: ready, seeked: ready, error: failed };
  for (const [name, handler] of Object.entries(handlers)) video.addEventListener(name, handler);
  retry.addEventListener('click', () => { waiting(); video.load(); });
  waiting(); video.src = url;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const [name, handler] of Object.entries(handlers)) video.removeEventListener(name, handler);
    video.pause(); video.removeAttribute('src'); video.load();
    video.remove(); status.remove(); stage.removeAttribute('aria-busy');
  };
}
