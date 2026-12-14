import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Route as RouteIcon, Loader2, AlertTriangle, Check } from 'lucide-react';
import { useFishDepots } from '@/hooks/useFishQuery';
import { useDeliveryStops, useRoadRoute, useRouteDeliveries, type RouteFlow, type RouteMode } from '@/hooks/useFishDeliveries';
import { errorMessage } from '@/lib/errors';
import { routeLegs, type LatLng } from '@/lib/geo';
import { hasGoogleMaps } from '@/lib/googleRoutes';
import { todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { DeliveryStatusBadge, PrimaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle, openDatePicker } from '@/components/fish/fishUiShared';
import { RouteMap, type RouteStop } from '@/components/fish/FishMap';
import { GoogleRouteMap } from '@/components/fish/GoogleRouteMap';

// v54 — one day's deliveries on a map. "Route" asks the database to order
// the day's PLANNED deliveries nearest first from the default depot
// (fn_route_deliveries); the km shown are measured here the same way.
// v55 — with a Google Maps key the map is Google's, the order is by driving
// distance (fn_route_deliveries_by_road) and the km/minutes beside each stop
// are those of the road. Without a key, or when Google fails, v54 as before.
// v62 — flow 'v2' routes the v2 deliveries (one per schedule) by their sites.

const D = th.fish.deliveries;
const km = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));
const GOOGLE = hasGoogleMaps();

export function DeliveryRoutePanel({ flow = 'v1' }: { flow?: RouteFlow }) {
  const navigate = useNavigate();
  const [date, setDate] = useState(todayBangkok());
  const [route, setRoute] = useState('');
  const [done, setDone] = useState<{ n: number; mode: RouteMode } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: all = [], isLoading, refetch } = useDeliveryStops(date, true, flow);
  const { data: depots = [] } = useFishDepots();
  const routeIt = useRouteDeliveries(flow);

  const depot = depots.find(d => d.is_default && d.is_active) ?? null;
  const routes = useMemo(() => [...new Set(all.map(s => s.route_name).filter((r): r is string => !!r))].sort(), [all]);
  const stops = useMemo(
    () => all
      .filter(s => !route || s.route_name === route)
      .sort((a, b) => (a.stop_seq ?? 1e9) - (b.stop_seq ?? 1e9) || a.delivery_no.localeCompare(b.delivery_no)),
    [all, route],
  );
  const straight = useMemo(
    () => routeLegs(depot, stops.map(s => (s.lat !== null && s.lng !== null ? { lat: s.lat, lng: s.lng } : null))),
    [depot, stops],
  );
  // The road through the depot and every stop with a point, in the order shown.
  const roadPoints = useMemo<LatLng[]>(
    () => (GOOGLE && depot ? [depot, ...stops.filter(s => s.lat !== null && s.lng !== null).map(s => ({ lat: s.lat!, lng: s.lng! }))] : []),
    [depot, stops],
  );
  const { data: road } = useRoadRoute(roadPoints);
  const roadLegs = useMemo(() => {
    if (!road) return null;
    let k = 0;
    return stops.map(s => (s.lat === null ? null : road.legs[k++] ?? null));
  }, [road, stops]);
  const legs = roadLegs ? roadLegs.map(l => (l ? l.meters / 1000 : null)) : straight.legs;
  const mapStops: RouteStop[] = useMemo(
    () => stops.map((s, i) => ({
      key: s.delivery_id, seq: s.stop_seq ?? i + 1, label: s.customer_name,
      point: s.lat !== null && s.lng !== null ? { lat: s.lat, lng: s.lng } : null,
    })),
    [stops],
  );
  const mapDepot = useMemo(() => (depot ? { lat: depot.lat, lng: depot.lng, name: depot.name } : null), [depot]);
  const planned = stops.filter(s => s.status === 'PLANNED').length;
  const noPoint = stops.filter(s => s.lat === null).length;

  const run = async () => {
    setError(null); setDone(null);
    try {
      const r = await routeIt.mutateAsync({ date, route_name: route, depot, stops: all });
      setDone({ n: r.rows.length, mode: r.mode });
    } catch (e) { setError(errorMessage(e)); void refetch(); }
  };

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{D.routeTitle}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{D.routeDate}</span>
            <input type="date" onClick={openDatePicker} value={date} onChange={e => { setDate(e.target.value); setRoute(''); setDone(null); }} className={inputCls} style={inputStyle} />
          </label>
          <label className="block">
            <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{D.routeName}</span>
            <select value={route} onChange={e => { setRoute(e.target.value); setDone(null); }} className={inputCls} style={inputStyle}>
              <option value="">{D.routeAll}</option>
              {routes.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <PrimaryButton onClick={run} busy={routeIt.isPending} disabled={!depot || planned === 0}>
            <RouteIcon size={15} />{D.routeAuto}
          </PrimaryButton>
        </div>
      </div>
      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{GOOGLE ? D.routeHintRoad : D.routeHint}</p>
      {!depot && (
        <p className="flex items-center gap-1.5 text-xs text-amber-700" role="alert"><AlertTriangle size={13} />{D.routeNoDepot}</p>
      )}
      {done !== null && (
        <p className="flex items-center gap-1.5 text-xs text-emerald-600" role="status"><Check size={13} />{D.routeDone(done.n)}</p>
      )}
      {done?.mode === 'straight-fallback' && (
        <p className="flex items-center gap-1.5 text-xs text-amber-700" role="alert"><AlertTriangle size={13} />{D.routeFellBack}</p>
      )}
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-3">
          {GOOGLE
            ? <GoogleRouteMap depot={mapDepot} stops={mapStops} path={road?.path ?? null} />
            : <RouteMap depot={mapDepot} stops={mapStops} />}
        </div>
        <div className="lg:col-span-2 rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {isLoading ? (
            <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
          ) : stops.length === 0 ? (
            <p className="text-sm px-4 py-6" style={{ color: 'var(--text-muted)' }}>{D.routeEmpty}</p>
          ) : (
            <>
              <ol aria-label={D.routeTitle} className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {stops.map((s, i) => (
                  <li key={s.delivery_id}>
                    <button type="button" onClick={() => navigate(`/fish/deliveries/${s.delivery_id}`)} className="w-full text-left px-3 py-2.5 flex items-start gap-3 hover:bg-[var(--bg-alt)] transition-colors">
                      <span className="shrink-0 w-6 h-6 rounded-full text-xs font-semibold text-white flex items-center justify-center" style={{ backgroundColor: '#0891b2' }}>
                        {s.stop_seq ?? '–'}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{s.customer_name}</span>
                        <span className="block text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                          {s.delivery_no}{s.route_name ? ` · ${s.route_name}` : ''} · {s.delivery_address ?? '–'}
                        </span>
                      </span>
                      <span className="shrink-0 text-right space-y-1">
                        <span className="block text-xs tabular-nums" style={{ color: 'var(--text)' }}>
                          {legs[i] === null ? (s.lat === null ? D.routeNoPoint : '–') : D.routeKm(km(legs[i]!))}
                        </span>
                        <DeliveryStatusBadge status={s.status} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <div className="px-3 py-2.5 border-t text-xs space-y-1" style={{ borderColor: 'var(--border)' }}>
                {depot && (
                  <p className="font-medium tabular-nums" style={{ color: 'var(--text)' }}>
                    {road ? D.routeTotalRoad(km(road.meters / 1000), minutes(road.seconds)) : D.routeTotal(km(straight.totalKm))}
                  </p>
                )}
                {noPoint > 0 && <p className="text-amber-700">{D.routeNoPointHint(noPoint)}</p>}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
