// Gerstner dalğalı okean, prosedur konteyner gəmisi, neft platformaları, tüstü və köpük hissəcikləri
import * as THREE from "three";
import { Sky } from "three/addons/Sky.js";

export const WAVES = [
  // [istiqamət x, istiqamət z, dikliyi, dalğa uzunluğu (m)]
  [1.0, 0.25, 0.13, 150], [0.55, 1.0, 0.11, 88], [-0.35, 0.95, 0.09, 48], [0.95, -0.45, 0.07, 27], [-0.8, -0.25, 0.05, 14], [0.2, -1.0, 0.04, 8],
];

export function gerstner(x, z, t, amp = 1) {
  let dx = 0, dy = 0, dz = 0;
  for (const [ax, az, st, L] of WAVES) {
    const len = Math.hypot(ax, az), d = [ax / len, az / len];
    const k = (2 * Math.PI) / L, c = Math.sqrt(9.8 / k), a = (st * amp) / k;
    const f = k * (d[0] * x + d[1] * z - c * t);
    dx += d[0] * a * Math.cos(f); dy += a * Math.sin(f); dz += d[1] * a * Math.cos(f);
  }
  return [dx, dy, dz];
}

const waveGLSL = `
uniform float uTime; uniform float uAmp; uniform vec2 uOffset;
uniform vec4 uW[6];
vec3 gerstner(vec2 p, inout vec3 tangent, inout vec3 binormal){
  vec3 disp = vec3(0.0);
  for(int i=0;i<6;i++){
    vec2 d = normalize(uW[i].xy); float st = uW[i].z * uAmp; float L = uW[i].w;
    float k = 6.28318 / L; float c = sqrt(9.8 / k); float a = st / k;
    float f = k * (dot(d, p) - c * uTime);
    disp += vec3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
    tangent += vec3(-d.x*d.x*st*sin(f), d.x*st*cos(f), -d.x*d.y*st*sin(f));
    binormal += vec3(-d.x*d.y*st*sin(f), d.y*st*cos(f), -d.y*d.y*st*sin(f));
  }
  return disp;
}`;

