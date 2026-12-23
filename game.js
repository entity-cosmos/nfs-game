import * as THREE from 'three';
import { forestPass, pave, PLACES } from './highway.js';
import { Look, REFLECT, lightBar, policeLivery, puddleAt } from './look.js';
import { fitCar, loadParts, lightScene } from './detailing.js';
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

let TOTAL_LAPS = 3;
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
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.15 : 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 3400);

const SUN_DIR = new THREE.Vector3(0.62, 0.36, -0.6).normalize();
const COL_TOP = new THREE.Color('#2f6fd0');
const COL_HORIZON = new THREE.Color('#bdb3a3');
const COL_GROUND = new THREE.Color('#6b6650');
const COL_SUN = new THREE.Color('#fff0d0');
scene.fog = new THREE.Fog(COL_HORIZON.clone(), 70, 900);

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
const look = new Look(renderer, scene, camera, sun, hemi);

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
    SPEED_LIM[i] = Math.min(92, Math.sqrt((1.0 * 9.81) / Math.max(k, 1e-5)));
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
const roadside = new THREE.TextureLoader().load('./assets/shoulder.jpg');
roadside.colorSpace=THREE.SRGBColorSpace;
roadside.wrapS=roadside.wrapT=THREE.RepeatWrapping;
roadside.anisotropy=Math.min(4,maxAniso);
{
  const dry = roadside.clone();
  dry.repeat.set(1100, 1100);
  Object.assign(ground.material, { map: dry, needsUpdate: true });
  ground.material.color.set('#c9a869');
  // clone() copies the image reference before it has loaded, so refresh it afterwards
  const wait = setInterval(() => { if (roadside.image?.complete) { dry.image = roadside.image; dry.needsUpdate = true; clearInterval(wait); } }, 60);
}
const vergeMat = new THREE.MeshStandardMaterial({ map:roadside, color: '#c2a47c', roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, envMapIntensity: 0.5 });
for (const s of [1, -1]) {
  const m = new THREE.Mesh(trackStrip(s * (WALL_OFF + 3), 0.015, s * (ROAD_W / 2), 0.015, 10), vergeMat);
  m.receiveShadow = true; scene.add(m);
}

const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.82, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, envMapIntensity: 0.7 });
vergeMat.side=THREE.DoubleSide;
const road = new THREE.Mesh(trackStrip(ROAD_W / 2, 0.03, -ROAD_W / 2, 0.03, ROAD_TEX_LEN), roadMat);
road.receiveShadow = true;
scene.add(road);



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
  gantry.traverse((o) => o.layers.enable(REFLECT));
  scene.add(gantry);

}
const cullScenery = forestPass({scene,TX,TZ,LX,LZ,DS,trackStrip,canvasTex,distToTrack,sunDir:SUN_DIR});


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
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 6.7), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 }));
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
  gears: [3.3, 2.2, 1.62, 1.28, 1.04, 0.86], rev: 3.1, fd: 3.2, eff: 0.88,
  idle: 900, red: 7600, maxBrake: 15500, drag: 0.39, roll: 190,
};
const L = P.a + P.b;
const G = 9.81;

function torqueCurve(rpm) {
  const x = clamp(rpm / P.red, 0, 1.05);
  return 790 * (0.55 + 0.9 * x - 0.75 * x * x);
}

class Car {
  constructor(color, isPlayer, name) {
    this.mesh = createCarMesh(color, true);
    scene.add(this.mesh.root);
    this.isPlayer = isPlayer;
    this.name = name;
    this.reset(0, 0, 0);
    this.grip = 1.3; this.skill = 1; this.powerMul = 1; this.laneOff = 0; this.laneTarget = 0;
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
    this.drift = 0; this.beta = 0; this.driftM = 0; this.hp = 100;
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

    const muA = P.mu * this.grip, muB = P.muRear * this.grip;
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
    let Fxf = -dir * Math.min(brakeF * 0.7, muA * Fzf);
    const muR = muB * (this.hand > 0 ? 0.6 : 1);
    // ABS-style limiter keeps the rear from locking under the foot brake
    let Fxr = Fdrive - dir * (Math.min(brakeF * 0.3, muB * Fzr * 0.6) + this.hand * Fzr * muA * 0.85);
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
    const mf = muA * Fzf, mr = muR * Fzr;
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
      const rMax = ((muA * G) / speed) * (this.hand > 0 ? 2.2 : 1.25);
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

    if (this.drift) [nvx, nvy, nr] = this.driftStep(dt, speed);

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
    const lock = (this.hand > 0 && speed > 2 ? 0.7 : 0) + (this.brake > 0.85 && Math.abs(Fxf) >= muA * Fzf * 0.98 && speed > 3 ? 0.6 : 0);
    this.slip = clamp(Math.max(lat, this.wheelSpin * 0.9, lock), 0, 1.3);
    if (this.drift) this.slip = clamp(0.45 + Math.abs(this.beta) * 1.1, 0, 1.2);
    this.wheelRot += (vx / P.R) * dt + (this.hand > 0 ? 0 : this.wheelSpin * 40 * dt);
    this.frontRot += (vx / P.R) * dt;
    this.delta = delta;
  }

