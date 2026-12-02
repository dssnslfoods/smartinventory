// v55 — load the Google Maps JavaScript API once, on the first map that needs
// it. Thai labels, Thailand region. A key Google refuses (wrong domain,
// billing off) calls window.gm_authFailure; listeners hear about it here.

let loading: Promise<void> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

declare global {
  interface Window {
    __fishGoogleMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

export function loadGoogleMaps(key: string): Promise<void> {
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    if (typeof window.google?.maps?.importLibrary === 'function') { resolve(); return; }
    window.__fishGoogleMapsReady = () => resolve();
    window.gm_authFailure = () => {
      authFailed = true;
      authListeners.forEach(l => l());
    };
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({
      key, v: 'weekly', language: 'th', region: 'TH', loading: 'async', callback: '__fishGoogleMapsReady',
    }).toString();
    s.async = true;
    s.onerror = () => { loading = null; s.remove(); reject(new Error('Google Maps failed to load')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** Calls back when Google refuses the key; returns the unsubscribe. */
export function onGoogleAuthFailure(listener: () => void): () => void {
  if (authFailed) listener();
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
}
