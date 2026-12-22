import * as THREE from 'three';
import { AudioSys } from './audio.js';

// =====================================================================
//  VELOCITY RUSH – a 3D street racer
//  Physics: bicycle vehicle model, Pacejka "magic formula" tyres,
//  dynamic weight transfer, friction circle, torque curve, 6-speed
//  auto gearbox, aero drag, rolling resistance, handbrake, nitrous.
// =====================================================================

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const rand = (a, b) => a + Math.random() * (b - a);

const TOTAL_LAPS = 3;
const ROAD_W = 18;               // road width (m)
const WALL_OFF = ROAD_W / 2 + 1.7; // barrier distance from centre line
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

// ---------------------------------------------------------------------
// Renderer / scene
// ---------------------------------------------------------------------
const canvas = $('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('loading').innerHTML = '<div style="text-align:center;padding:20px;line-height:1.6">WebGL is not available on this device/browser.<br><small>Open the game in Chrome, or enable hardware acceleration.</small></div>';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 7000);

const SUN_DIR = new THREE.Vector3(0.55, 0.42, -0.65).normalize();
const COL_TOP = new THREE.Color('#2f6fd0');
const COL_HORIZON = new THREE.Color('#e9d6bd');
const COL_GROUND = new THREE.Color('#6b6650');
const COL_SUN = new THREE.Color('#fff0d0');
scene.fog = new THREE.Fog(COL_HORIZON.clone(), 180, 2300);

// ---------- sky ----------
function makeSky(radius) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      topColor: { value: COL_TOP }, horizonColor: { value: COL_HORIZON },
      groundColor: { value: COL_GROUND }, sunColor: { value: COL_SUN }, sunDir: { value: SUN_DIR },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      uniform vec3 topColor, horizonColor, groundColor, sunColor, sunDir; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir); float h = d.y; vec3 col;
        if (h > 0.0) col = mix(horizonColor, topColor, pow(h, 0.42));
        else col = mix(horizonColor, groundColor, clamp(pow(-h, 0.35), 0.0, 1.0));
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * (pow(sd, 1200.0) * 30.0 + pow(sd, 60.0) * 0.5 + pow(sd, 6.0) * 0.18);
        // soft cloud band
        float c = sin(d.x * 9.0 + d.z * 4.0) * sin(d.z * 11.0 - d.x * 3.0) * 0.5 + 0.5;
        col = mix(col, vec3(1.0, 0.97, 0.93), smoothstep(0.55, 0.95, c) * smoothstep(0.02, 0.18, h) * (1.0 - smoothstep(0.25, 0.6, h)) * 0.35);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}
const sky = makeSky(5000);
scene.add(sky);

// image based lighting from the same sky (reflections on car paint)
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(makeSky(100));
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  pmrem.dispose();
}

// ---------- lights ----------
const hemi = new THREE.HemisphereLight('#cfe0ff', '#5a4c38', 0.55);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff0dc', 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const SC = sun.shadow.camera;
SC.left = -55; SC.right = 55; SC.top = 55; SC.bottom = -55; SC.near = 1; SC.far = 600;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ---------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------
function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  return t;
}
function speckle(g, w, h, n, colors, size = 1.5) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[(Math.random() * colors.length) | 0];
    g.globalAlpha = Math.random() * 0.5 + 0.2;
    const s = Math.random() * size + 0.5;
    g.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
  g.globalAlpha = 1;
}

const ROAD_TEX_LEN = 24; // metres per texture repeat
const asphaltTex = canvasTex(512, 1024, (g, w, h) => {
  g.fillStyle = '#3b3b3e'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 60000, ['#2a2a2c', '#4a4a4d', '#555559', '#303033', '#616166']);
  // worn darker wheel tracks
  for (const u of [0.17, 0.33, 0.67, 0.83]) {
    const gr = g.createLinearGradient((u - 0.06) * w, 0, (u + 0.06) * w, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(10,10,12,0.28)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect((u - 0.06) * w, 0, 0.12 * w, h);
  }
  // cracks / patches
  g.strokeStyle = 'rgba(15,15,15,0.5)'; g.lineWidth = 1.2;
  for (let i = 0; i < 14; i++) {
    g.beginPath(); let x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += rand(-25, 25); y += rand(-30, 30); g.lineTo(x, y); }
    g.stroke();
  }
  // edge lines
  g.fillStyle = '#e8e8e2';
  g.fillRect(w * 0.025, 0, w * 0.018, h);
  g.fillRect(w * (1 - 0.043), 0, w * 0.018, h);
  // centre dashes (6m on, 6m off) and lane dashes
  g.fillStyle = '#efe9d8';
  g.fillRect(w * 0.494, 0, w * 0.012, h * 0.4);
  g.fillStyle = 'rgba(235,235,230,0.85)';
  g.fillRect(w * 0.247, h * 0.5, w * 0.008, h * 0.18);
  g.fillRect(w * 0.745, h * 0.5, w * 0.008, h * 0.18);
  speckle(g, w, h, 8000, ['#3b3b3e', '#2f2f31'], 2);
});

const grassTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#4f6b2e'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 30; i++) {
    const gr = g.createRadialGradient(rand(0, w), rand(0, h), 0, rand(0, w), rand(0, h), rand(40, 140));
    gr.addColorStop(0, Math.random() < 0.5 ? 'rgba(110,120,50,0.35)' : 'rgba(40,70,25,0.35)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }
  speckle(g, w, h, 70000, ['#5f7d34', '#3f5a22', '#6e8a3c', '#476326', '#7c8c45', '#384f1f'], 2);
});
grassTex.repeat.set(700, 700);

const curbTex = canvasTex(64, 128, (g, w, h) => {
  g.fillStyle = '#d42020'; g.fillRect(0, 0, w, h / 2);
  g.fillStyle = '#f2f2f2'; g.fillRect(0, h / 2, w, h / 2);
  speckle(g, w, h, 900, ['#999', '#a11'], 1.5);
});

const wallTex = canvasTex(256, 128, (g, w, h) => {
  g.fillStyle = '#b9b7b1'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 9000, ['#9d9b95', '#cfccc5', '#8a8882'], 2);
  g.fillStyle = 'rgba(60,55,50,0.25)'; g.fillRect(0, h * 0.86, w, h * 0.14); // dirt at bottom
  g.fillStyle = '#e8e6e0'; g.fillRect(0, 0, w, h * 0.06);
  g.fillStyle = 'rgba(40,40,40,0.5)'; g.fillRect(w - 2, 0, 2, h); // joints
  // sponsor stripe
  g.fillStyle = '#1d3f8f'; g.fillRect(0, h * 0.3, w, h * 0.22);
  g.fillStyle = '#ffd200'; g.font = 'bold 26px Arial'; g.fillText('VELOCITY', 40, h * 0.48);
});

const windowTex = canvasTex(256, 512, (g, w, h) => {
  g.fillStyle = '#8f8a84'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 5000, ['#7d7873', '#a29d96'], 2);
  const cols = 6, rows = 16;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const v = Math.random();
    g.fillStyle = v < 0.15 ? '#c9d8e6' : v < 0.6 ? '#2d3a48' : '#46596b';
    g.fillRect(c * (w / cols) + 7, r * (h / rows) + 7, w / cols - 14, h / rows - 12);
  }
});

const checkerTex = canvasTex(256, 64, (g, w, h) => {
  const s = 16;
  for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
    g.fillStyle = ((x + y) / s) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x, y, s, s);
  }
});

const softTex = canvasTex(64, 64, (g, w, h) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}, false);

const blobTex = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
}, false);

// ---------------------------------------------------------------------
// Track
// ---------------------------------------------------------------------
const TRACK_PTS = [[0, 0], [0, -400], [60, -600], [250, -680], [450, -620], [520, -450], [420, -300], [380, -150],
  [500, 0], [700, 80], [760, 280], [650, 420], [420, 420], [250, 330], [120, 380], [40, 250]];
const TS = 1.3;
const curve = new THREE.CatmullRomCurve3(TRACK_PTS.map((p) => new THREE.Vector3(p[0] * TS, 0, p[1] * TS)), true, 'centripetal');
const N = 2600;
const spaced = curve.getSpacedPoints(N);
const TX = new Float32Array(N), TZ = new Float32Array(N);
const FX = new Float32Array(N), FZ = new Float32Array(N); // forward tangent
const LX = new Float32Array(N), LZ = new Float32Array(N); // left normal
for (let i = 0; i < N; i++) { TX[i] = spaced[i].x; TZ[i] = spaced[i].z; }
let TRACK_LEN = 0;
for (let i = 0; i < N; i++) {
  const a = (i - 1 + N) % N, b = (i + 1) % N;
  let fx = TX[b] - TX[a], fz = TZ[b] - TZ[a];
  const l = Math.hypot(fx, fz); fx /= l; fz /= l;
  FX[i] = fx; FZ[i] = fz; LX[i] = fz; LZ[i] = -fx;
  TRACK_LEN += Math.hypot(TX[b] - TX[i], TZ[b] - TZ[i]);
}
const DS = TRACK_LEN / N;