export function createWater(sunDir) {
  const geo = new THREE.PlaneGeometry(9000, 9000, 420, 420);
  geo.rotateX(-Math.PI / 2);
  const uniforms = {
    uTime: { value: 0 }, uAmp: { value: 1 }, uOffset: { value: new THREE.Vector2() },
    uW: { value: WAVES.map((w) => new THREE.Vector4(...w)) },
    uSun: { value: sunDir.clone() }, uCam: { value: new THREE.Vector3() },
    uDeep: { value: new THREE.Color("#021826") }, uScatter: { value: new THREE.Color("#0b5a6e") },
    uSkyHorizon: { value: new THREE.Color("#c3d3df") }, uSkyZenith: { value: new THREE.Color("#3a6a98") },
    uSunColor: { value: new THREE.Color("#fff3df") }, uFog: { value: new THREE.Color("#a9bac8") },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `${waveGLSL}
      varying vec3 vWorld; varying vec3 vNormal; varying float vHeight;
      void main(){
        vec3 p = (modelMatrix * vec4(position,1.0)).xyz;
        vec3 t = vec3(1.0,0.0,0.0), b = vec3(0.0,0.0,1.0);
        float fade = 1.0 - smoothstep(1200.0, 4200.0, length(p.xz - cameraPosition.xz));
        vec3 d = gerstner(p.xz + uOffset, t, b) * fade;
        p += d; vHeight = d.y;
        vNormal = normalize(mix(vec3(0.0,1.0,0.0), normalize(cross(b, t)), fade));
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0);
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec2 uOffset; uniform vec3 uSun; uniform vec3 uDeep; uniform vec3 uScatter;
      uniform vec3 uSkyHorizon; uniform vec3 uSkyZenith; uniform vec3 uSunColor; uniform vec3 uFog; uniform float uAmp;
      varying vec3 vWorld; varying vec3 vNormal; varying float vHeight;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      vec2 dnoise(vec2 p){ float e=0.15; return vec2(noise(p+vec2(e,0))-noise(p-vec2(e,0)), noise(p+vec2(0,e))-noise(p-vec2(0,e))); }
      void main(){
        vec2 wp = vWorld.xz + uOffset;
        float dist = length(vWorld - cameraPosition);
        float detailFade = 1.0 - smoothstep(150.0, 1600.0, dist);
        vec2 n1 = dnoise(wp*0.09 + vec2(uTime*0.35, uTime*0.12));
        vec2 n2 = dnoise(wp*0.31 - vec2(uTime*0.6, -uTime*0.4));
        vec3 N = normalize(vNormal + vec3(n1.x*0.9 + n2.x*0.5, 0.0, n1.y*0.9 + n2.y*0.5) * detailFade * 0.32);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(clamp(R.y,0.0,1.0), 0.45));
        float sunAmt = max(dot(R, normalize(uSun)), 0.0);
        vec3 spec = uSunColor * (pow(sunAmt, 900.0) * 18.0 + pow(sunAmt, 90.0) * 0.9);
        float sss = pow(max(dot(V, -normalize(uSun)) * 0.5 + 0.5, 0.0), 3.0) * clamp(vHeight*0.35 + 0.4, 0.0, 1.0);
        vec3 water = mix(uDeep, uScatter, clamp(vHeight*0.18 + 0.25, 0.0, 1.0) * 0.6 + sss * 0.5);
        vec3 col = mix(water, sky, fres) + spec;
        // köpük: dalğa təpələri
        float crest = smoothstep(1.6*uAmp, 3.2*uAmp, vHeight + noise(wp*0.25 + uTime*0.2) * 1.2);
        float foamTex = smoothstep(0.45, 0.75, noise(wp*0.8 + vec2(uTime*0.5, 0.0)) * 0.6 + noise(wp*2.3) * 0.4);
        col = mix(col, vec3(0.82, 0.86, 0.86), crest * foamTex * 0.55 * detailFade);
        float fog = smoothstep(500.0, 4300.0, dist);
        col = mix(col, uFog, fog * 0.92);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function createSky(sunDir) {
  const sky = new Sky();
  sky.scale.setScalar(20000);
  const u = sky.material.uniforms;
  u.turbidity.value = 4.2; u.rayleigh.value = 1.25; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.86;
  u.sunPosition.value.copy(sunDir).multiplyScalar(1000);
  return sky;
}

function windowTexture() {
  const c = document.createElement("canvas"); c.width = 256; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#e8ebee"; g.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 7; row++) {
    const y = 22 + row * 32;
    g.fillStyle = "#1a2530"; g.fillRect(0, y, 256, 9);
    for (let x = 6; x < 256; x += 14) {
      if (Math.random() < 0.38) { g.fillStyle = `rgba(255,${190 + Math.random() * 40},120,${0.75 + Math.random() * 0.25})`; g.fillRect(x, y + 1, 8, 7); }
    }
  }
  g.fillStyle = "#0e161e"; g.fillRect(0, 0, 256, 14);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function createShip() {
  const ship = new THREE.Group();
  // Gövdə: yuxarıdan baxış konturu (arxa düz, burun iti)
  const L = 236, B = 34;
  const outline = new THREE.Shape();
  outline.moveTo(-L / 2, -B / 2); outline.lineTo(L * 0.28, -B / 2);
  outline.bezierCurveTo(L * 0.42, -B / 2, L * 0.48, -B * 0.22, L / 2, 0);
  outline.bezierCurveTo(L * 0.48, B * 0.22, L * 0.42, B / 2, L * 0.28, B / 2);
  outline.lineTo(-L / 2, B / 2); outline.lineTo(-L / 2, -B / 2);
  const hullGeo = (h) => { const g = new THREE.ExtrudeGeometry(outline, { depth: h, bevelEnabled: false, curveSegments: 18 }); g.rotateX(-Math.PI / 2); return g; };
  const red = new THREE.Mesh(hullGeo(10), new THREE.MeshStandardMaterial({ color: "#6e1b1b", roughness: 0.8 }));
  red.position.y = -11;
  const hull = new THREE.Mesh(hullGeo(11), new THREE.MeshStandardMaterial({ color: "#14202c", roughness: 0.55, metalness: 0.3 }));
  hull.position.y = -1;
  const deck = new THREE.Mesh(hullGeo(0.6), new THREE.MeshStandardMaterial({ color: "#3b4148", roughness: 0.9 }));
  deck.position.y = 10;
  ship.add(red, hull, deck);
  // ağ zolaq (gövdə yazısı yerinə)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(L * 0.7, 0.8, B + 0.3), new THREE.MeshStandardMaterial({ color: "#c9d2da", roughness: 0.6 }));
  stripe.position.set(-L * 0.1, 7.6, 0); ship.add(stripe);

  // Konteynerlər (InstancedMesh)
  const palette = ["#2f5d8a", "#9b2d2d", "#c7772b", "#2e6b4f", "#d9d9d2", "#6d6f74", "#1f3b5c", "#b0472f", "#3d7a8f", "#8a8a3c", "#5a3d7a", "#c9a23a"];
  const box = new THREE.BoxGeometry(12.0, 2.55, 2.4);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.25 });
  const slots = [];
  for (let bay = 0; bay < 13; bay++) {
    const x = -62 + bay * 12.6;
    const taper = bay > 9 ? (bay - 9) * 2 : 0;
    const rows = 13 - taper;
    const tiers = bay > 10 ? 3 + Math.floor(Math.random() * 2) : 4 + Math.floor(Math.random() * 3);
    for (let r = 0; r < rows; r++) {
      const z = (r - (rows - 1) / 2) * 2.5;
      const tierHere = Math.max(1, tiers - (Math.random() < 0.18 ? 1 + Math.floor(Math.random() * 2) : 0));
      for (let t = 0; t < tierHere; t++) slots.push([x, 11.9 + t * 2.6, z]);
    }
  }
  const inst = new THREE.InstancedMesh(box, mat, slots.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  slots.forEach(([x, y, z], i) => {
    m4.makeTranslation(x, y, z); inst.setMatrixAt(i, m4);
    col.set(palette[Math.floor(Math.random() * palette.length)]).offsetHSL(0, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08);
    inst.setColorAt(i, col);
  });
  ship.add(inst);

  // Üst tikili (yaşayış bloku + körpü)
  const winTex = windowTexture();
  const supMat = new THREE.MeshStandardMaterial({ map: winTex, roughness: 0.6, emissive: new THREE.Color("#ffb070"), emissiveMap: winTex, emissiveIntensity: 0.35 });
  const sup = new THREE.Mesh(new THREE.BoxGeometry(16, 26, 30), [new THREE.MeshStandardMaterial({ color: "#e6e9ec" }), new THREE.MeshStandardMaterial({ color: "#e6e9ec" }), new THREE.MeshStandardMaterial({ color: "#d7dce0" }), new THREE.MeshStandardMaterial({ color: "#e6e9ec" }), supMat, supMat]);
  sup.position.set(-92, 23, 0);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(9, 3.2, B + 6), new THREE.MeshStandardMaterial({ color: "#eef1f3", roughness: 0.6 }));
  wings.position.set(-90, 36.5, 0);
  const funnel = new THREE.Mesh(new THREE.BoxGeometry(9, 15, 7), new THREE.MeshStandardMaterial({ color: "#1d2a37", roughness: 0.6 }));
  funnel.position.set(-108, 22, 0);
  const band = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3, 7.2), new THREE.MeshStandardMaterial({ color: "#2ec4b6", emissive: "#0b3c36", roughness: 0.5 }));
  band.position.set(-108, 25, 0);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 14), new THREE.MeshStandardMaterial({ color: "#d0d4d8" }));
  mast.position.set(-90, 45, 0);
  const foreMast = mast.clone(); foreMast.position.set(98, 18, 0); foreMast.scale.y = 1.2;
  ship.add(sup, wings, funnel, band, mast, foreMast);

  // Naviqasiya işıqları
  const glow = glowTexture();
  const light = (color, size, pos) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.scale.setScalar(size); s.position.set(...pos); ship.add(s); return s;
  };
  const lights = {
    mast: light("#ffffff", 7, [-90, 52.5, 0]), fore: light("#ffffff", 6, [98, 27, 0]),
    port: light("#ff3030", 5, [-88, 37, B / 2 + 3]), star: light("#30ff70", 5, [-88, 37, -B / 2 - 3]),
    stern: light("#fff2d0", 4, [-L / 2 - 0.5, 12, 0]), beacon: light("#ff2a2a", 6, [-90, 53.5, 0]),
  };
  ship.userData = { L, B, lights, funnelTop: new THREE.Vector3(-108, 30, 0) };
  return ship;
}

export function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,1)"); grd.addColorStop(0.25, "rgba(255,255,255,.55)"); grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function softTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  for (let i = 0; i < 14; i++) {
    const x = 40 + Math.random() * 48, y = 40 + Math.random() * 48, r = 18 + Math.random() * 26;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, "rgba(255,255,255,.35)"); grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}

// Hissəcik sistemi (tüstü / köpük)
export class Particles {
  constructor(count, { color = "#ffffff", size = 6, additive = false, opacity = 0.6 } = {}) {
    this.count = count; this.i = 0;
    this.pos = new Float32Array(count * 3); this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count); this.max = new Float32Array(count).fill(1); this.grow = new Float32Array(count);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.alpha = new Float32Array(count); this.sz = new Float32Array(count);
    geo.setAttribute("alpha", new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute("sz", new THREE.BufferAttribute(this.sz, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: softTexture() }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uScale: { value: size } },
      vertexShader: `attribute float alpha; attribute float sz; varying float vA; uniform float uScale;
        void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = uScale * sz * (300.0 / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uTex; uniform vec3 uColor; uniform float uOpacity; varying float vA;
        void main(){ vec4 t = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(uColor, t.a * vA * uOpacity); }`,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat); this.points.frustumCulled = false;
  }
  emit(p, v, life, size = 1, grow = 1) {
    const i = this.i; this.i = (this.i + 1) % this.count;
    this.pos.set(p, i * 3); this.vel.set(v, i * 3); this.life[i] = life; this.max[i] = life; this.sz[i] = size; this.grow[i] = grow;
  }
  update(dt) {
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const k = this.life[i] / this.max[i];
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.sz[i] += this.grow[i] * dt;
      this.alpha[i] = Math.min(1, (1 - k) * 6) * k;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.alpha.needsUpdate = true; g.attributes.sz.needsUpdate = true;
  }
}

export function createPlatform() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: "#1b2026", roughness: 0.9 });
  for (const [x, z] of [[-14, -14], [14, -14], [-14, 14], [14, 14]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 40), m); leg.position.set(x, 10, z); g.add(leg);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(46, 9, 40), m); deck.position.y = 32; g.add(deck);
  const mod = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 18), m); mod.position.set(-8, 42, 6); g.add(mod);
  const derrick = new THREE.Mesh(new THREE.ConeGeometry(6, 46, 4, 1, true), new THREE.MeshStandardMaterial({ color: "#2a3038", wireframe: true }));
  derrick.position.set(10, 60, -4); g.add(derrick);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(34, 1.2, 1.2), m); boom.position.set(32, 40, 0); boom.rotation.z = 0.35; g.add(boom);
  const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: "#ff8a2a", blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  flare.scale.set(26, 34, 1); flare.position.set(47, 47, 0); g.add(flare);
  const red = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: "#ff2020", blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  red.scale.setScalar(10); red.position.set(10, 84, -4); g.add(red);
  g.userData = { flare, red };
  return g;
}

export function createClouds(sunDir) {
  const group = new THREE.Group();
  const tex = softTexture();
  for (let i = 0; i < 26; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: new THREE.Color().setHSL(0.58, 0.12, 0.78 + Math.random() * 0.15), transparent: true, opacity: 0.35 + Math.random() * 0.3, depthWrite: false, fog: false }));
    const ang = (Math.random() - 0.5) * Math.PI * 1.3 + Math.PI;
    const r = 6000 + Math.random() * 3000;
    s.position.set(Math.sin(ang) * r, 260 + Math.random() * 900, Math.cos(ang) * r);
    s.scale.set(2600 + Math.random() * 3200, 500 + Math.random() * 500, 1);
    group.add(s);
  }
  return group;
}
