import { skyColors, sunPosition } from './sun';

type Coord = [number, number];

export function localSun(now: Date, at: Coord | null) {
  if (at) return sunPosition(now, at[1], at[0]);
  // Without a fix, approximate a 6am to 6pm day using the device clock.
  const hour = now.getHours() + now.getMinutes() / 60;
  return { elevation: 45 * Math.cos((hour - 12) * Math.PI / 12), morning: hour < 12 };
}

export function weatherUrl(at: Coord) {
  const [lon, lat] = at;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const query = new URLSearchParams({
    latitude: lat.toFixed(1), longitude: lon.toFixed(1), current: 'cloud_cover,weather_code',
  });
  return 'https://api.open-meteo.com/v1/forecast?' + query;
}

export function cloudFraction(data: { current?: { cloud_cover?: number; weather_code?: number } }) {
  const cover = data?.current?.cloud_cover;
  if (typeof cover !== 'number' || !Number.isFinite(cover) || cover < 0 || cover > 100) return null;
  // Fog or active precipitation should obscure the disc even in patchy cloud.
  return Math.max(cover / 100, (data.current?.weather_code ?? 0) >= 45 ? 0.92 : 0);
}

// Keep the last good reading during brief outages. Never reuse it for a different area.
export function weatherFeed(changed: () => void) {
  let area: string | null = null, next = 0, expires = 0, cover = 0;
  let request: AbortController | undefined;
  function update(at: Coord | null) {
    const url = at && weatherUrl(at);
    if (area !== url) {
      request?.abort();
      area = url; next = expires = cover = 0;
    }
    if (!url || Date.now() < next) return;
    next = Date.now() + 5 * 60_000;
    const ctl = request = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    void fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const reading = cloudFraction(data);
        if (ctl.signal.aborted || reading === null) return;
        cover = reading;
        next = Date.now() + 15 * 60_000;
        expires = Date.now() + 60 * 60_000;
        changed();
      }).catch(() => { /* Time of day still works offline. */ })
      .finally(() => clearTimeout(timer));
  }
  return { update, cover: () => Date.now() < expires ? cover : 0, stop: () => request?.abort() };
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => x * x * (3 - 2 * x);

// Generate a soft cloud field once, then shade it only when conditions change.
function cloudField(w: number, h: number) {
  const field = new Float32Array(w * h);
  let seed = 741;
  for (let scale = 1; scale <= 32; scale *= 2) {
    const stride = 4 * scale + 2;
    const grid = Float32Array.from({ length: stride * (6 * scale + 2) },
      () => (seed = seed * 16807 % 2147483647) / 2147483647);
    for (let y = 0; y < h; y++) {
      const v = y * 6 * scale / h, fy = smooth(v % 1);
      for (let x = 0; x < w; x++) {
        const u = x * 4 * scale / w, fx = smooth(u % 1);
        const i = Math.floor(v) * stride + Math.floor(u);
        const a = mix(grid[i]!, grid[i+1]!, fx);
        const b = mix(grid[i+stride]!, grid[i+stride+1]!, fx);
        field[y*w+x]! += mix(a,b,fy) * 0.508 / scale;
      }
    }
  }
  return field;
}

export function skyPainter(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width, h = canvas.height;
  const layer = document.createElement('canvas');
  layer.width = 384; layer.height = 300;
  const clouds = layer.getContext('2d')!;
  let field: Float32Array | undefined;
  return (now: Date, at: Coord | null, cover: number, aspect: number) => {
    const { elevation, morning } = localSun(now, at);
    const palette = skyColors(elevation, morning);
    const day = smooth(clamp((elevation + 9) / 16));
    const night = elevation < -5;
    const gradient = ctx.createLinearGradient(0, 0, 0, h * 0.63);
    gradient.addColorStop(0, palette.top);
    gradient.addColorStop(0.37, palette.sky);
    gradient.addColorStop(1, palette.horizon);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.scale(w / (aspect*h), 1);
    const width = aspect*h;
    const x = width * (morning ? 0.47 : 0.53);
    const y = h * (night ? 0.26 : 0.50 - 0.27 * clamp(elevation / 30));
    if (night) {
      let seed = 213;
      const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
      ctx.fillStyle = '#e2edff';
      for (let i = 0; i < 80; i++) {
        ctx.globalAlpha = 0.18 + random() * 0.62;
        ctx.beginPath(); ctx.arc(random()*width,random()*h*0.48,0.5+random(),0,Math.PI*2); ctx.fill();
      }
    }
    if (night || elevation > -1) {
      ctx.globalAlpha = clamp((0.83-cover)*3) * (night ? clamp((-elevation-5)/4) : clamp((elevation+1)/3));
      const glow = ctx.createRadialGradient(x,y,0,x,y,h*(night?0.15:0.33));
      glow.addColorStop(0,night?'#b4d8ff91':'#fffcebf5');
      glow.addColorStop(0.32,night?'#a8ccff38':'#ffebbd66');
      glow.addColorStop(1,night?'#bbdfff00':'#fff4df00');
      ctx.fillStyle = glow; ctx.fillRect(0,0,width,h);
      const r = h*(night?0.023:0.032);
      ctx.fillStyle = night?'#e8f2ff':'#fffef3';
      ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
    }
    ctx.restore();
    if (cover > 0.02) {
      const { width: cw, height: ch } = layer;
      field ??= cloudField(cw,ch);
      const img = clouds.createImageData(cw,ch);
      for (let i=0; i<field.length; i++) {
        const density = smooth(clamp((field[i]! - 0.88 + cover*1.04)*5));
        const shade = clamp(0.39 + field[i]!*0.55 + (field[i]! - (field[i+cw*3] ?? field[i]!))*3);
        const light = mix(28,182,day) + shade*mix(24,76,day) - 34*cover**3;
        img.data[i*4] = light + palette.glow*36;
        img.data[i*4+1] = light + 5;
        img.data[i*4+2] = light + 14 - palette.glow*12;
        img.data[i*4+3] = 255*density*clamp(cover*4)*clamp((1.04-i/field.length)*5);
      }
      clouds.putImageData(img,0,0);
      ctx.drawImage(layer,0,0,w,h*0.65);
    }
    return { day, palette, cover };
  };
}