// curvature -> speed limit (used by AI)
const SPEED_LIM = new Float32Array(N);
{
  const K = 6;
  for (let i = 0; i < N; i++) {
    const a = (i - K + N) % N, b = (i + K) % N;
    const da = Math.abs(wrapAngle(Math.atan2(FX[b], FZ[b]) - Math.atan2(FX[a], FZ[a])));
    const k = da / (2 * K * DS);
    SPEED_LIM[i] = Math.min(88, Math.sqrt((0.8 * 9.81) / Math.max(k, 1e-5)));
  }
  const decel = 7.2;
  for (let pass = 0; pass < 2; pass++)
    for (let i = N - 1; i >= 0; i--) {
      const nx = SPEED_LIM[(i + 1) % N];
      SPEED_LIM[i] = Math.min(SPEED_LIM[i], Math.sqrt(nx * nx + 2 * decel * DS));
    }
}

function nearestIndex(x, z, hint, win = 25) {
  let best = hint, bd = Infinity;
  if (hint < 0) {
    for (let i = 0; i < N; i += 2) { const d = (TX[i] - x) ** 2 + (TZ[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    hint = best; win = 4;
  }
  for (let k = -win; k <= win; k++) {
    const i = (hint + k + N) % N;
    const d = (TX[i] - x) ** 2 + (TZ[i] - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function distToTrack(x, z) {
  let bd = Infinity;
  for (let i = 0; i < N; i += 6) { const d = (TX[i] - x) ** 2 + (TZ[i] - z) ** 2; if (d < bd) bd = d; }
  return Math.sqrt(bd);
}

// strip geometry along the track: two lateral offsets/heights
function trackStrip(lA, yA, lB, yB, vLen, uA = 0, uB = 1) {
  const pos = [], uv = [], idx = [];
  let dist = 0;
  for (let j = 0; j <= N; j++) {
    const i = j % N;
    if (j > 0) { const p = (j - 1) % N; dist += Math.hypot(TX[i] - TX[p], TZ[i] - TZ[p]); }
    pos.push(TX[i] + LX[i] * lA, yA, TZ[i] + LZ[i] * lA, TX[i] + LX[i] * lB, yB, TZ[i] + LZ[i] * lB);
    uv.push(uA, dist / vLen, uB, dist / vLen);
    if (j < N) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ground
const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, envMapIntensity: 0.6 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// gravel/dirt verge just outside the barrier
const vergeMat = new THREE.MeshStandardMaterial({ color: '#7a6f5c', roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, envMapIntensity: 0.5 });
for (const s of [1, -1]) {
  const m = new THREE.Mesh(trackStrip(s * (WALL_OFF + 3), 0.015, s * (ROAD_W / 2), 0.015, 10), vergeMat);
  m.receiveShadow = true; scene.add(m);
}

const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.82, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, envMapIntensity: 0.7 });
const road = new THREE.Mesh(trackStrip(ROAD_W / 2, 0.03, -ROAD_W / 2, 0.03, ROAD_TEX_LEN), roadMat);
road.receiveShadow = true;
scene.add(road);

const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3 });
for (const s of [1, -1]) {
  const m = new THREE.Mesh(trackStrip(s * (ROAD_W / 2 + 1.3), 0.06, s * (ROAD_W / 2 - 0.1), 0.05, 3), curbMat);
  m.receiveShadow = true; scene.add(m);
}

const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.85, side: THREE.DoubleSide });
for (const s of [1, -1]) {
  const off = s * WALL_OFF;
  const m = new THREE.Mesh(trackStrip(off, 1.05, off, 0, 6), wallMat);
  m.castShadow = true; m.receiveShadow = true; scene.add(m);
  const top = new THREE.Mesh(trackStrip(off - 0.2 * s, 1.05, off + 0.2 * s, 1.05, 6), new THREE.MeshStandardMaterial({ color: '#d8d6d0', roughness: 0.9 }));
  scene.add(top);
}

// start / finish line + gantry
{
  const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, 2), new THREE.MeshStandardMaterial({ map: checkerTex, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4 }));
  line.rotation.x = -Math.PI / 2;
  line.rotation.z = Math.atan2(FX[0], FZ[0]);
  line.position.set(TX[0], 0.04, TZ[0]);
  scene.add(line);
  const h = Math.atan2(FX[0], FZ[0]);
  const gantry = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#2a2d33', metalness: 0.7, roughness: 0.4 });
  for (const s of [1, -1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.8, 9, 0.8), steel);
    p.position.set(s * (WALL_OFF + 0.8), 4.5, 0); p.castShadow = true; gantry.add(p);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(WALL_OFF * 2 + 2.4, 1.8, 0.6), new THREE.MeshStandardMaterial({ map: checkerTex, roughness: 0.6 }));
  beam.position.y = 8.6; beam.castShadow = true; gantry.add(beam);
  gantry.position.set(TX[0], 0, TZ[0]);
  gantry.rotation.y = h;
  scene.add(gantry);

  // grandstand on the left of the start straight
  const stand = new THREE.Group();
  const conc = new THREE.MeshStandardMaterial({ color: '#9c9a94', roughness: 0.9 });
  const seatCols = ['#c0392b', '#2c6fbb', '#f1c40f', '#ecf0f1', '#27ae60', '#8e44ad'];
  const crowdGeo = new THREE.BoxGeometry(0.5, 0.9, 0.4);
  const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, 8 * 70);
  let ci = 0; const dm = new THREE.Object3D(); const col = new THREE.Color();
  for (let r = 0; r < 8; r++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8 * (r + 1), 80), conc);
    step.position.set(r * 1.6 + 0.8, 0.4 * (r + 1), 0); step.castShadow = step.receiveShadow = true; stand.add(step);
    for (let k = 0; k < 70; k++) {
      if (Math.random() < 0.15) continue;
      dm.position.set(r * 1.6 + 0.9, 0.8 * (r + 1) + 0.45, -38 + k * 1.1 + rand(-0.2, 0.2));
      dm.rotation.y = rand(-0.3, 0.3); dm.updateMatrix();
      crowd.setMatrixAt(ci, dm.matrix); crowd.setColorAt(ci, col.set(seatCols[(Math.random() * seatCols.length) | 0])); ci++;
    }
  }
  crowd.count = ci; stand.add(crowd);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(15, 0.4, 82), new THREE.MeshStandardMaterial({ color: '#ddd', roughness: 0.5, metalness: 0.3 }));
  roof.position.set(7, 11, 0); roof.castShadow = true; stand.add(roof);
  for (const z of [-39, -13, 13, 39]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.4, 11, 0.4), steel); p.position.set(13.5, 5.5, z); stand.add(p); }
  const si = 40;
  stand.position.set(TX[si] + LX[si] * (WALL_OFF + 4), 0, TZ[si] + LZ[si] * (WALL_OFF + 4));
  stand.rotation.y = Math.atan2(LX[si], LZ[si]) - Math.PI / 2;
  scene.add(stand);
}

// street lights
{
  const every = Math.round(55 / DS);
  const count = Math.ceil(N / every);
  const poleGeo = new THREE.CylinderGeometry(0.1, 0.16, 9, 6); poleGeo.translate(0, 4.5, 0);
  const armGeo = new THREE.BoxGeometry(0.12, 0.12, 2.4); armGeo.translate(0, 8.9, -1.1);
  const lampGeo = new THREE.BoxGeometry(0.5, 0.15, 0.9); lampGeo.translate(0, 8.8, -2.2);
  const metal = new THREE.MeshStandardMaterial({ color: '#5d6168', metalness: 0.8, roughness: 0.35 });
  const lampMat = new THREE.MeshStandardMaterial({ color: '#fffbe8', emissive: '#fff3c4', emissiveIntensity: 0.6 });
  const poles = new THREE.InstancedMesh(poleGeo, metal, count);
  const arms = new THREE.InstancedMesh(armGeo, metal, count);
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, count);
  const d = new THREE.Object3D();
  for (let k = 0; k < count; k++) {
    const i = (k * every) % N, s = k % 2 ? 1 : -1;
    const off = s * (WALL_OFF + 1.0);
    d.position.set(TX[i] + LX[i] * off, 0, TZ[i] + LZ[i] * off);
    d.rotation.y = Math.atan2(LX[i] * s, LZ[i] * s);
    d.updateMatrix();
    poles.setMatrixAt(k, d.matrix); arms.setMatrixAt(k, d.matrix); lamps.setMatrixAt(k, d.matrix);
  }
  poles.castShadow = true;
  scene.add(poles, arms, lamps);
}