  // Arcade powerslide (tap the brake while turning). The car holds a slide angle set by
  // the steering while its path keeps curving, so speed is carried through the bend.
  startDrift(dir) {
    if (this.drift) return;
    this.drift = dir; this.driftOut = false; this.driftT = 0; this.offT = 0; this.driftM = 0;
    this.beta = -Math.atan2(this.vy, Math.max(this.vx, 1)); // nose angle relative to travel
  }
  driftStep(dt, speed) {
    const d = this.drift, into = this.steer * d; // 1 = steering into the slide, -1 = counter-steer
    this.driftT += dt;
    const wantsOut = this.throttle < 0.1 || into < 0.12;
    this.offT = wantsOut ? this.offT + dt * (into < -0.4 ? 2 : 1) : 0;
    if (speed < 10 || this.offT > 0.45) this.driftOut = true;
    const k = (into + 1) / 2;
    const target = this.driftOut ? 0 : d * (0.16 + 0.4 * k);
    this.beta += (target - this.beta) * (1 - Math.exp(-dt * (this.driftOut ? 4.5 : 3.4)));
    const turn = this.driftOut ? this.steer * 9 : d * (3 + 15 * k * k);
    const rate = clamp(turn / Math.max(speed, 8), -0.85, 0.85);
    let acc = this.throttle > 0.1 ? (speed < 62 ? 1.6 : -0.6) : -4.5;
    if (this.nitroOn) acc += 6;
    if (this.driftT > 0.35) acc -= this.brake * 9;
    const sp = Math.max(0, speed + acc * dt);
    const travel = this.h + Math.atan2(this.vy, this.vx) + rate * dt;
    const nr = wrapAngle(travel + this.beta - this.h) / dt;
    this.driftM += sp * dt;
    if (this.driftOut && Math.abs(this.beta) < 0.05) { this.drift = 0; return [sp * Math.cos(this.beta), -sp * Math.sin(this.beta), rate]; }
    return [sp * Math.cos(this.beta), -sp * Math.sin(this.beta), nr];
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
      if (vn > 3) this.drift = 0;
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
        if (-vn > 2.5) onImpact(A, Bc, -vn);
        if (-vn > 5) A.drift = Bc.drift = 0;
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
function spawnSmoke(x, z, k, vx, vz, water) {
  const p = smoke[smokeI]; smokeI = (smokeI + 1) % SMOKE_N;
  p.life = 0; p.max = rand(1.2, 2.2); p.k = k;
  p.s.position.set(x + rand(-0.2, 0.2), 0.35, z + rand(-0.2, 0.2));
  p.vx = vx * 0.25 + rand(-0.6, 0.6); p.vz = vz * 0.25 + rand(-0.6, 0.6); p.vy = rand(0.4, 1.2);
  if (water) { p.max = rand(0.35, 0.7); p.vy = rand(1, 2.4); }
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
const RIVALS = [...ais];
const cars = [player, ...ais];
const cops = ['UNIT 12', 'UNIT 47'].map((n) => { const c = new Car('#ffffff', false, n); c.isCop = true; c.baseSkill = 1.06; c.mesh.root.visible = false; c.wait = 0; c.out = true; return c; });
let mode = 'pursuit';           // pursuit | race | free
let bustT = 0, driftShown = 0, takedowns = 0, bonus = null, bonusT = 0;
const hasCops = () => mode !== 'race';
const gapTo = (c) => { let g = player.idx - c.idx; if (g > N / 2) g -= N; if (g < -N / 2) g += N; return g * DS; }; // + = player is ahead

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
  mode = $('modeSel').value;
  TOTAL_LAPS = mode === 'free' ? Infinity : 3;
  ais.length = 0;
  if (mode !== 'free') ais.push(...RIVALS);
  for (const a of RIVALS) a.mesh.root.visible = mode !== 'free';
  cops.forEach((c, k) => { c.out = true; c.mesh.root.visible = false; c.wait = 12 + k * 14; });
  bustT = takedowns = 0; bonus = null; ended = false;
  const order = [...ais, player];
  cars.length = 0; cars.push(...order);
  gridPositions();
  cars.length = 0; cars.push(player, ...ais);
  player.nitro = 0.4;
  ais.forEach((a, k) => {
    a.skill = a.baseSkill * difficulty;
    a.laneTarget = a.laneOff = rand(-3, 3);
  });
  player.powerMul = 1; player.skill = 1;
  for (const p of smoke) p.s.visible = false;
  skidPos.fill(0); skidDirty = true;
  results.length = 0;
  raceTime = 0; countdown = 3.999; lastBeep = 4;
  camYaw = player.h;
  state = 'countdown';
  $('results').classList.add('hidden');
  $('pauseMenu').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouch) $('touch').classList.remove('hidden');
}

let ended = false;
function onImpact(A, B, v) {
  if (state !== 'race' || !(A.isPlayer || B.isPlayer) || !(A.isCop || B.isCop)) return;
  const cop = A.isCop ? A : B;
  hurt(player, v * 1.1); hurt(cop, v * 3.2);
}
function hurt(c, amount) {
  if (state !== 'race' || !hasCops()) return;
  c.hp -= amount;
  if (c.hp > 0) return;
  if (c.isPlayer) {
    flashMsg('WRECKED', 2.5); shake = 0.6; audio.crash(1);
    resetToTrack(c); c.hp = 100;
  } else {
    c.out = true; c.wait = 22; c.wreckT = 3.5; takedowns++;
    cars.splice(cars.indexOf(c), 1);
    audio.crash(1); flashMsg('POLICE UNIT TAKEN DOWN', 2.5);
    player.nitro = Math.min(1, player.nitro + 0.4);
  }
}
function spawnCop(c, k) {
  const i = (player.idx - Math.round((95 + k * 18) / DS) + N) % N, off = k ? 4 : -4;
  c.reset(TX[i] + LX[i] * off, TZ[i] + LZ[i] * off, Math.atan2(FX[i], FZ[i]));
  c.vx = clamp(player.speed + 6, 12, SPEED_LIM[i]);
  while (c.gear < 6 && (c.vx / P.R) * 9.55 * P.gears[c.gear - 1] * P.fd > 6200) c.gear++;
  c.pendingGear = c.gear;
  c.laneOff = c.laneTarget = off; c.out = false; c.wreckT = 0; c.lostT = 0;
  c.mesh.root.visible = true; cars.push(c);
}
function updatePolice(dt) {
  if (!hasCops()) return;
  let close = false;
  cops.forEach((c, k) => {
    if (c.out) {
      if (c.wreckT > 0) {
        c.wreckT -= dt; c.x += Math.sin(c.h) * c.vx * dt; c.z += Math.cos(c.h) * c.vx * dt; c.vx *= Math.exp(-dt * 3);
        if (Math.random() < dt * 25) spawnSmoke(c.x, c.z, 1, 0, 0);
        if (c.wreckT <= 0) c.mesh.root.visible = false;
      }
      c.wait -= dt;
      if (c.wait <= 0 && state === 'race') { spawnCop(c, k); flashMsg('POLICE IN PURSUIT', 2); }
      return;
    }
    const d = Math.hypot(c.x - player.x, c.z - player.z);
    if (d < 11) close = true;
    c.lostT = d > 260 ? c.lostT + dt : 0;
    if (c.lostT > 7) {
      c.out = true; c.wait = 18; c.mesh.root.visible = false; cars.splice(cars.indexOf(c), 1);
      flashMsg('EVADED ' + c.name, 2);
    }
  });
  bustT = close && player.speed < 4 ? bustT + dt : Math.max(0, bustT - dt * 2);
  if (bustT > 3.5 && state === 'race') {
    state = 'finished'; ended = true; flashMsg('BUSTED', 3);
    setTimeout(() => { if (state === 'finished') { showResults(0); $('resTitle').textContent = 'BUSTED'; } }, 1800);
  }
}
// Nitrous is earned by risky driving instead of refilling by itself.
function earnNitrous(dt) {
  const c = player, i = c.idx;
  let gain = 0, label = null;
  if (c.drift && !c.driftOut) { gain += 0.13; driftShown = c.driftM; label = 'DRIFTING ' + Math.round(c.driftM) + ' m'; }
  const lat = (c.x - TX[i]) * LX[i] + (c.z - TZ[i]) * LZ[i];
  const along = Math.sin(c.h) * FX[i] + Math.cos(c.h) * FZ[i];
  if (!label && lat > 1.6 && along > 0.7 && c.speed > 30) { gain += 0.035; label = 'ONCOMING LANE'; }
  for (const o of cars) {
    if (o === c || c.speed < 28) continue;
    const dx = o.x - c.x, dz = o.z - c.z, f = dx * Math.sin(c.h) + dz * Math.cos(c.h), side = dx * Math.cos(c.h) - dz * Math.sin(c.h);
    if (f > 5 && f < 28 && Math.abs(side) < 1.7) { gain += 0.07; label = label || 'SLIPSTREAM'; break; }
  }
  if (gain && !c.nitroOn) c.nitro = Math.min(1, c.nitro + gain * dt);
  if (label) { bonus = label; bonusT = 0.9; } else if ((bonusT -= dt) <= 0) bonus = null;
}

function onFinish(car) {
  if (car.isCop) return;
  results.push(car);
  if (car.isPlayer) {
    state = 'finished';
    const pos = results.indexOf(player) + 1;
    setTimeout(() => { if (state === 'finished') showResults(pos); }, 2200);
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
  $('resTable').innerHTML = mode === 'free' ? `<tr><td>TIME</td><td>${fmtTime(raceTime)}</td></tr><tr><td>TAKEDOWNS</td><td>${takedowns}</td></tr>` : html;
  $('results').classList.remove('hidden');
  $('touch').classList.add('hidden');
}

function standings() {
  return cars.filter((c) => !c.isCop).sort((a, b) => {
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
let brakeTap = false, slide = 0, slideId = null;
const pad = { steer: 0, gas: 0, brake: 0, nitro: false, hand: false, prev: [] };
// Standard-layout controllers: triggers = gas/brake, A/X = nitrous, X/Square = handbrake.
let padSeen = false;
addEventListener('gamepadconnected', () => { padSeen = true; });
function pollPad() {
  if (!padSeen) return;
  const gp = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.mapping === 'standard') : null;
  if (!gp) { pad.steer = pad.gas = pad.brake = 0; pad.nitro = pad.hand = false; return; }
  const x = gp.axes[0] || 0, dz = 0.12, btn = (n) => !!gp.buttons[n]?.pressed, edge = (n) => btn(n) && !pad.prev[n];
  pad.steer = Math.abs(x) < dz ? 0 : -Math.sign(x) * Math.pow((Math.abs(x) - dz) / (1 - dz), 1.4);
  const lt = gp.buttons[6]?.value || 0;
  if (lt > 0.25 && pad.brake <= 0.25) brakeTap = true;
  pad.gas = gp.buttons[7]?.value || 0; pad.brake = lt;
  pad.nitro = btn(0); pad.hand = btn(2);
  if (edge(3)) camMode = (camMode + 1) % 4;
  if (edge(9)) togglePause();
  pad.prev = gp.buttons.map((b) => b.pressed);
}
{
  // Thumb slider: distance dragged from the first touch gives proportional steering.
  const el = $('tSlide'), knob = $('tKnob'); let x0 = 0;
  const find = (e) => [...e.changedTouches].find((t) => t.identifier === slideId);
  const release = (e) => { if (find(e)) { slideId = null; slide = 0; knob.style.transform = ''; } };
  el.addEventListener('touchstart', (e) => { e.preventDefault(); if (slideId !== null) return; const t = e.changedTouches[0]; slideId = t.identifier; x0 = t.clientX; }, { passive: false });
  el.addEventListener('touchmove', (e) => {
    e.preventDefault(); const t = find(e); if (!t) return;
    const v = clamp((t.clientX - x0) / 62, -1, 1);
    slide = -Math.sign(v) * Math.pow(Math.abs(v), 1.25); knob.style.transform = `translateX(${v * 52}px)`;
  }, { passive: false });
  el.addEventListener('touchend', release); el.addEventListener('touchcancel', release);
}
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.repeat) return;
  if (state === 'race' && (e.code === 'ArrowDown' || e.code === 'KeyS')) brakeTap = true;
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
    if (k === 'brake') brakeTap = true;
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
  const keep = { lap: c.lap, lapStart: c.lapStart, bestLap: c.bestLap, nitro: c.nitro, hp: c.hp, finished: c.finished, finishTime: c.finishTime };
  c.reset(TX[i], TZ[i], Math.atan2(FX[i], FZ[i]));
  Object.assign(c, keep);
  c.idx = c.prevIdx = c.lapIdx = i;
}

function playerInput(dt) {
  const left = keys.ArrowLeft || keys.KeyA || touchKeys.left;
  const right = keys.ArrowRight || keys.KeyD || touchKeys.right;
  const gas = keys.ArrowUp || keys.KeyW || touchKeys.gas || pad.gas > 0.05;
  const brk = keys.ArrowDown || keys.KeyS || touchKeys.brake || pad.brake > 0.05;
  const hand = keys.Space || touchKeys.hand || pad.hand;
  const nitro = keys.ShiftLeft || keys.ShiftRight || keys.KeyN || touchKeys.nitro || pad.nitro;
  const c = player;

  // steering with speed-dependent rate and self-centring
  const analog = slide || pad.steer;
  const target = analog || (left ? 1 : 0) - (right ? 1 : 0);
  const rate = analog ? 7 : target === 0 ? 6 : Math.sign(target) !== Math.sign(c.steer) ? 7 : 3.2 / (1 + c.speed * 0.012);
  c.steer += clamp(target - c.steer, -rate * dt, rate * dt);

  // forward / reverse logic
  if (gas && c.gear === -1 && c.vx > -0.5) c.gear = c.pendingGear = 1;
  if (brk && !gas && c.gear >= 1 && c.vx < 0.4 && c.vx > -0.5) c.gear = c.pendingGear = -1;
  let thrIn, brkIn;
  if (c.gear === -1) { thrIn = brk ? 1 : 0; brkIn = gas ? 1 : 0; } else { thrIn = gas ? (pad.gas > 0.05 ? pad.gas : 1) : 0; brkIn = brk ? (pad.brake > 0.05 ? pad.brake : 1) : 0; }
  c.throttle += clamp(thrIn - c.throttle, -dt * 8, dt * 5);
  c.brake += clamp(brkIn - c.brake, -dt * 10, dt * 6);
  // simple traction control at launch for keyboard players
  if (c.wheelSpin > 0.6 && c.speed < 15) c.throttle = Math.min(c.throttle, 0.85);
  // Tap the brake (or handbrake) while turning to throw the car into a slide.
  if ((brakeTap || hand) && !c.drift && c.gear > 0 && c.speed > 15 && Math.abs(c.steer) > 0.3) c.startDrift(Math.sign(c.steer));
  brakeTap = false;
  c.hand = hand && !c.drift ? 1 : 0;
  c.nitroOn = state === 'race' && !!nitro && c.nitro > 0.01 && c.throttle > 0.3 && c.gear > 0;
  if (c.nitroOn) c.nitro = Math.max(0, c.nitro - dt * 0.17);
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
  const gap = c.isCop ? gapTo(c) : 0;
  if (c.isCop) c.powerMul = 1.15 + clamp(gap / 300, 0, 0.35);

  // overtaking / avoidance
  const sF = Math.sin(c.h), cF = Math.cos(c.h);
  let lane = c.laneTarget;
  const myLat = (c.x - TX[c.idx]) * LX[c.idx] + (c.z - TZ[c.idx]) * LZ[c.idx];
  for (const o of cars) {
    if (o === c || (c.isCop && o.isPlayer)) continue;
    const dx = o.x - c.x, dz = o.z - c.z;
    const ahead = dx * sF + dz * cF;
    if (ahead < 0 || ahead > 22) continue;
    const oLat = (o.x - TX[c.idx]) * LX[c.idx] + (o.z - TZ[c.idx]) * LZ[c.idx];
    if (Math.abs(oLat - myLat) < 2.6 && o.speed < c.speed + 2) {
      lane = oLat + (oLat > 0 ? -3.8 : 3.8);
    }
  }
  if (c.isCop && Math.abs(gap) < 45) lane = (player.x - TX[player.idx]) * LX[player.idx] + (player.z - TZ[player.idx]) * LZ[player.idx];
  if (Math.random() < dt * 0.15) c.laneTarget = rand(-3.5, 3.5);
  lane = clamp(lane, -ROAD_W / 2 + 2, ROAD_W / 2 - 2);
  c.laneOff += clamp(lane - c.laneOff, -dt * (c.isCop ? 5 : 3), dt * (c.isCop ? 5 : 3));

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
  if (c.isCop) target = Math.min(target, Math.max(0, player.speed + 3 + gap * 0.7));
  if (ended && c === player) target = 0;
  if (state === 'finished' && c.finished) target *= 0.7;
  if (sp < target - 1) { c.throttle = 1; c.brake = 0; }
  else if (sp > target + 0.8) { c.throttle = 0; c.brake = clamp(0.45 + (sp - target) / 4, 0, 1); }
  else { c.throttle = 0.55; c.brake = 0; }
  if (c.wheelSpin > 0.25) c.throttle *= 0.6;
  if (Math.abs(diff) > 1.2) c.throttle = Math.min(c.throttle, 0.4);
  c.hand = 0; c.nitroOn = false;
  if (c.gear === -1) c.gear = c.pendingGear = 1;

  // stuck recovery
  if (state === 'race' && c.speed < 2 && !(c.isCop && Math.abs(gap) < 25)) { c.stuckT += dt; if (c.stuckT > 2.5) { resetToTrack(c); c.stuckT = 0; } }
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
  const g = gctx, cx = 220, cy = 220, R = 176, maxR = 9000;
  const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, at = (v) => a0 + (a1 - a0) * v;
  g.clearRect(0, 0, 440, 440);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const disc = g.createRadialGradient(cx, cy, 20, cx, cy, R + 12);
  disc.addColorStop(0, 'rgba(8,12,16,.62)'); disc.addColorStop(0.8, 'rgba(8,12,16,.42)'); disc.addColorStop(1, 'rgba(8,12,16,.12)');
  g.fillStyle = disc; g.beginPath(); g.arc(cx, cy, R + 12, 0, 7); g.fill();
  const arc = (r, a, b, w, col) => { g.beginPath(); g.arc(cx, cy, r, a, b); g.lineWidth = w; g.strokeStyle = col; g.stroke(); };
  arc(R, a0, a1, 3, 'rgba(235,242,245,.8)');
  arc(92, 0, 7, 2, 'rgba(235,242,245,.45)');
  arc(R - 22, at(P.red / maxR), a1, 44, 'rgba(205,28,26,.72)');
  for (let k = 0; k <= 18; k++) {
    const a = at(k / 18), big = k % 2 === 0, r1 = R - (big ? 18 : 9);
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    g.lineWidth = big ? 4 : 2; g.strokeStyle = '#eef3f5'; g.stroke();
    if (big) { g.fillStyle = '#eef3f5'; g.font = '600 25px "Segoe UI",Roboto,Arial'; g.fillText(k / 2, cx + Math.cos(a) * (R - 38), cy + Math.sin(a) * (R - 38)); }
  }
  const na = at(clamp(player.rpm / maxR, 0, 1));
  g.beginPath(); g.moveTo(cx + Math.cos(na) * 96, cy + Math.sin(na) * 96); g.lineTo(cx + Math.cos(na) * (R - 4), cy + Math.sin(na) * (R - 4));
  g.lineWidth = 8; g.strokeStyle = '#ff3b2b'; g.stroke();
  // nitrous reserve
  const n0 = Math.PI * 0.8, n1 = Math.PI * 1.3;
  arc(R + 26, n0, n1, 13, 'rgba(120,190,200,.22)');
  if (player.nitro > 0.005) arc(R + 26, n0, n0 + (n1 - n0) * player.nitro, 13, player.nitroOn ? '#e8ffff' : '#5fd3e0');
  g.fillStyle = player.nitro > 0.1 ? '#8fe9f3' : 'rgba(143,233,243,.35)'; g.font = '800 22px Arial'; g.fillText('N₂O', 58, 372);
  g.fillStyle = player.rpm > P.red - 500 ? '#ff4b3a' : '#cfd8dc'; g.font = '700 34px Arial';
  g.fillText(player.gear === -1 ? 'R' : state === 'countdown' ? 'N' : player.gear, cx, cy - 52);
  g.fillStyle = '#fff'; g.font = '800 74px "Segoe UI",Roboto,Arial'; g.fillText(Math.round(player.speed * 3.6), cx, cy + 6);
  g.fillStyle = '#b9c4c8'; g.font = '600 22px Arial'; g.fillText('km/h', cx, cy + 54);
}

// Heading-up strip of the road ahead.
function drawMinimap() {
  const g = mctx, c = player, S = 0.62, s = Math.sin(c.h), k = Math.cos(c.h);
  const pt = (x, z) => { const dx = x - c.x, dz = z - c.z; return [150 - (dx * k - dz * s) * S, 196 - (dx * s + dz * k) * S]; };
  g.clearRect(0, 0, 300, 300);
  g.lineCap = 'round';
  for (const [w, col] of [[17, '10,14,18'], [9, '236,240,240']])
    for (let j = -60; j < 190; j += 5) {
      const a = pt(TX[(c.idx + j + N) % N], TZ[(c.idx + j + N) % N]), b = pt(TX[(c.idx + j + 5 + N) % N], TZ[(c.idx + j + 5 + N) % N]);
      const fade = clamp(Math.min((j + 60) / 30, (190 - j) / 60), 0, 1);
      g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineWidth = w; g.strokeStyle = 'rgba(' + col + ',' + 0.8 * fade + ')'; g.stroke();
    }
  const flash = (performance.now() / 180 | 0) % 2;
  for (const o of cars) {
    if (o === c) continue;
    const [x, y] = pt(o.x, o.z);
    if (x < 8 || x > 292 || y < 8 || y > 262) continue;
    g.beginPath(); g.arc(x, y, 9, 0, 7); g.fillStyle = o.isCop ? (flash ? '#ff2a20' : '#2a62ff') : '#ffb648'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#111'; g.stroke();
  }
  g.beginPath(); g.moveTo(150, 178); g.lineTo(166, 212); g.lineTo(150, 203); g.lineTo(134, 212); g.closePath();
  g.fillStyle = '#3df06a'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#0c2a14'; g.stroke();
  g.font = '700 25px "Segoe UI",Roboto,Arial'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 8;
  g.fillText(PLACES[Math.floor((c.idx / N) * PLACES.length)].toUpperCase(), 150, 286); g.shadowBlur = 0;
}

let hudN = 0;
function updateHUD() {
  if (hudN++ % 2) return; // 30 Hz is plenty for the dials
  const order = standings(), free = mode === 'free';
  $('pos').innerHTML = free ? '' : ordinal(order.indexOf(player) + 1).toUpperCase() + '<small> /' + order.length + '</small>';
  $('lap').textContent = free ? 'FREE DRIVE' : 'LAP ' + clamp(player.lap, 1, TOTAL_LAPS) + '/' + TOTAL_LAPS;
  $('times').textContent = fmtTime(state === 'countdown' ? 0 : player.finished ? player.finishTime : raceTime) + (isFinite(player.bestLap) ? '  BEST ' + fmtTime(player.bestLap) : '');
  const active = cops.filter((c) => !c.out);
  $('pursuit').classList.toggle('hidden', !hasCops());
  $('pursuit').classList.toggle('live', active.length > 0);
  $('chase').textContent = active.length ? 'PURSUIT  ' + Math.round(Math.min(...active.map((c) => Math.hypot(c.x - player.x, c.z - player.z)))) + ' m' : 'NO PURSUIT';
  $('hpBar').style.width = clamp(player.hp, 0, 100) + '%';
  $('bust').classList.toggle('hidden', bustT < 0.3);
  $('bustBar').style.width = clamp(bustT / 3.5, 0, 1) * 100 + '%';
  $('bonus').textContent = bonus || '';
  const fwdDot = Math.sin(player.h) * FX[player.idx] + Math.cos(player.h) * FZ[player.idx];
  $('wrong').classList.toggle('hidden', !(state === 'race' && !free && fwdDot < -0.4 && player.speed > 4));
  drawGauge();
  drawMinimap();
}

// ---------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------
const camPos = new THREE.Vector3(0, 5, -10);
const camLook = new THREE.Vector3();
let camYaw = 0, orbitT = -.8;
function updateCamera(dt) {
  const c = player;
  const s = Math.sin(c.h), co = Math.cos(c.h);
  const speed = c.speed;
  if (state === 'menu') {
    orbitT += dt * .22;
    const angle = c.h + .96 + Math.sin(orbitT)*.42;
    const radius = Math.max(5.3,5.7/camera.aspect);
    camera.position.set(c.x + Math.sin(angle)*radius, 1.28, c.z + Math.cos(angle)*radius);
    camera.lookAt(c.x, camera.aspect<1 ? .16 : .77, c.z);
    if(camera.aspect>=1) camera.rotateY(Math.atan(.21*camera.aspect));
    camera.fov = 50; camera.updateProjectionMatrix();
    return;
  }
  // chase camera follows the velocity direction a little (shows drift angle)
  const velYaw = speed > 3 ? Math.atan2(...c.worldVel()) : c.h;
  const targetYaw = c.h + clamp(wrapAngle(velYaw - c.h), -0.7, 0.7) * (c.drift ? 0.8 : 0.45);
  camYaw += wrapAngle(targetYaw - camYaw) * (1 - Math.exp(-dt * 5));
  const ys = Math.sin(camYaw), yc = Math.cos(camYaw);
  let fov = (camera.aspect>1 ? 46 : 60) + clamp(speed * 0.24, 0, 16) + (c.nitroOn ? 8 : 0);
  if (camMode === 0 || camMode === 1) {
    const dist = camMode === 0 ? (camera.aspect>1 ? 5.5 : 6.8) + (c.nitroOn ? 0.7 : 0) : 9.5, hgt = camMode === 0 ? 1.72 : 3.4;
    const want = new THREE.Vector3(c.x - ys * dist, hgt, c.z - yc * dist);
    // Yaw already trails the car. Keep chase distance independent of frame rate and speed.
    camPos.copy(want);
    camera.position.copy(camPos);
    camLook.set(c.x + ys * 3, .82, c.z + yc * 3);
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
  const braking = c.brake > .1 || c.hand > 0;
  m.tailMat.emissiveIntensity = braking ? 5 : .82;
  for(const light of m.glows || []) light.material.opacity=braking ? .95 : .32;
  // nitro flames
  for (const f of m.flames) {
    f.visible = c.nitroOn;
    if (c.nitroOn) { const k = rand(0.6, 1.1); f.scale.set(0.5 * k, 0.5 * k, 1); f.position.z = -2.55 - k * 0.15; f.material.color.set(Math.random() < 0.3 ? '#ffffff' : '#4f8bff'); }
  }

  // skid marks + smoke from rear wheels
  const s = Math.sin(c.h), co = Math.cos(c.h);
  c.flash?.(performance.now() / 1000);
  if (c.speed > 16 && puddleAt(c.x, c.z) && (c.x - player.x) ** 2 + (c.z - player.z) ** 2 < 6400 && Math.random() < dt * 45) {
    const lx = Math.random() < 0.5 ? TRACK_HALF : -TRACK_HALF, [vx, vz] = c.worldVel();
    spawnSmoke(c.x + co * lx - s * 1.7, c.z - s * lx - co * 1.7, 0.55, vx * 2.6, vz * 2.6, true);
  }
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
  const rawDt = (now - last) / 1000;
  let dt = Math.min(0.05, rawDt);
  last = now;
  pollPad();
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
    if (state !== 'menu') for (const a of cars) if (a !== player) aiDrive(a, dt);
    if (state === 'race') earnNitrous(dt);
    if (state !== 'menu') updatePolice(dt);

    if (state !== 'menu') {
      const SUB = 4, h = dt / SUB;
      for (let k = 0; k < SUB; k++) {
        for (const c of cars) c.step(h);
        carCollisions(cars);
        for (const c of cars) {
          c.idx = nearestIndex(c.x, c.z, c.idx, 6);
          const hit = c.wallCollide();
          if (hit > 0 && c.isPlayer) {
            if (hit > 2.5 && performance.now() - c.wallHit > 250) { audio.crash(Math.min(1, hit / 14)); shake = Math.max(shake, Math.min(0.45, hit / 25)); if (hit > 5) hurt(player, hit * 0.9); c.wallHit = performance.now(); }
            else if (c.speed > 3 && Math.random() < 0.15) audio.scrape(Math.min(1, c.speed / 30));
          }
        }
      }
      for (const c of cars) { if (!c.isCop) c.trackUpdate(raceTime); c.autoGearbox(); }
    }
  }

  const range = $('gfxSel').value==='low' ? 19 : 48;
  for (const c of [...cars, ...cops.filter((k) => k.out && k.wreckT > 0)]) {
    c.detail?.(c.isPlayer || (c.isCop && $('gfxSel').value !== 'low') || Math.hypot(c.x-player.x,c.z-player.z)<range);
    updateCarVisual(c, dt);
  }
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
    [...RIVALS, ...cops].forEach((a, i) => {
      if (!cars.includes(a)) { audio.silence(i); return; }
      const dx = a.x - camera.position.x, dz = a.z - camera.position.z;
      const d = Math.hypot(dx, dz) + 0.01;
      const pan = (dx * camRight.x + dz * camRight.z) / d;
      const [avx, avz] = a.worldVel();
      const radial = -((avx - pvx) * dx + (avz - pvz) * dz) / d;
      audio.updateRemote(i, a.rpm, a.throttle, d, pan, radial);
      if (a.isCop) audio.updateSiren(i - RIVALS.length, d, pan, radial);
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

  cullScenery(camera.position.x, camera.position.z);
  look.render(clamp((player.speed - 22) / 70, 0, 1) * 0.12 + (player.nitroOn ? 0.09 : 0), player.nitroOn ? 1 : 0);
  tuneQuality(rawDt);
}

// Drop the costliest effects, one at a time, if the device cannot hold ~28 fps.
let slowT = 0, slowN = 0;
function tuneQuality(d) {
  if (state !== 'race' || d > 0.5) { slowT = slowN = 0; return; }
  slowT += d; slowN++;
  if (slowT < 3) return;
  const fps = slowN / slowT; slowT = slowN = 0;
  if (fps > 28 || look.level === 0) return;
  look.setLevel(look.level - 1);
  if (look.level === 0) renderer.setPixelRatio(Math.min(window.devicePixelRatio, 0.85));
  look.resize();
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
  renderer.setPixelRatio(low ? Math.min(window.devicePixelRatio, 0.85) : Math.min(window.devicePixelRatio, isTouch ? 1.15 : 1.5));
  renderer.shadowMap.enabled = true;
  sun.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  renderer.setSize(window.innerWidth, window.innerHeight);
  look.setLevel(low ? 0 : 2);
  look.resize();
}
$('colorSel').addEventListener('change', () => player.mesh.paint.color.set($('colorSel').value));
$('startBtn').addEventListener('click', () => {
  applyOptions();
  audio.init(RIVALS.length, cops.length);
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
  look.resize();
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
const upgrades = await Promise.allSettled([
  loadParts().then(parts => [...cars, ...cops].forEach(c=>fitCar(c,parts))),
  pave(roadMat,canvasTex,maxAniso),
  lightScene(scene,sky,sun)
]);
for(const result of upgrades) if(result.status==='rejected') console.warn('Using base graphics:',result.reason);
for (const c of cops) { policeLivery(c.mesh.paint, canvasTex); lightBar(c, softTex); }
for (const c of [...cars, ...cops]) c.mesh.root.traverse((o) => { if (!(o.material?.map === blobTex)) o.layers.enable(REFLECT); });
look.wetRoad(roadMat);
look.setLevel(2); look.resize();
if (isTouch) $('touch').classList.add('slide');
$('steerSel').addEventListener('change', () => $('touch').classList.toggle('slide', $('steerSel').value === 'slide'));
$('loading').classList.add('hidden');
$('menu').classList.remove('hidden');
requestAnimationFrame(frame);

// Small hook used by automated tests.
window.__vr = { audio, TX, TZ, SPEED_LIM, N, DS, player, cars, cops, ais, keys, look, get state() { return state; }, get mode() { return mode; }, frame, setupRace, standings, camera };
