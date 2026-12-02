import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BANGKOK, fmtCoord, parseLatLng, type LatLng } from '@/lib/geo';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { th } from '@/i18n/th';

// v54 — OpenStreetMap through Leaflet. Only map tiles for the area on screen
// are fetched from OSM; no address or customer data leaves the app. Markers
// are drawn as HTML (divIcon), so no marker images need bundling.

const G = th.fish.geo;
const TILES = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

function baseMap(el: HTMLElement, center: LatLng, zoom: number) {
  const map = L.map(el, { center: [center.lat, center.lng], zoom, scrollWheelZoom: false });
  L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
  return map;
}

function pin(label: string, color: string, size = 26) {
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#fff;`
      + `border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;`
      + `justify-content:center;font:600 12px/1 system-ui,sans-serif">${label}</div>`,
  });
}

const DEPOT_COLOR = '#0f766e';
const STOP_COLOR = '#0891b2';

/**
 * Pick a point: click the map, drag the pin, or type lat/lng. Reports
 * `undefined` while the typed text is not a valid pair, `null` when cleared.
 */
export function PointPicker({ value, onChange, height = 240 }: {
  value: LatLng | null;
  onChange: (p: LatLng | null | undefined) => void;
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const change = useRef(onChange);
  useEffect(() => { change.current = onChange; }, [onChange]);
  const [lat, setLat] = useState(value ? fmtCoord(value.lat) : '');
  const [lng, setLng] = useState(value ? fmtCoord(value.lng) : '');
  const [bad, setBad] = useState(false);

  const place = (p: LatLng | null) => {
    const m = map.current;
    if (!m) return;
    if (!p) { marker.current?.remove(); marker.current = null; return; }
    if (marker.current) marker.current.setLatLng([p.lat, p.lng]);
    else {
      marker.current = L.marker([p.lat, p.lng], { icon: pin('', STOP_COLOR, 22), draggable: true }).addTo(m);
      marker.current.on('dragend', () => {
        const ll = marker.current!.getLatLng();
        pick({ lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.toFixed(6)) });
      });
    }
  };
  const pick = (p: LatLng) => {
    setLat(fmtCoord(p.lat)); setLng(fmtCoord(p.lng)); setBad(false);
    place(p);
    change.current(p);
  };
  const pickRef = useRef(pick);
  useEffect(() => { pickRef.current = pick; });

  useEffect(() => {
    if (!el.current) return;
    const m = baseMap(el.current, value ?? BANGKOK, value ? 15 : 11);
    map.current = m;
    m.on('click', e => pickRef.current({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) }));
    if (value) place(value);
    return () => { m.remove(); map.current = null; marker.current = null; };
    // The map is built once; later changes go through pick/place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typed = (nextLat: string, nextLng: string) => {
    setLat(nextLat); setLng(nextLng);
    const r = parseLatLng(nextLat, nextLng);
    setBad(!r.ok);
    if (!r.ok) { change.current(undefined); return; }
    place(r.value);
    if (r.value) map.current?.panTo([r.value.lat, r.value.lng]);
    change.current(r.value);
  };

  return (
    <div className="space-y-2">
      <div ref={el} role="application" aria-label={G.mapLabel} className="isolate rounded-lg border overflow-hidden" style={{ height, borderColor: 'var(--border)' }} />
      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{G.pickHint}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{G.lat}</span>
          <input inputMode="decimal" value={lat} onChange={e => typed(e.target.value, lng)} placeholder="13.756300" className={`${inputCls} font-mono`} style={inputStyle} />
        </label>
        <label className="block">
          <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{G.lng}</span>
          <input inputMode="decimal" value={lng} onChange={e => typed(lat, e.target.value)} placeholder="100.501800" className={`${inputCls} font-mono`} style={inputStyle} />
        </label>
      </div>
      {bad && <p className="text-xs text-red-500" role="alert">{G.invalid}</p>}
      {(lat || lng) && (
        <button type="button" onClick={() => typed('', '')} className="text-xs underline" style={{ color: 'var(--text-muted)' }}>{G.clear}</button>
      )}
    </div>
  );
}

export type RouteStop = { key: string; seq: number; label: string; point: LatLng | null };

/** The depot, each stop numbered in order, and the line the van drives. */
export function RouteMap({ depot, stops, height = 360 }: {
  depot: (LatLng & { name: string }) | null;
  stops: RouteStop[];
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const m = baseMap(el.current, BANGKOK, 11);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    return () => { m.remove(); map.current = null; layer.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const path: L.LatLngExpression[] = [];
    if (depot) {
      L.marker([depot.lat, depot.lng], { icon: pin('⌂', DEPOT_COLOR, 30), title: depot.name })
        .bindTooltip(`${G.depot}: ${depot.name}`).addTo(g);
      path.push([depot.lat, depot.lng]);
    }
    for (const s of [...stops].sort((a, b) => a.seq - b.seq)) {
      if (!s.point) continue;
      L.marker([s.point.lat, s.point.lng], { icon: pin(String(s.seq), STOP_COLOR), title: s.label })
        .bindTooltip(`${s.seq}. ${s.label}`).addTo(g);
      path.push([s.point.lat, s.point.lng]);
    }
    if (path.length > 1) L.polyline(path, { color: STOP_COLOR, weight: 3, opacity: 0.8, dashArray: '6 6' }).addTo(g);
    if (path.length > 0) m.fitBounds(L.latLngBounds(path), { padding: [30, 30], maxZoom: 15 });
  }, [depot, stops]);

  // `isolate` keeps Leaflet's panes (z-index 400-1000) inside the map, under any modal.
  return <div ref={el} role="application" aria-label={G.routeMapLabel} className="isolate rounded-xl border overflow-hidden" style={{ height, borderColor: 'var(--border)' }} />;
}