// trees, buildings, mountains
let cx = 0, cz = 0;
for (let i = 0; i < N; i++) { cx += TX[i]; cz += TZ[i]; }
cx /= N; cz /= N;
{
  const TREES = 900;
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.35, 3, 6); trunkGeo.translate(0, 1.5, 0);
  const f1 = new THREE.ConeGeometry(2.8, 6.5, 9); f1.translate(0, 5.5, 0);
  const f2 = new THREE.ConeGeometry(2.0, 5.0, 9); f2.translate(0, 8.6, 0);
  const f3 = new THREE.ConeGeometry(1.2, 3.4, 8); f3.translate(0, 11.2, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#4a3424', roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
  const meshes = [new THREE.InstancedMesh(trunkGeo, trunkMat, TREES), new THREE.InstancedMesh(f1, leafMat, TREES),
    new THREE.InstancedMesh(f2, leafMat, TREES), new THREE.InstancedMesh(f3, leafMat, TREES)];
  const d = new THREE.Object3D(), c = new THREE.Color();
  let n = 0, tries = 0;
  while (n < TREES && tries < 20000) {
    tries++;
    const x = cx + rand(-1100, 1100), z = cz + rand(-1100, 1100);
    const dt = distToTrack(x, z);
    if (dt < WALL_OFF + 9) continue;
    if (dt > 120 && Math.random() < 0.55) continue; // denser near the road
    d.position.set(x, 0, z); d.rotation.y = rand(0, 6.28);
    const s = rand(0.7, 1.5); d.scale.set(s, s * rand(0.85, 1.25), s); d.updateMatrix();
    c.setHSL(rand(0.24, 0.33), rand(0.35, 0.6), rand(0.16, 0.28));
    for (let m = 0; m < 4; m++) { meshes[m].setMatrixAt(n, d.matrix); if (m) meshes[m].setColorAt(n, c); }
    n++;
  }
  for (const m of meshes) { m.count = n; m.castShadow = true; m.receiveShadow = true; scene.add(m); }

  // buildings – a small town along part of the circuit
  const B = 110;
  const bGeo = new THREE.BoxGeometry(1, 1, 1); bGeo.translate(0, 0.5, 0);
  const bMat = new THREE.MeshStandardMaterial({ map: windowTex, roughness: 0.6, metalness: 0.15 });
  const bm = new THREE.InstancedMesh(bGeo, bMat, B);
  let b = 0; tries = 0;
  while (b < B && tries < 8000) {
    tries++;
    const i = (Math.random() * N) | 0;
    if (!(i > N * 0.28 && i < N * 0.62)) continue;
    const s = Math.random() < 0.5 ? 1 : -1;
    const w = rand(12, 26), dd = rand(12, 26), h = rand(10, 55);
    const off = s * (WALL_OFF + 8 + rand(0, 50) + Math.max(w, dd) / 2);
    const x = TX[i] + LX[i] * off, z = TZ[i] + LZ[i] * off;
    if (distToTrack(x, z) < WALL_OFF + 5 + Math.max(w, dd) * 0.72) continue;
    d.position.set(x, 0, z); d.rotation.set(0, Math.atan2(FX[i], FZ[i]), 0); d.scale.set(w, h, dd); d.updateMatrix();
    bm.setMatrixAt(b, d.matrix); bm.setColorAt(b, c.setHSL(rand(0.05, 0.12), rand(0.05, 0.25), rand(0.55, 0.85)));
    b++;
  }
  bm.count = b; bm.castShadow = true; bm.receiveShadow = true; scene.add(bm);

  // distant mountains (manually hazed, not fogged)
  const mMat = new THREE.MeshStandardMaterial({ color: '#7d8ea3', roughness: 1, flatShading: true, fog: false });
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * Math.PI * 2 + rand(-0.1, 0.1), r = rand(2600, 3400), h = rand(280, 750);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rand(500, 900), h, 7, 3), mMat);
    m.position.set(cx + Math.cos(a) * r, h / 2 - 20, cz + Math.sin(a) * r); m.rotation.y = rand(0, 6);
    scene.add(m);
  }
}

// ---------------------------------------------------------------------
// Car model
// ---------------------------------------------------------------------
const WHEEL_R = 0.34;
const AXLE_F = 1.25, AXLE_R = -1.35, TRACK_HALF = 0.82;

function bodyGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-2.2, 0.34);
  s.lineTo(-1.79, 0.34); s.absarc(-1.35, 0.34, 0.44, Math.PI, 0, true);
  s.lineTo(-0.91, 0.3); s.lineTo(0.81, 0.3); s.lineTo(0.81, 0.34);
  s.absarc(1.25, 0.34, 0.44, Math.PI, 0, true);
  s.lineTo(1.69, 0.3); s.lineTo(2.08, 0.3);
  s.quadraticCurveTo(2.33, 0.32, 2.3, 0.5);
  s.lineTo(2.22, 0.62);
  s.quadraticCurveTo(1.6, 0.8, 0.62, 0.86);
  s.lineTo(-1.6, 0.92);
  s.lineTo(-2.12, 0.94);
  s.lineTo(-2.26, 1.0);
  s.lineTo(-2.3, 0.9);
  s.quadraticCurveTo(-2.34, 0.6, -2.2, 0.34);
  const depth = 1.66;
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.07, bevelSegments: 4, curveSegments: 18 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}
function cabinGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-1.85, 0.9);
  s.lineTo(0.72, 0.85);
  s.quadraticCurveTo(0.2, 1.08, -0.15, 1.22);
  s.quadraticCurveTo(-0.6, 1.29, -1.1, 1.22);
  s.quadraticCurveTo(-1.6, 1.08, -1.85, 0.9);
  const depth = 1.32;
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 4, curveSegments: 14 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}
const BODY_GEO = bodyGeometry();
const CABIN_GEO = cabinGeometry();
const TIRE_GEO = (() => { const g = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.27, 28, 1); g.rotateZ(Math.PI / 2); return g; })();
const RIM_GEO = (() => { const g = new THREE.CylinderGeometry(0.235, 0.235, 0.05, 24); g.rotateZ(Math.PI / 2); return g; })();
const SPOKE_GEO = new THREE.BoxGeometry(0.04, 0.44, 0.06);
const DISC_GEO = (() => { const g = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 20); g.rotateZ(Math.PI / 2); return g; })();

const glassMat = new THREE.MeshPhysicalMaterial({ color: '#0b0f14', metalness: 0.3, roughness: 0.04, clearcoat: 1, envMapIntensity: 1.6 });
const tireMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.92 });
const rimMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 1, roughness: 0.22 });
const darkMat = new THREE.MeshStandardMaterial({ color: '#0d0d0d', roughness: 0.6, metalness: 0.2 });
const discMat = new THREE.MeshStandardMaterial({ color: '#777', metalness: 0.9, roughness: 0.4 });
const chromeMat = new THREE.MeshStandardMaterial({ color: '#ddd', metalness: 1, roughness: 0.1 });

function makeWheel(right) {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  const tire = new THREE.Mesh(TIRE_GEO, tireMat); tire.castShadow = true; spin.add(tire);
  const rim = new THREE.Mesh(RIM_GEO, rimMat); rim.position.x = right ? -0.115 : 0.115; spin.add(rim);
  for (let k = 0; k < 5; k++) {
    const sp = new THREE.Mesh(SPOKE_GEO, rimMat);
    sp.rotation.x = (k / 5) * Math.PI;
    sp.position.x = right ? -0.13 : 0.13;
    spin.add(sp);
  }
  const disc = new THREE.Mesh(DISC_GEO, discMat); disc.position.x = right ? -0.05 : 0.05; g.add(disc);
  g.add(spin);
  return { group: g, spin };
}

function createCarMesh(color, hasNitroFlames) {
  const root = new THREE.Group();
  const body = new THREE.Group(); // suspension-tilted part
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.2 });
  const shell = new THREE.Mesh(BODY_GEO, paint); shell.castShadow = true; shell.receiveShadow = true; body.add(shell);
  const cabin = new THREE.Mesh(CABIN_GEO, glassMat); cabin.castShadow = true; body.add(cabin);

  // details
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.08), darkMat); grille.position.set(0, 0.42, 2.33); body.add(grille);
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 0.2), darkMat); diffuser.position.set(0, 0.36, -2.3); body.add(diffuser);
  const headMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e0', emissiveIntensity: 1.6 });
  const tailMat = new THREE.MeshStandardMaterial({ color: '#550000', emissive: '#ff1a10', emissiveIntensity: 0.6 });
  for (const s of [1, -1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.09, 0.12), headMat);
    hl.position.set(s * 0.58, 0.6, 2.24); hl.rotation.x = -0.35; body.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.06), tailMat);
    tl.position.set(s * 0.55, 0.82, -2.36); body.add(tl);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.12), paint);
    mirror.position.set(s * 0.93, 0.98, 0.5); body.add(mirror);
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 10), chromeMat);
    ex.rotation.x = Math.PI / 2; ex.position.set(s * 0.45, 0.33, -2.32); body.add(ex);
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.12), darkMat);
    strut.position.set(s * 0.55, 1.05, -1.98); body.add(strut);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.04, 0.32), paint);
  wing.position.set(0, 1.15, -2.02); wing.rotation.x = 0.12; wing.castShadow = true; body.add(wing);

  // blob contact shadow
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.4), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.05; root.add(blob);

  // wheels: [FL, FR, RL, RR]  (car local +x = left)
  const wheels = [];
  const defs = [[TRACK_HALF, AXLE_F, false], [-TRACK_HALF, AXLE_F, true], [TRACK_HALF, AXLE_R, false], [-TRACK_HALF, AXLE_R, true]];
  for (const [x, z, right] of defs) {
    const w = makeWheel(right);
    w.group.position.set(x, WHEEL_R, z);
    root.add(w.group);
    wheels.push(w);
  }

  // nitro flames
  const flames = [];
  if (hasNitroFlames) {
    for (const s of [1, -1]) {
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: '#66aaff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      f.position.set(s * 0.45, 0.33, -2.6); f.scale.set(0.5, 0.5, 0.5); f.visible = false; body.add(f);
      flames.push(f);
    }
  }
  return { root, body, wheels, tailMat, flames, paint };
}

