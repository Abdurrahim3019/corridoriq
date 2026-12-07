// Ümumi xəritə qatı: ECDIS üslublu, tam oflayn (Natural Earth 1:50m), MapLibre GL
let landCache = null;
export async function loadLand() {
  if (!landCache) {
    landCache = fetch("/static/vendor/land-50m.json").then((r) => r.json()).then((j) => {
      const g = j.features[0].geometry;
      return g.type === "MultiPolygon" ? g.coordinates : [g.coordinates];
    });
  }
  return landCache;
}

function graticule(step = 5) {
  const f = [];
  for (let lon = -180; lon <= 180; lon += step) f.push({ type: "Feature", properties: { major: lon % 30 === 0 }, geometry: { type: "LineString", coordinates: Array.from({ length: 35 }, (_, i) => [lon, -85 + i * 5]) } });
  for (let lat = -80; lat <= 80; lat += step) f.push({ type: "Feature", properties: { major: lat % 30 === 0 }, geometry: { type: "LineString", coordinates: Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat]) } });
  return { type: "FeatureCollection", features: f };
}

export const STYLE = {
  version: 8,
  sources: {
    land: { type: "geojson", data: "/static/vendor/land-50m.json" },
    borders: { type: "geojson", data: "/static/vendor/borders-50m.json" },
    grat: { type: "geojson", data: graticule() },
  },
  layers: [
    { id: "sea", type: "background", paint: { "background-color": "#03121f" } },
    { id: "grat", type: "line", source: "grat", paint: { "line-color": "#1d4d6e", "line-opacity": ["case", ["get", "major"], 0.45, 0.2], "line-width": 0.6 } },
    { id: "land-glow", type: "line", source: "land", paint: { "line-color": "#38d6ff", "line-width": 6, "line-blur": 6, "line-opacity": 0.12 } },
    { id: "land", type: "fill", source: "land", paint: { "fill-color": "#0b1925", "fill-opacity": 1 } },
    { id: "coast", type: "line", source: "land", paint: { "line-color": "#3aa3cf", "line-width": 0.9, "line-opacity": 0.55 } },
    { id: "borders", type: "line", source: "borders", paint: { "line-color": "#5c7894", "line-width": 0.6, "line-dasharray": [3, 2], "line-opacity": 0.55 } },
  ],
};

export function createMap(container, opts = {}) {
  const map = new maplibregl.Map({
    container, style: STYLE, center: opts.center || [48, 40], zoom: opts.zoom || 3.1, minZoom: 1.6, maxZoom: 9,
    attributionControl: false, dragRotate: false, pitchWithRotate: false, renderWorldCopies: false,
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Natural Earth · Open-Meteo" }));
  return new Promise((res) => map.on("load", () => { addIcons(map); res(map); }));
}

function iconCanvas(draw, size = 64) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d"); draw(g, size);
  return g.getImageData(0, 0, size, size);
}

export function addIcons(map) {
  const ship = (color) => iconCanvas((g, s) => {
    g.translate(s / 2, s / 2);
    g.shadowColor = color; g.shadowBlur = 10;
    g.fillStyle = color; g.beginPath();
    g.moveTo(0, -22); g.bezierCurveTo(9, -12, 9, 4, 8, 18); g.lineTo(-8, 18); g.bezierCurveTo(-9, 4, -9, -12, 0, -22); g.fill();
    g.shadowBlur = 0; g.fillStyle = "rgba(2,10,18,.7)"; g.fillRect(-4, 6, 8, 7);
  });
  const train = (color) => iconCanvas((g, s) => {
    g.translate(s / 2, s / 2); g.shadowColor = color; g.shadowBlur = 10; g.fillStyle = color;
    g.beginPath(); g.roundRect(-7, -20, 14, 40, 5); g.fill();
    g.shadowBlur = 0; g.fillStyle = "rgba(2,10,18,.75)";
    for (let y = -14; y < 16; y += 8) g.fillRect(-4, y, 8, 4);
  });
  for (const [k, col] of Object.entries({ low: "#36e39a", medium: "#ffb547", high: "#ff4d5e", info: "#38d6ff" })) {
    map.addImage(`ship-${k}`, ship(col), { pixelRatio: 2 });
    map.addImage(`train-${k}`, train(col), { pixelRatio: 2 });
  }
}

// Yük mövqeyini müştəri tərəfində hesablamaq (vaxt sürətləndirmə üçün)
export function hav(a, b) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function along(path, frac) {
  const lens = path.slice(1).map((p, i) => hav(path[i], p));
  const total = lens.reduce((a, b) => a + b, 0);
  let target = total * Math.max(0, Math.min(1, frac)), acc = 0;
  for (let i = 0; i < lens.length; i++) {
    if (acc + lens[i] >= target && lens[i] > 0) {
      const t = (target - acc) / lens[i], p = path[i], q = path[i + 1];
      return { pos: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], bearing: bearing(p, q), idx: i };
    }
    acc += lens[i];
  }
  const n = path.length;
  return { pos: path[n - 1], bearing: bearing(path[n - 2], path[n - 1]), idx: n - 2 };
}

export function bearing(p, q) {
  const toR = Math.PI / 180;
  const y = Math.sin((q[0] - p[0]) * toR) * Math.cos(q[1] * toR);
  const x = Math.cos(p[1] * toR) * Math.sin(q[1] * toR) - Math.sin(p[1] * toR) * Math.cos(q[1] * toR) * Math.cos((q[0] - p[0]) * toR);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// segmentlər + keçən gün → mövqe (serverdəki tracking.position ilə eyni məntiq)
export function positionAt(ship, elapsed) {
  let t = 0;
  for (let i = 0; i < ship.segments.length; i++) {
    const s = ship.segments[i];
    const delay = (s.risk?.extra_delay || 0);
    const dwell = s.dwell, dur = s.days + dwell + delay;
    if (elapsed <= t + dur) {
      const inside = elapsed - t;
      if (inside < dwell + delay * 0.5) { const a = along(s.path, 0); return { ...a, seg: i, state: "waiting", mode: s.mode, done: t }; }
      const frac = (inside - dwell - delay * 0.5) / Math.max(s.days + delay * 0.5, 0.01);
      const a = along(s.path, frac);
      return { ...a, seg: i, state: "moving", mode: s.mode, frac };
    }
    t += dur;
  }
  const last = ship.segments[ship.segments.length - 1];
  return { pos: last.path[last.path.length - 1], bearing: 0, seg: ship.segments.length - 1, state: "arrived", mode: last.mode };
}

export function lineFC(coords, props = {}) {
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords } }] };
}

export function portMarker(map, node, cls = "") {
  const el = document.createElement("div");
  el.className = "port-mk " + cls;
  el.innerHTML = `<i></i><span>${node.name}</span>`;
  return new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([node.lon, node.lat]).addTo(map);
}
