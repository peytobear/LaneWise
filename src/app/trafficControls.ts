import type { GeoJSONSource, Map as GLMap } from 'maplibre-gl';
import type { NavRoute } from '../providers/types';
import type { LonLat } from '../geo/geo';

type Control = 'traffic-light' | 'stop-sign';

/** One high-resolution sprite per type. All three lenses are static, with no live phase. */
function sprite(kind: Control) {
  const canvas = document.createElement('canvas');
  canvas.width = 80;
  canvas.height = 88;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.translate(20, 22);
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0, 10, 25, .48)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  const outline = new Path2D();
  if (kind === 'traffic-light') {
    outline.roundRect(-9, -18, 18, 36, 5);
  } else {
    for (let i = 0; i < 8; i++) {
      const a = (2 * i + 1) * Math.PI / 8;
      outline.lineTo(17 * Math.cos(a), 17 * Math.sin(a));
    }
    outline.closePath();
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 4;
  ctx.stroke(outline);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = kind === 'traffic-light' ? '#171e29' : '#ce1723';
  ctx.fill(outline);
  if (kind === 'traffic-light') {
    ['#ff5048', '#ffcb38', '#35da89'].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, (i - 1) * 11, 4.35, 0, Math.PI * 2);
      ctx.fill();
    });
  } else {
    ctx.scale(0.88, 0.88);
    ctx.lineWidth = 1.4;
    ctx.stroke(outline);
    ctx.fillStyle = 'white';
    ctx.textAlign = 'center';
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.fillText('STOP', 0, 4.3, 28);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function installControls(map: GLMap) {
  for (const kind of ['traffic-light', 'stop-sign'] as const) {
    if (!map.hasImage(kind)) map.addImage(kind, sprite(kind), { pixelRatio: 2 });
  }
  map.addSource('controls', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'route-controls', source: 'controls', type: 'symbol', minzoom: 13,
    layout: {
      'icon-image': ['get', 'kind'],
      'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport',
      // A diagonal offset keeps both legs of a right-angle turn visible.
      'icon-offset': [31, -28], 'icon-overlap': 'always', 'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.62, 16, 1],
    },
  });
}

export function controlPoints(route?: NavRoute) {
  const points: { kind: Control; coord: LonLat }[] = [];
  route?.model.approaches.forEach((a, i) => {
    const coord = route.approachCoords[i];
    if (a.signal && coord) points.push({ kind: 'traffic-light', coord });
  });
  for (const coord of route?.stopSigns ?? []) points.push({ kind: 'stop-sign', coord });
  return points;
}

export function drawControls(map: GLMap, route?: NavRoute) {
  const src = map.getSource('controls') as GeoJSONSource | undefined;
  src?.setData({
    type: 'FeatureCollection',
    features: controlPoints(route).map(({ kind, coord }) => ({
      type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates: coord },
    })),
  });
}