// ---------------------------------------------------------------------
// Vehicle physics
// ---------------------------------------------------------------------
const P = {
  m: 1450, I: 2450, a: 1.25, b: 1.35, h: 0.42, R: WHEEL_R,
  mu: 1.05, muRear: 1.15, B: 9.0, C: 1.42, assist: 2.6,
  gears: [3.3, 2.2, 1.62, 1.28, 1.04, 0.86], rev: 3.1, fd: 3.55, eff: 0.88,
  idle: 900, red: 7600, maxBrake: 15500, drag: 0.39, roll: 190,
};
const L = P.a + P.b;
const G = 9.81;

function torqueCurve(rpm) {
  const x = clamp(rpm / P.red, 0, 1.05);
  return 520 * (0.55 + 0.9 * x - 0.75 * x * x);
}

class Car {
  constructor(color, isPlayer, name) {
    this.mesh = createCarMesh(color, true);
    scene.add(this.mesh.root);
    this.isPlayer = isPlayer;
    this.name = name;
    this.reset(0, 0, 0);
    this.skill = 1; this.powerMul = 1; this.laneOff = 0; this.laneTarget = 0;
    this.stuckT = 0;
    this.skidLast = [null, null];
    this.rollV = 0; this.pitchV = 0; this.roll = 0; this.pitch = 0; this.bounce = 0; this.bounceV = 0;
  }

  reset(x, z, h) {
    this.x = x; this.z = z; this.h = h;
    this.vx = 0; this.vy = 0; this.r = 0;
    this.steer = 0; this.steerIn = 0; this.throttle = 0; this.brake = 0; this.hand = 0;
    this.nitroOn = false; this.nitro = 1;
    this.gear = 1; this.pendingGear = 1; this.shiftT = 0; this.limT = 0;
    this.rpm = P.idle; this.ax = 0; this.ay = 0; this.latG = 0; this.delta = 0;
    this.wheelSpin = 0; this.slip = 0; this.wheelRot = 0; this.frontRot = 0;
    this.idx = nearestIndex(x, z, -1); this.prevIdx = this.lapIdx = this.idx;
    this.lap = 0; this.lapStart = 0; this.bestLap = Infinity; this.lastLap = 0;
    this.finished = false; this.finishTime = 0;
    this.wallHit = 0;
  }

  get speed() { return Math.hypot(this.vx, this.vy); }

  shiftTo(g) {
    if (g === this.gear || this.shiftT > 0) return;
    const up = g > this.gear;
    this.pendingGear = g;
    this.shiftT = up ? 0.16 : 0.1;
    if (this.isPlayer) audio.shift(up && this.rpm > 5000);
  }

  autoGearbox() {
    if (this.shiftT > 0 || this.gear < 1) return;
    if (this.rpm > P.red - 350 && this.gear < 6 && this.wheelSpin < 0.4) this.shiftTo(this.gear + 1);
    else if (this.gear > 1) {
      const lower = (this.rpm * P.gears[this.gear - 2]) / P.gears[this.gear - 1];
      if (this.rpm < 3300 && lower < P.red - 1400) this.shiftTo(this.gear - 1);
    }
  }

  step(dt) {
    const m = P.m;
    const vx = this.vx, vy = this.vy, r = this.r;
    const speed = Math.hypot(vx, vy);

    // steering (speed sensitive lock)
    const maxSteer = 0.6 / (1 + speed * 0.11);
    const delta = this.steer * maxSteer;

    // weight transfer
    let Fzf = (m * G * P.b) / L - (m * this.ax * P.h) / L;
    let Fzr = (m * G * P.a) / L + (m * this.ax * P.h) / L;
    Fzf = Math.max(Fzf, m * G * 0.15); Fzr = Math.max(Fzr, m * G * 0.15);

    // gearbox / engine
    let throttle = this.throttle;
    if (this.shiftT > 0) { this.shiftT -= dt; throttle = 0; if (this.shiftT <= 0) this.gear = this.pendingGear; }
    if (this.limT > 0) { this.limT -= dt; throttle = 0; }
    const ratio = this.gear === -1 ? -P.rev : P.gears[Math.max(this.gear, 1) - 1];
    const wheelRpm = (vx / P.R) * 9.5493;
    let rpm = Math.abs(wheelRpm * ratio * P.fd);
    const launch = P.idle + this.throttle * 3800;
    if (Math.abs(this.gear) === 1 && rpm < launch) rpm = lerp(rpm, launch, clamp(1 - Math.abs(vx) / 14, 0, 1));
    rpm += this.wheelSpin * 2200;
    rpm = Math.max(rpm, P.idle);
    if (rpm > P.red) { this.limT = 0.07; rpm = P.red + 60; }
    this.rpm = lerp(this.rpm, rpm, clamp(dt * 25, 0, 1));

    const nitroMul = this.nitroOn ? 1.55 : 1;
    let Fdrive = (torqueCurve(this.rpm) * throttle * nitroMul * this.powerMul * ratio * P.fd * P.eff) / P.R;
    if (throttle < 0.05 && Math.abs(vx) > 1) // engine braking
      Fdrive -= Math.sign(vx) * (45 * (this.rpm / P.red) * Math.abs(ratio) * P.fd) / P.R;

    // brakes
    const dir = vx >= 0 ? 1 : -1;
    const brakeF = this.brake * P.maxBrake;
    let Fxf = -dir * Math.min(brakeF * 0.7, P.mu * Fzf);
    const muR = P.muRear * (this.hand > 0 ? 0.6 : 1);
    // ABS-style limiter keeps the rear from locking under the foot brake
    let Fxr = Fdrive - dir * (Math.min(brakeF * 0.3, P.muRear * Fzr * 0.6) + this.hand * Fzr * P.mu * 0.85);
    if (Math.abs(vx) < 0.05 && throttle < 0.05) Fxf = Fxr = 0;
    const maxR = muR * Fzr;
    if (Math.abs(Fxr) > maxR) {
      const excess = (Math.abs(Fxr) - maxR) / maxR;
      if (Math.abs(Fdrive) > 1) this.wheelSpin = lerp(this.wheelSpin, clamp(excess, 0, 1.2), dt * 10);
      Fxr = Math.sign(Fxr) * maxR * 0.93;
    } else this.wheelSpin = lerp(this.wheelSpin, 0, dt * 8);

    // tyre slip angles + magic formula
    const vxa = Math.max(Math.abs(vx), 0.8);
    const sgn = vx >= 0 ? 1 : -1;
    const af = Math.atan2(vy + P.a * r, vxa) - delta * sgn;
    const ar = Math.atan2(vy - P.b * r, vxa);
    const mf = P.mu * Fzf, mr = muR * Fzr;
    let Fyf = -mf * Math.sin(P.C * Math.atan(P.B * af));
    let Fyr = -mr * Math.sin(P.C * Math.atan(P.B * ar));
    const availF = Math.sqrt(Math.max(0, mf * mf - Fxf * Fxf));
    let availR = Math.sqrt(Math.max(0, mr * mr - Fxr * Fxr)) / (1 + this.wheelSpin * 1.5);
    Fyf = clamp(Fyf, -availF, availF);
    Fyr = clamp(Fyr, -availR, availR);
    // tyre forces fade to zero at standstill (no creeping)
    const lowK = clamp(speed / 1.2, 0, 1);
    Fyf *= lowK; Fyr *= lowK;

    const sinD = Math.sin(delta), cosD = Math.cos(delta);
    const Fx = Fxr + Fxf * cosD - Fyf * sinD - P.drag * vx * speed - P.roll * clamp(vx, -1, 1);
    const Fy = Fyr + Fyf * cosD + Fxf * sinD - P.drag * vy * speed * 2;
    const ax = Fx / m, ay = Fy / m;

    let nvx = vx + (ax + r * vy) * dt;
    let nvy = vy + (ay - r * vx) * dt;
    let nr = r + ((P.a * (Fyf * cosD + Fxf * sinD) - P.b * Fyr) / P.I) * dt;

    // stability assist (like modern ESC): limits body slip angle so drifts stay catchable
    const beta = Math.atan2(vy, Math.max(Math.abs(vx), 1));
    const bLim = this.hand > 0 ? 0.6 : 0.2;
    if (Math.abs(beta) > bLim && speed > 4) nr += (beta - Math.sign(beta) * bLim) * P.assist * Math.sign(vx || 1) * dt * (this.hand > 0 ? 3 : 9);
    // yaw-rate limiter: keeps rotation close to what the tyres can sustain
    if (speed > 6) {
      const rMax = ((P.mu * G) / speed) * (this.hand > 0 ? 2.2 : 1.25);
      if (Math.abs(nr) > rMax) nr -= Math.sign(nr) * (Math.abs(nr) - rMax) * Math.min(1, dt * 9);
    }

    // brakes can stop the car but not reverse it
    if ((this.brake > 0 || this.hand > 0) && Math.sign(nvx) !== Math.sign(vx) && Math.abs(Fdrive) < 1) nvx = 0;
    if (Math.abs(nvx) < 0.02 && throttle < 0.02) nvx = 0;

    // low speed: blend to kinematic model (tyre model is singular at standstill)
    const sp2 = Math.hypot(nvx, nvy);
    if (sp2 < 5) {
      const k = 1 - sp2 / 5;
      const rk = (nvx * Math.tan(delta)) / L;
      nr += (rk - nr) * Math.min(1, k * 14 * dt);
      nvy *= 1 - Math.min(1, k * 9 * dt);
    }

    this.vx = nvx; this.vy = nvy; this.r = nr;
    this.ax = lerp(this.ax, ax, clamp(dt * 12, 0, 1));
    this.ay = lerp(this.ay, ay - 0 * r, clamp(dt * 12, 0, 1));
    this.latG = -(nvx * nr) / G; // centripetal (for body roll)

    this.h += nr * dt;
    const s = Math.sin(this.h), c = Math.cos(this.h);
    this.x += (s * nvx + c * nvy) * dt;
    this.z += (c * nvx - s * nvy) * dt;

    // skid / slip estimate (0..1+) for sound/visuals
    const lat = Math.max(Math.abs(ar) - 0.1, Math.abs(af) - 0.14, 0) * 3.2;
    const lock = (this.hand > 0 && speed > 2 ? 0.7 : 0) + (this.brake > 0.85 && Math.abs(Fxf) >= P.mu * Fzf * 0.98 && speed > 3 ? 0.6 : 0);
    this.slip = clamp(Math.max(lat, this.wheelSpin * 0.9, lock), 0, 1.3);
    this.wheelRot += (vx / P.R) * dt + (this.hand > 0 ? 0 : this.wheelSpin * 40 * dt);
    this.frontRot += (vx / P.R) * dt;
    this.delta = delta;
  }

