import { useEffect, useRef, useState } from 'react';
import { BANGKOK, type LatLng } from '@/lib/geo';
import { GOOGLE_MAPS_KEY } from '@/lib/googleRoutes';
import { loadGoogleMaps, onGoogleAuthFailure } from '@/lib/googleMaps';
import type { RouteStop } from '@/components/fish/FishMap';
import { th } from '@/i18n/th';

// v55 — the route on a Google map: depot, each stop numbered in order, and
// the road the van drives (from the Routes API). Results from Google are only
// ever drawn on Google's own map. With no road line (too many stops, or
// Google did not answer) the stops are joined by a faint straight line.

const G = th.fish.geo;
const DEPOT_COLOR = '#0f766e';
const STOP_COLOR = '#0891b2';

function circle(color: string, scale: number): google.maps.Symbol {
  return { path: google.maps.SymbolPath.CIRCLE, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, scale };
}

export function GoogleRouteMap({ depot, stops, path, height = 360 }: {
  depot: (LatLng & { name: string }) | null;
  stops: RouteStop[];
  path: LatLng[] | null;
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const drawn = useRef<(google.maps.Marker | google.maps.Polyline)[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => onGoogleAuthFailure(() => setFailed(true)), []);

  useEffect(() => {
    let live = true;
    loadGoogleMaps(GOOGLE_MAPS_KEY)
      .then(async () => {
        const { Map } = await google.maps.importLibrary('maps') as google.maps.MapsLibrary;
        await google.maps.importLibrary('marker');
        if (!live || !el.current) return;
        map.current = new Map(el.current, {
          center: BANGKOK, zoom: 11, mapTypeControl: false, streetViewControl: false,
          fullscreenControl: true, gestureHandling: 'cooperative', clickableIcons: false,
        });
        setReady(true);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    drawn.current.forEach(o => o.setMap(null));
    drawn.current = [];
    const bounds = new google.maps.LatLngBounds();
    const line: LatLng[] = [];
    if (depot) {
      drawn.current.push(new google.maps.Marker({
        map: m, position: depot, title: `${G.depot}: ${depot.name}`, zIndex: 2,
        icon: circle(DEPOT_COLOR, 13), label: { text: '⌂', color: '#fff', fontSize: '13px', fontWeight: '600' },
      }));
      bounds.extend(depot); line.push(depot);
    }
    for (const s of [...stops].sort((a, b) => a.seq - b.seq)) {
      if (!s.point) continue;
      drawn.current.push(new google.maps.Marker({
        map: m, position: s.point, title: `${s.seq}. ${s.label}`, zIndex: 3,
        icon: circle(STOP_COLOR, 11), label: { text: String(s.seq), color: '#fff', fontSize: '12px', fontWeight: '600' },
      }));
      bounds.extend(s.point); line.push(s.point);
    }
    if (path && path.length > 1) {
      drawn.current.push(new google.maps.Polyline({ map: m, path, strokeColor: STOP_COLOR, strokeWeight: 4, strokeOpacity: 0.85 }));
      path.forEach(p => bounds.extend(p));
    } else if (line.length > 1) {
      drawn.current.push(new google.maps.Polyline({ map: m, path: line, strokeColor: STOP_COLOR, strokeWeight: 2, strokeOpacity: 0.4 }));
    }
    if (!bounds.isEmpty()) {
      m.fitBounds(bounds, 30);
      google.maps.event.addListenerOnce(m, 'idle', () => { if ((m.getZoom() ?? 0) > 15) m.setZoom(15); });
    }
  }, [ready, depot, stops, path]);

  return (
    <div className="relative rounded-xl border overflow-hidden" style={{ height, borderColor: 'var(--border)' }}>
      <div ref={el} role="application" aria-label={G.routeMapLabel} className="absolute inset-0" />
      {failed && (
        <p role="alert" className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>
          {G.googleFailed}
        </p>
      )}
    </div>
  );
}
