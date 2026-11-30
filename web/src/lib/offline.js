export function registerServiceWorker() {
  if (import.meta.env.DEV) return;
  navigator.serviceWorker?.register(`${import.meta.env.BASE_URL}sw.js`);
}