  // world-space velocity helpers
  worldVel() {
    const s = Math.sin(this.h), c = Math.cos(this.h);
    return [s * this.vx + c * this.vy, c * this.vx - s * this.vy];
  }
  setWorldVel(wx, wz) {
    const s = Math.sin(this.h), c = Math.cos(this.h);
    this.vx = wx * s + wz * c;
    this.vy = wx * c - wz * s;
  }

  trackUpdate(time) {
    this.prevIdx = this.lapIdx;
    this.idx = nearestIndex(this.x, this.z, this.idx);
    this.lapIdx = this.idx;
    if (this.prevIdx > N * 0.8 && this.idx < N * 0.2) {
      this.lap++;
      if (this.lap > 1) {
        this.lastLap = time - this.lapStart;
        this.bestLap = Math.min(this.bestLap, this.lastLap);
        if (this.isPlayer) flashMsg('LAP ' + fmtTime(this.lastLap), 2);
      }
      this.lapStart = time;
      if (this.lap > TOTAL_LAPS && !this.finished) { this.finished = true; this.finishTime = time; onFinish(this); }
      else if (this.isPlayer && this.lap === TOTAL_LAPS) flashMsg('FINAL LAP', 2.5);
    } else if (this.prevIdx < N * 0.2 && this.idx > N * 0.8) this.lap--;
  }

  // barrier collision
  wallCollide() {
    const i = this.idx;
    const dx = this.x - TX[i], dz = this.z - TZ[i];
    const lat = dx * LX[i] + dz * LZ[i];
    const rel = this.h - Math.atan2(FX[i], FZ[i]);
    const ext = Math.abs(Math.cos(rel)) * 0.95 + Math.abs(Math.sin(rel)) * 2.3;
    const lim = WALL_OFF - ext - 0.15;
    if (Math.abs(lat) <= lim) return 0;
    const side = Math.sign(lat);
    const nx = LX[i] * side, nz = LZ[i] * side; // outward normal
    const pen = Math.abs(lat) - lim;
    this.x -= nx * pen; this.z -= nz * pen;
    let [wx, wz] = this.worldVel();
    const vn = wx * nx + wz * nz;
    if (vn > 0) {
      const e = 0.25;
      wx -= (1 + e) * vn * nx; wz -= (1 + e) * vn * nz;
      // scraping friction
      const tx = FX[i], tz = FZ[i];
      const vt = wx * tx + wz * tz;
      const fr = Math.min(Math.abs(vt), vn * 0.55);
      wx -= Math.sign(vt) * fr * tx; wz -= Math.sign(vt) * fr * tz;
      this.setWorldVel(wx, wz);
      // yaw the car toward the wall direction
      const tang = Math.atan2(FX[i], FZ[i]);
      const forwardish = Math.cos(rel) > 0 ? tang : tang + Math.PI;
      this.r = this.r * 0.4 + wrapAngle(forwardish - this.h) * Math.min(vn, 8) * 0.35;
      return vn;
    }
    return 0.01;
  }
}

function carCollisions(cars) {
  const offs = [1.25, -1.25], R = 1.05;
  for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
    const A = cars[a], Bc = cars[b];
    if (Math.abs(A.x - Bc.x) > 6 || Math.abs(A.z - Bc.z) > 6) continue;
    const sa = Math.sin(A.h), ca = Math.cos(A.h), sb = Math.sin(Bc.h), cb = Math.cos(Bc.h);
    for (const oa of offs) for (const ob of offs) {
      const ax = A.x + sa * oa, az = A.z + ca * oa, bx = Bc.x + sb * ob, bz = Bc.z + cb * ob;
      let dx = ax - bx, dz = az - bz;
      const d = Math.hypot(dx, dz);
      if (d >= R * 2 || d < 1e-4) continue;
      dx /= d; dz /= d;
      const pen = R * 2 - d;
      A.x += dx * pen * 0.5; A.z += dz * pen * 0.5; Bc.x -= dx * pen * 0.5; Bc.z -= dz * pen * 0.5;
      const [avx, avz] = A.worldVel(), [bvx, bvz] = Bc.worldVel();
      const vn = (avx - bvx) * dx + (avz - bvz) * dz;
      if (vn < 0) {
        const j = (-(1 + 0.3) * vn) / 2;
        A.setWorldVel(avx + j * dx, avz + j * dz);
        Bc.setWorldVel(bvx - j * dx, bvz - j * dz);
        // spin from off-centre impact
        A.r += (oa * (dx * ca - dz * sa)) * j * -0.05;
        Bc.r -= (ob * (dx * cb - dz * sb)) * j * -0.05;
        if ((A.isPlayer || Bc.isPlayer) && -vn > 0.8) { audio.crash(Math.min(1, -vn / 12)); shake = Math.max(shake, Math.min(0.5, -vn / 20)); }
      }
    }
  }
}

// ---------------------------------------------------------------------
// Effects: skid marks, smoke
// ---------------------------------------------------------------------
const SKID_MAX = 3000;
const skidPos = new Float32Array(SKID_MAX * 12);
const skidGeo = new THREE.BufferGeometry();
skidGeo.setAttribute('position', new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage));
{
  const idx = new Uint32Array(SKID_MAX * 6);
  for (let q = 0; q < SKID_MAX; q++) { const b = q * 4, o = q * 6; idx[o] = b; idx[o + 1] = b + 2; idx[o + 2] = b + 1; idx[o + 3] = b + 1; idx[o + 4] = b + 2; idx[o + 5] = b + 3; }
  skidGeo.setIndex(new THREE.BufferAttribute(idx, 1));
}
const skidMesh = new THREE.Mesh(skidGeo, new THREE.MeshBasicMaterial({ color: '#0a0a0a', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, side: THREE.DoubleSide }));
skidMesh.frustumCulled = false;
scene.add(skidMesh);
let skidQ = 0, skidDirty = false;
function addSkid(x0, z0, x1, z1, w) {
  let dx = x1 - x0, dz = z1 - z0; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  const px = dz * w, pz = -dx * w, y = 0.045, o = skidQ * 12;
  skidPos.set([x0 + px, y, z0 + pz, x0 - px, y, z0 - pz, x1 + px, y, z1 + pz, x1 - px, y, z1 - pz], o);
  skidQ = (skidQ + 1) % SKID_MAX; skidDirty = true;
}

const SMOKE_N = 90;
const smoke = [];
for (let i = 0; i < SMOKE_N; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: '#d8d6d2', transparent: true, depthWrite: false, opacity: 0 }));
  s.visible = false; scene.add(s);
  smoke.push({ s, life: 0, max: 1, vx: 0, vy: 0, vz: 0, k: 0 });
}
let smokeI = 0;
function spawnSmoke(x, z, k, vx, vz) {
  const p = smoke[smokeI]; smokeI = (smokeI + 1) % SMOKE_N;
  p.life = 0; p.max = rand(1.2, 2.2); p.k = k;
  p.s.position.set(x + rand(-0.2, 0.2), 0.35, z + rand(-0.2, 0.2));
  p.vx = vx * 0.25 + rand(-0.6, 0.6); p.vz = vz * 0.25 + rand(-0.6, 0.6); p.vy = rand(0.4, 1.2);
  p.s.visible = true;
}
function updateSmoke(dt) {
  for (const p of smoke) {
    if (!p.s.visible) continue;
    p.life += dt;
    const t = p.life / p.max;
    if (t >= 1) { p.s.visible = false; continue; }
    p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
    p.vx *= 0.97; p.vz *= 0.97;
    const sc = 1 + t * 6; p.s.scale.set(sc, sc, sc);
    p.s.material.opacity = (1 - t) * (1 - t) * 0.45 * p.k;
  }
}

// ---------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------
const audio = new AudioSys();
const AI_DEFS = [
  { name: 'Razor', color: '#1a1a1a', skill: 1.0 },
  { name: 'Viper', color: '#0b8a3a', skill: 0.98 },
  { name: 'Blaze', color: '#ff6a00', skill: 0.96 },
  { name: 'Ghost', color: '#eeeeee', skill: 0.95 },
  { name: 'Storm', color: '#1c3fd1', skill: 0.93 },
];
const player = new Car('#c00010', true, 'YOU');
const ais = AI_DEFS.map((d) => { const c = new Car(d.color, false, d.name); c.baseSkill = d.skill; return c; });
const cars = [player, ...ais];

let state = 'menu'; // menu | countdown | race | finished | paused
let prevState = 'menu';
let raceTime = 0, countdown = 0, lastBeep = 4;
let camMode = 0, shake = 0;
let difficulty = 0.97;
let msgT = 0;
const results = [];

function gridPositions() {
  cars.forEach((c, k) => {
    const row = k, i = (N - 6 - row * Math.round(8 / DS) + N) % N;
    const side = k % 2 ? 1 : -1;
    const off = side * 3.6;
    // player starts at the back of the grid
    c.reset(TX[i] + LX[i] * off, TZ[i] + LZ[i] * off, Math.atan2(FX[i], FZ[i]));
  });
}

function setupRace() {
  // order: AIs first (front), player last
  const order = [...ais, player];
  cars.length = 0; cars.push(...order);
  gridPositions();
  cars.length = 0; cars.push(player, ...ais);
  ais.forEach((a, k) => {
    a.skill = a.baseSkill * difficulty;
    a.laneTarget = a.laneOff = rand(-3, 3);
  });
  player.powerMul = 1; player.skill = 1;
  for (const p of smoke) p.s.visible = false;
  skidPos.fill(0); skidDirty = true;
  results.length = 0;
  raceTime = 0; countdown = 3.999; lastBeep = 4;
  state = 'countdown';
  $('results').classList.add('hidden');
  $('pauseMenu').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouch) $('touch').classList.remove('hidden');
}

function onFinish(car) {
  results.push(car);
  if (car.isPlayer) {
    state = 'finished';
    const pos = results.indexOf(player) + 1;
    setTimeout(() => showResults(pos), 2200);
    flashMsg(pos === 1 ? 'YOU WIN!' : 'FINISHED ' + ordinal(pos), 3);
  }
}

function showResults(pos) {
  $('resTitle').textContent = pos === 1 ? 'VICTORY' : ordinal(pos) + ' PLACE';
  const order = standings();
  let html = '<tr><td>#</td><td>DRIVER</td><td>TIME</td><td>BEST LAP</td></tr>';
  order.forEach((c, k) => {
    html += `<tr class="${c.isPlayer ? 'me' : ''}"><td>${k + 1}</td><td>${c.name}</td><td>${c.finished ? fmtTime(c.finishTime) : 'racing…'}</td><td>${isFinite(c.bestLap) ? fmtTime(c.bestLap) : '--'}</td></tr>`;
  });
  $('resTable').innerHTML = html;
  $('results').classList.remove('hidden');
  $('touch').classList.add('hidden');
}

function standings() {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return (b.lap * N + b.idx) - (a.lap * N + a.idx);
  });
}

const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
function fmtTime(t) {
  if (!isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
}
function flashMsg(t, dur) { $('msg').textContent = t; msgT = dur; }

// ---------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------
const keys = {};
const touchKeys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'KeyC') camMode = (camMode + 1) % 4;
  if (e.code === 'KeyM') audio.toggleMute();
  if (e.code === 'KeyR' && (state === 'race')) resetToTrack(player);
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

document.querySelectorAll('.tbtn').forEach((el) => {
  const k = el.dataset.k;
  const on = (e) => {
    e.preventDefault();
    if (k === 'cam') { camMode = (camMode + 1) % 4; return; }
    if (k === 'pause') { togglePause(); return; }
    touchKeys[k] = true; el.classList.add('on');
  };
  const off = (e) => { e.preventDefault(); touchKeys[k] = false; el.classList.remove('on'); };
  el.addEventListener('touchstart', on, { passive: false });
  el.addEventListener('touchend', off, { passive: false });
  el.addEventListener('touchcancel', off, { passive: false });
  el.addEventListener('mousedown', on); el.addEventListener('mouseup', off); el.addEventListener('mouseleave', off);
});

function togglePause() {
  if (state === 'paused') {
    state = prevState; $('pauseMenu').classList.add('hidden'); audio.resume();
  } else if (state === 'race' || state === 'countdown') {
    prevState = state; state = 'paused'; $('pauseMenu').classList.remove('hidden'); audio.suspend();
  }
}

function resetToTrack(c) {
  const i = c.idx;
  const keep = { lap: c.lap, lapStart: c.lapStart, bestLap: c.bestLap, nitro: c.nitro, finished: c.finished, finishTime: c.finishTime };
  c.reset(TX[i], TZ[i], Math.atan2(FX[i], FZ[i]));
  Object.assign(c, keep);
  c.idx = c.prevIdx = c.lapIdx = i;
}

function playerInput(dt) {
  const left = keys.ArrowLeft || keys.KeyA || touchKeys.left;
  const right = keys.ArrowRight || keys.KeyD || touchKeys.right;
  const gas = keys.ArrowUp || keys.KeyW || touchKeys.gas;
  const brk = keys.ArrowDown || keys.KeyS || touchKeys.brake;
  const hand = keys.Space || touchKeys.hand;
  const nitro = keys.ShiftLeft || keys.ShiftRight || keys.KeyN || touchKeys.nitro;
  const c = player;

  // steering with speed-dependent rate and self-centring
  const target = (left ? 1 : 0) - (right ? 1 : 0);
  const rate = target === 0 ? 6 : Math.sign(target) !== Math.sign(c.steer) ? 7 : 3.2 / (1 + c.speed * 0.012);
  c.steer += clamp(target - c.steer, -rate * dt, rate * dt);

  // forward / reverse logic
  if (gas && c.gear === -1 && c.vx > -0.5) c.gear = c.pendingGear = 1;
  if (brk && !gas && c.gear >= 1 && c.vx < 0.4 && c.vx > -0.5) c.gear = c.pendingGear = -1;
  let thrIn, brkIn;
  if (c.gear === -1) { thrIn = brk ? 1 : 0; brkIn = gas ? 1 : 0; } else { thrIn = gas ? 1 : 0; brkIn = brk ? 1 : 0; }
  c.throttle += clamp(thrIn - c.throttle, -dt * 8, dt * 5);
  c.brake += clamp(brkIn - c.brake, -dt * 10, dt * 6);
  // simple traction control at launch for keyboard players
  if (c.wheelSpin > 0.6 && c.speed < 15) c.throttle = Math.min(c.throttle, 0.85);
  c.hand = hand ? 1 : 0;
  c.nitroOn = state === 'race' && !!nitro && c.nitro > 0.01 && c.throttle > 0.3 && c.gear > 0;
  if (c.nitroOn) c.nitro = Math.max(0, c.nitro - dt * 0.22);
  else c.nitro = Math.min(1, c.nitro + dt * 0.025);
}

// ---------------------------------------------------------------------
// AI driver
// ---------------------------------------------------------------------
function aiDrive(c, dt) {
  const sp = c.vx;
  // rubber band (gentle)
  const pd = (player.lap * N + player.idx) - (c.lap * N + c.idx);
  const rb = clamp(pd * DS / 400, -0.06, 0.06);
  const skill = c.skill * (1 + rb);
  c.powerMul = 0.94 + skill * 0.06 + rb * 0.5;

  // overtaking / avoidance
  const sF = Math.sin(c.h), cF = Math.cos(c.h);
  let lane = c.laneTarget;
  const myLat = (c.x - TX[c.idx]) * LX[c.idx] + (c.z - TZ[c.idx]) * LZ[c.idx];
  for (const o of cars) {
    if (o === c) continue;
    const dx = o.x - c.x, dz = o.z - c.z;
    const ahead = dx * sF + dz * cF;
    if (ahead < 0 || ahead > 22) continue;
    const oLat = (o.x - TX[c.idx]) * LX[c.idx] + (o.z - TZ[c.idx]) * LZ[c.idx];
    if (Math.abs(oLat - myLat) < 2.6 && o.speed < c.speed + 2) {
      lane = oLat + (oLat > 0 ? -3.8 : 3.8);
    }
  }
  if (Math.random() < dt * 0.15) c.laneTarget = rand(-3.5, 3.5);
  lane = clamp(lane, -ROAD_W / 2 + 2, ROAD_W / 2 - 2);
  c.laneOff += clamp(lane - c.laneOff, -dt * 3, dt * 3);

  const look = Math.round((7 + Math.abs(sp) * 0.42) / DS);
  const ti = (c.idx + look) % N;
  const tx = TX[ti] + LX[ti] * c.laneOff, tz = TZ[ti] + LZ[ti] * c.laneOff;
  const desired = Math.atan2(tx - c.x, tz - c.z);
  let diff = wrapAngle(desired - c.h);
  // counter-steer if the rear steps out
  const slipAng = Math.atan2(c.vy, Math.max(Math.abs(c.vx), 1));
  const tgt = clamp(diff * 2.4 + slipAng * 1.1 - c.r * 0.12, -1, 1);
  c.steer += clamp(tgt - c.steer, -dt * 5, dt * 5);

  let target = SPEED_LIM[(c.idx + Math.round((4 + Math.abs(sp) * 0.35) / DS)) % N] * skill;
  if (state === 'finished' && c.finished) target *= 0.7;
  if (sp < target - 1) { c.throttle = 1; c.brake = 0; }
  else if (sp > target + 0.8) { c.throttle = 0; c.brake = clamp(0.45 + (sp - target) / 4, 0, 1); }
  else { c.throttle = 0.55; c.brake = 0; }
  if (c.wheelSpin > 0.25) c.throttle *= 0.6;
  if (Math.abs(diff) > 1.2) c.throttle = Math.min(c.throttle, 0.4);
  c.hand = 0; c.nitroOn = false;
  if (c.gear === -1) c.gear = c.pendingGear = 1;

  // stuck recovery
  if (state === 'race' && c.speed < 2) { c.stuckT += dt; if (c.stuckT > 2.5) { resetToTrack(c); c.stuckT = 0; } }
  else c.stuckT = 0;
}

// ---------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------
const gctx = $('gaugeCanvas').getContext('2d');
const mctx = $('minimap').getContext('2d');
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < N; i++) { minX = Math.min(minX, TX[i]); maxX = Math.max(maxX, TX[i]); minZ = Math.min(minZ, TZ[i]); maxZ = Math.max(maxZ, TZ[i]); }
const mapScale = 230 / Math.max(maxX - minX, maxZ - minZ);
const mapPt = (x, z) => [150 + (x - (minX + maxX) / 2) * mapScale, 150 + (z - (minZ + maxZ) / 2) * mapScale];
const trackPath = new Path2D();
for (let i = 0; i <= N; i += 4) { const [x, y] = mapPt(TX[i % N], TZ[i % N]); i ? trackPath.lineTo(x, y) : trackPath.moveTo(x, y); }
trackPath.closePath();

function drawGauge() {
  const g = gctx, cxg = 220, cyg = 220, R = 190;
  g.clearRect(0, 0, 440, 440);
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, maxR = 8000;
  g.beginPath(); g.arc(cxg, cyg, R + 18, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.55)'; g.fill();
  g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,0.2)'; g.stroke();
  // redline band
  g.beginPath(); g.arc(cxg, cyg, R - 8, a0 + (a1 - a0) * (P.red - 600) / maxR, a1); g.strokeStyle = '#d0201a'; g.lineWidth = 16; g.stroke();
  // ticks
  for (let k = 0; k <= 16; k++) {
    const a = a0 + (a1 - a0) * (k / 16), big = k % 2 === 0;
    g.beginPath(); g.moveTo(cxg + Math.cos(a) * (R - (big ? 30 : 18)), cyg + Math.sin(a) * (R - (big ? 30 : 18)));
    g.lineTo(cxg + Math.cos(a) * R, cyg + Math.sin(a) * R); g.strokeStyle = '#fff'; g.lineWidth = big ? 5 : 2; g.stroke();
    if (big) { g.fillStyle = '#ddd'; g.font = 'bold 24px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(k / 2, cxg + Math.cos(a) * (R - 52), cyg + Math.sin(a) * (R - 52)); }
  }
  // rpm arc
  const rf = clamp(player.rpm / maxR, 0, 1);
  g.beginPath(); g.arc(cxg, cyg, R + 8, a0, a0 + (a1 - a0) * rf);
  g.strokeStyle = player.rpm > P.red - 500 ? '#ff3020' : '#ffb35c'; g.lineWidth = 8; g.stroke();
  // needle
  const na = a0 + (a1 - a0) * rf;
  g.beginPath(); g.moveTo(cxg - Math.cos(na) * 20, cyg - Math.sin(na) * 20); g.lineTo(cxg + Math.cos(na) * (R - 10), cyg + Math.sin(na) * (R - 10));
  g.strokeStyle = '#ff4020'; g.lineWidth = 6; g.shadowColor = '#f40'; g.shadowBlur = 12; g.stroke(); g.shadowBlur = 0;
  g.font = 'bold 16px Arial'; g.fillStyle = '#aaa'; g.fillText('x1000 RPM', cxg, cyg + 120);
}

function drawMinimap() {
  const g = mctx;
  g.clearRect(0, 0, 300, 300);
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 14; g.stroke(trackPath);
  g.strokeStyle = 'rgba(230,230,230,0.9)'; g.lineWidth = 7; g.stroke(trackPath);
  const [sx, sy] = mapPt(TX[0], TZ[0]); g.fillStyle = '#fff'; g.fillRect(sx - 6, sy - 6, 12, 12);
  for (const c of cars) {
    const [x, y] = mapPt(c.x, c.z);
    g.beginPath(); g.arc(x, y, c.isPlayer ? 10 : 7, 0, Math.PI * 2);
    g.fillStyle = c.isPlayer ? '#ff3b1f' : '#' + c.mesh.paint.color.getHexString(THREE.SRGBColorSpace);
    g.fill(); g.lineWidth = 2; g.strokeStyle = '#000'; g.stroke();
  }
}

function updateHUD() {
  const kmh = Math.round(Math.abs(player.vx) * 3.6);
  $('speedTxt').textContent = kmh;
  $('gearTxt').textContent = player.gear === -1 ? 'R' : player.shiftT > 0 ? '-' : player.gear;
  $('nitroBar').style.height = player.nitro * 100 + '%';
  $('nitroBar').style.opacity = player.nitroOn ? 1 : 0.75;
  const pos = standings().indexOf(player) + 1;
  $('pos').innerHTML = pos + '<small>/' + cars.length + '</small>';
  $('lap').textContent = 'LAP ' + clamp(player.lap, 1, TOTAL_LAPS) + '/' + TOTAL_LAPS;
  const cur = state === 'race' && player.lap >= 1 ? raceTime - player.lapStart : 0;
  $('times').innerHTML = 'TIME ' + fmtTime(state === 'countdown' ? 0 : player.finished ? player.finishTime : raceTime) + '<br>LAP ' + fmtTime(cur) + '<br>BEST ' + fmtTime(player.bestLap);
  const fwdDot = Math.sin(player.h) * FX[player.idx] + Math.cos(player.h) * FZ[player.idx];
  $('wrong').classList.toggle('hidden', !(state === 'race' && fwdDot < -0.4 && player.speed > 4));
  drawGauge();
  drawMinimap();
}

// ---------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------
const camPos = new THREE.Vector3(0, 5, -10);
const camLook = new THREE.Vector3();
let camYaw = 0, orbitT = 0;
function updateCamera(dt) {
  const c = player;
  const s = Math.sin(c.h), co = Math.cos(c.h);
  const speed = c.speed;
  if (state === 'menu') {
    orbitT += dt * 0.12;
    camera.position.set(c.x + Math.sin(orbitT) * 9, 2.2, c.z + Math.cos(orbitT) * 9);
    camera.lookAt(c.x, 0.8, c.z);
    camera.fov = 50; camera.updateProjectionMatrix();
    return;
  }
  // chase camera follows the velocity direction a little (shows drift angle)
  const velYaw = speed > 3 ? Math.atan2(...c.worldVel()) : c.h;
  const targetYaw = c.h + clamp(wrapAngle(velYaw - c.h), -0.5, 0.5) * 0.45;
  camYaw += wrapAngle(targetYaw - camYaw) * (1 - Math.exp(-dt * 5));
  const ys = Math.sin(camYaw), yc = Math.cos(camYaw);
  let fov = 60 + clamp(speed * 0.22, 0, 20) + (c.nitroOn ? 8 : 0);
  if (camMode === 0 || camMode === 1) {
    const dist = camMode === 0 ? 6.4 : 9.5, hgt = camMode === 0 ? 2.15 : 3.4;
    const want = new THREE.Vector3(c.x - ys * dist, hgt, c.z - yc * dist);
    camPos.lerp(want, 1 - Math.exp(-dt * 12));
    camera.position.copy(camPos);
    camLook.set(c.x + ys * 3, 1.0, c.z + yc * 3);
  } else if (camMode === 2) {
    camera.position.set(c.x + s * 0.2, 1.22 + c.bounce, c.z + co * 0.2);
    camLook.set(c.x + s * 20, 1.0, c.z + co * 20);
    fov += 6;
  } else {
    camera.position.set(c.x + s * 2.45, 0.55, c.z + co * 2.45);
    camLook.set(c.x + s * 20, 0.6, c.z + co * 20);
    fov += 10;
  }
  // speed vibration + impact shake
  const vib = clamp(speed / 90, 0, 1) * 0.02 + shake;
  camera.position.x += (Math.random() - 0.5) * vib;
  camera.position.y += (Math.random() - 0.5) * vib;
  shake = Math.max(0, shake - dt * 1.2);
  camera.lookAt(camLook);
  if (camMode >= 2) camera.rotateZ(c.roll * 0.6);
  camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------------
// Car visuals
// ---------------------------------------------------------------------
function updateCarVisual(c, dt) {
  const m = c.mesh;
  m.root.position.set(c.x, 0, c.z);
  m.root.rotation.y = c.h;
  // suspension spring-damper for roll/pitch/heave
  const rollT = clamp(-c.latG * 0.035, -0.08, 0.08);
  const pitchT = clamp(-c.ax * 0.0065, -0.06, 0.06);
  c.rollV += (140 * (rollT - c.roll) - 13 * c.rollV) * dt;
  c.pitchV += (160 * (pitchT - c.pitch) - 14 * c.pitchV) * dt;
  c.roll += c.rollV * dt; c.pitch += c.pitchV * dt;
  // road texture bumps
  const bumpF = Math.random() < c.speed * dt * 0.08 ? (Math.random() - 0.5) * 0.4 : 0;
  c.bounceV += (200 * (0 - c.bounce) - 12 * c.bounceV + bumpF * 40) * dt;
  c.bounce += c.bounceV * dt;
  m.body.rotation.set(c.pitch, 0, c.roll);
  m.body.position.y = c.bounce;
  // wheels
  const d = c.delta || 0;
  m.wheels[0].group.rotation.y = d; m.wheels[1].group.rotation.y = d;
  m.wheels[0].spin.rotation.x = c.frontRot; m.wheels[1].spin.rotation.x = c.frontRot;
  m.wheels[2].spin.rotation.x = c.wheelRot; m.wheels[3].spin.rotation.x = c.wheelRot;
  // lights
  m.tailMat.emissiveIntensity = c.brake > 0.1 || c.hand > 0 ? 4 : 0.7;
  // nitro flames
  for (const f of m.flames) {
    f.visible = c.nitroOn;
    if (c.nitroOn) { const k = rand(0.6, 1.1); f.scale.set(0.5 * k, 0.5 * k, 1); f.position.z = -2.55 - k * 0.15; f.material.color.set(Math.random() < 0.3 ? '#ffffff' : '#4f8bff'); }
  }

  // skid marks + smoke from rear wheels
  const s = Math.sin(c.h), co = Math.cos(c.h);
  const fl = c.slip > 0.35 && c.speed > 2;
  for (let w = 0; w < 2; w++) {
    const lx = w ? -TRACK_HALF : TRACK_HALF;
    const wx = c.x + co * lx + s * AXLE_R, wz = c.z - s * lx + co * AXLE_R;
    const last = c.skidLast[w];
    if (fl) {
      if (last) {
        if ((wx - last[0]) ** 2 + (wz - last[1]) ** 2 > 0.25) { addSkid(last[0], last[1], wx, wz, 0.13); c.skidLast[w] = [wx, wz]; }
      } else c.skidLast[w] = [wx, wz];
      const near = (c.x - player.x) ** 2 + (c.z - player.z) ** 2 < 120 * 120;
      if (near && Math.random() < dt * 22 * c.slip) { const [vx, vz] = c.worldVel(); spawnSmoke(wx, wz, clamp(c.slip, 0.3, 1), vx, vz); }
    } else c.skidLast[w] = null;
  }
}

// ---------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------
let last = performance.now();
const camRight = new THREE.Vector3();

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state === 'paused') return;

  // ----- control + physics -----
  if (state === 'countdown') {
    countdown -= dt;
    const n = Math.ceil(countdown);
    if (n !== lastBeep && n >= 0) { lastBeep = n; if (n > 0) { audio.beep(false); setCenter(n); } }
    playerInput(dt);
    // free-rev while on the grid
    player.rpm = lerp(player.rpm, P.idle + player.throttle * 6200, dt * (player.throttle > 0.1 ? 4 : 2.5));
    if (player.rpm > P.red - 100) player.rpm = P.red - 400;
    for (const a of ais) a.rpm = lerp(a.rpm, P.idle + (Math.sin(now / 300 + a.x) > 0.6 ? 3200 : 600), dt * 3);
    if (countdown <= 0) { state = 'race'; audio.beep(true); setCenter('GO!'); setTimeout(() => setCenter(''), 900); }
  } else if (state === 'race' || state === 'finished' || state === 'menu') {
    if (state !== 'menu') raceTime += dt;
    if (state === 'race') playerInput(dt);
    else if (state === 'finished') aiDrive(player, dt);
    if (state !== 'menu') for (const a of ais) aiDrive(a, dt);

    if (state !== 'menu') {
      const SUB = 4, h = dt / SUB;
      for (let k = 0; k < SUB; k++) {
        for (const c of cars) c.step(h);
        carCollisions(cars);
        for (const c of cars) {
          c.idx = nearestIndex(c.x, c.z, c.idx, 6);
          const hit = c.wallCollide();
          if (hit > 0 && c.isPlayer) {
            if (hit > 2.5 && performance.now() - c.wallHit > 250) { audio.crash(Math.min(1, hit / 14)); shake = Math.max(shake, Math.min(0.45, hit / 25)); c.wallHit = performance.now(); }
            else if (c.speed > 3 && Math.random() < 0.15) audio.scrape(Math.min(1, c.speed / 30));
          }
        }
      }
      for (const c of cars) { c.trackUpdate(raceTime); c.autoGearbox(); }
    }
  }

  for (const c of cars) updateCarVisual(c, dt);
  updateSmoke(dt);
  if (skidDirty) { skidGeo.attributes.position.needsUpdate = true; skidDirty = false; }

  // sun & shadows follow the player
  sun.position.set(player.x + SUN_DIR.x * 200, SUN_DIR.y * 200, player.z + SUN_DIR.z * 200);
  sun.target.position.set(player.x, 0, player.z);

  updateCamera(dt);
  sky.position.copy(camera.position);

  // ----- audio -----
  if (audio.ready) {
    const load = clamp(player.ax / 6, 0, 1);
    audio.updateEngine(player.rpm, player.shiftT > 0 || player.limT > 0 ? 0 : player.throttle, load, dt);
    let screech = player.slip;
    camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    const [pvx, pvz] = player.worldVel();
    ais.forEach((a, i) => {
      const dx = a.x - camera.position.x, dz = a.z - camera.position.z;
      const d = Math.hypot(dx, dz) + 0.01;
      const pan = (dx * camRight.x + dz * camRight.z) / d;
      const [avx, avz] = a.worldVel();
      const radial = -((avx - pvx) * dx + (avz - pvz) * dz) / d;
      audio.updateRemote(i, a.rpm, a.throttle, d, pan, radial);
      screech = Math.max(screech, a.slip / (1 + d / 12));
    });
    audio.updateTyres(screech, Math.max(player.speed, 6));
    const i = player.idx;
    const latAbs = Math.abs((player.x - TX[i]) * LX[i] + (player.z - TZ[i]) * LZ[i]);
    audio.updateAmbience(player.speed, player.nitroOn, latAbs > ROAD_W / 2 - 0.3 ? 1 : 0, camMode >= 2);
  }

  // ----- HUD -----
  if (state !== 'menu') {
    updateHUD();
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) $('msg').textContent = ''; }
  }

  renderer.render(scene, camera);
}

function setCenter(t) {
  const el = $('center');
  el.textContent = t;
  el.style.transform = 'scale(1.4)';
  setTimeout(() => (el.style.transform = 'scale(1)'), 60);
}

// ---------------------------------------------------------------------
// Menu wiring
// ---------------------------------------------------------------------
function applyOptions() {
  player.mesh.paint.color.set($('colorSel').value);
  difficulty = parseFloat($('diffSel').value);
  const low = $('gfxSel').value === 'low';
  renderer.setPixelRatio(low ? Math.min(window.devicePixelRatio, 0.85) : Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  sun.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  renderer.setSize(window.innerWidth, window.innerHeight);
}
$('colorSel').addEventListener('change', () => player.mesh.paint.color.set($('colorSel').value));
$('startBtn').addEventListener('click', () => {
  applyOptions();
  audio.init(ais.length);
  audio.resume();
  setupRace();
});
$('againBtn').addEventListener('click', () => { audio.resume(); setupRace(); });
$('resumeBtn').addEventListener('click', togglePause);
$('restartBtn').addEventListener('click', () => { audio.resume(); setupRace(); });

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
document.addEventListener('visibilitychange', () => { if (document.hidden && (state === 'race' || state === 'countdown')) togglePause(); });

// initial showroom
setupRaceGridOnly();
function setupRaceGridOnly() {
  const order = [...ais, player];
  cars.length = 0; cars.push(...order);
  gridPositions();
  cars.length = 0; cars.push(player, ...ais);
}
$('loading').classList.add('hidden');
$('menu').classList.remove('hidden');
requestAnimationFrame(frame);
