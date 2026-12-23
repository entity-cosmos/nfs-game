import * as T from 'three';

// Rendering features for the wet, hazy mountain-road look:
//  - planar reflections + puddles on the road
//  - a single post pass: speed blur, warm grade, vignette
// Objects on layer REFLECT are the ones mirrored in the road.
export const REFLECT = 1;
const PUDDLE_M = 74; // metres per repeat of the puddle map

// Tileable value noise -> puddle mask, readable from JS (spray) and GLSL (shading).
const SIZE = 256;
const mask = new Uint8Array(SIZE * SIZE);
{
  let seed = 4021;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const layers = [5, 11, 23, 47].map((n) => ({ n, g: Float32Array.from({ length: n * n }, rnd) }));
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    let v = 0, amp = 0.5;
    for (const { n, g } of layers) {
      const fx = (x / SIZE) * n, fy = (y / SIZE) * n, ix = fx | 0, iy = fy | 0, tx = sm(fx - ix), ty = sm(fy - iy);
      const at = (a, b) => g[(b % n) * n + (a % n)];
      v += amp * ((at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty);
      amp *= 0.5;
    }
    mask[y * SIZE + x] = Math.max(0, Math.min(255, v * 272));
  }
}
const puddleTex = new T.DataTexture(mask, SIZE, SIZE, T.RedFormat);
puddleTex.wrapS = puddleTex.wrapT = T.RepeatWrapping;
puddleTex.minFilter = T.LinearMipmapLinearFilter;
puddleTex.magFilter = T.LinearFilter;
puddleTex.generateMipmaps = true;
puddleTex.needsUpdate = true;

export function puddleAt(x, z) {
  const f = (v) => (((v / PUDDLE_M) % 1) + 1) % 1 * SIZE | 0;
  return mask[f(z) * SIZE + f(x)] > 145;
}

export class Look {
  constructor(renderer, scene, camera, sun, hemi) {
    Object.assign(this, { renderer, scene, camera });
    this.level = 2; // 2 = reflections + post, 1 = post only, 0 = direct
    for (const l of [sun, hemi]) l.layers.enable(REFLECT);
    this.mirror = new T.PerspectiveCamera();
    this.mirror.layers.set(REFLECT);
    this.mirrorRT = new T.WebGLRenderTarget(16, 16, { type: T.HalfFloatType });
    this.mainRT = new T.WebGLRenderTarget(16, 16, { type: T.HalfFloatType, samples: 4 });
    this.u = { uMirror: { value: this.mirrorRT.texture }, uMirrorM: { value: new T.Matrix4() }, uMirrorOn: { value: 0 }, uPuddle: { value: puddleTex } };
    this.fogLinear = scene.fog.color.clone();
    this.fogDirect = scene.fog.color.clone().convertLinearToSRGB();
    this.dir = new T.Vector3();
    this.size = new T.Vector2();

    this.post = new T.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tex: { value: this.mainRT.texture }, blur: { value: 0 }, boost: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D tex; uniform float blur, boost; varying vec2 vUv;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main(){
          vec2 d = vUv - vec2(0.5, 0.56);
          // Keep the player's car sharp; streak everything towards the screen edge.
          float car = 1.0 - smoothstep(0.6, 1.25, length((vUv - vec2(0.5, 0.34)) / vec2(0.24, 0.3)));
          float amt = blur * smoothstep(0.08, 0.6, length(d)) * (1.0 - car);
          float j = hash(gl_FragCoord.xy);
          vec3 c = vec3(0.0);
          for (int i = 0; i < 8; i++) c += min(texture2D(tex, vUv - d * amt * (float(i) + j) / 8.0).rgb, vec3(12.0));
          c /= 8.0;
          c *= vec3(1.07, 1.0, 0.89);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          vec3 o = gl_FragColor.rgb;
          float l = dot(o, vec3(0.299, 0.587, 0.114));
          o = mix(vec3(l), o, 0.94);
          o = mix(o, o * o * (3.0 - 2.0 * o), 0.38);
          o += vec3(0.0, 0.035, 0.09) * boost * smoothstep(0.25, 0.75, length(d));
          o *= 1.0 - 0.42 * smoothstep(0.42, 0.95, length(d * vec2(1.05, 1.15)));
          gl_FragColor = vec4(o, 1.0);
        }`,
    });
    this.postScene = new T.Scene();
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.post);
    quad.frustumCulled = false;
    this.postScene.add(quad);
    this.postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  wetRoad(material) {
    material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWet;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWet = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWet; uniform sampler2D uMirror, uPuddle; uniform mat4 uMirrorM; uniform float uMirrorOn;')
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float puddle = smoothstep(0.5, 0.64, texture2D(uPuddle, vWet.xz / ${PUDDLE_M.toFixed(1)}).r);
          diffuseColor.rgb *= mix(0.86, 0.42, puddle);
          roughnessFactor = mix(roughnessFactor * 0.72, 0.07, puddle);`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, puddle * 0.94));')
        .replace('#include <opaque_fragment>', `
          if (uMirrorOn > 0.5) {
            vec4 m = uMirrorM * vec4(vWet, 1.0);
            vec2 ruv = m.xy / m.w + (normal.xy - nonPerturbedNormal.xy) * 0.05;
            float spread = mix(0.03, 0.004, puddle);
            vec3 refl = vec3(0.0);
            for (int i = -2; i <= 2; i++) refl += min(texture2D(uMirror, ruv + vec2(0.0, float(i) * spread)).rgb, vec3(4.0));
            refl *= 0.2;
            float cosT = saturate(dot(normalize(vViewPosition), nonPerturbedNormal));
            float fres = 0.04 + 0.96 * pow(1.0 - cosT, 5.0);
            outgoingLight = mix(outgoingLight, refl, clamp(fres * mix(0.42, 1.25, puddle), 0.0, 0.9));
          }
          #include <opaque_fragment>`);
    };
    material.needsUpdate = true;
  }

  resize() {
    this.renderer.getDrawingBufferSize(this.size);
    this.mainRT.setSize(this.size.x, this.size.y);
    this.mirrorRT.setSize(Math.max(16, this.size.x * 0.4 | 0), Math.max(16, this.size.y * 0.4 | 0));
  }

  setLevel(n) {
    this.level = n;
    this.u.uMirrorOn.value = n >= 2 ? 1 : 0;
    // Three.js mixes fog after sRGB encoding when drawing straight to the canvas.
    this.scene.fog.color.copy(n > 0 ? this.fogLinear : this.fogDirect);
  }

  render(blur, boost) {
    const { renderer, scene, camera, mirror } = this;
    if (this.level >= 2) {
      camera.updateMatrixWorld();
      camera.getWorldDirection(this.dir);
      mirror.position.set(camera.position.x, -camera.position.y, camera.position.z);
      mirror.lookAt(mirror.position.x + this.dir.x, mirror.position.y - this.dir.y, mirror.position.z + this.dir.z);
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      mirror.updateMatrixWorld();
      this.u.uMirrorM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
      const auto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.mirrorRT);
      renderer.render(scene, mirror);
      renderer.shadowMap.autoUpdate = auto;
    }
    if (this.level === 0) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
    renderer.setRenderTarget(this.mainRT);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.post.uniforms.blur.value = blur;
    this.post.uniforms.boost.value = boost;
    renderer.render(this.postScene, this.postCam);
  }
}

// Black-and-white police livery, painted by position so it follows the body panels.
export function policeLivery(paint, canvasTex) {
  const map = canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#0b0d12'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'italic 900 190px Arial'; g.fillText('POLICE', w / 2, h / 2 + 8, w * 0.94);
  }, false);
  paint.color.set('#ffffff');
  paint.metalness = 0.12;
  paint.onBeforeCompile = (sh) => {
    sh.uniforms.uText = { value: map };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPart, vPartN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = position; vPartN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPart, vPartN; uniform sampler2D uText;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float door = smoothstep(-1.02, -0.99, vPart.z) * (1.0 - smoothstep(0.86, 0.89, vPart.z));
        vec2 tuv = vec2((vPart.z + 0.85) / 1.6, (vPart.y - 0.44) / 0.36);
        if (vPart.x > 0.0) tuv.x = 1.0 - tuv.x;
        float txt = 1.0;
        if (abs(vPartN.x) > 0.45 && tuv.x > 0.0 && tuv.x < 1.0 && tuv.y > 0.0 && tuv.y < 1.0) txt = texture2D(uText, tuv).r;
        diffuseColor.rgb = mix(vec3(0.008, 0.009, 0.012), vec3(0.82) * txt, door);`);
  };
  paint.customProgramCacheKey = () => 'police';
  paint.needsUpdate = true;
}

export function lightBar(car, glowTex) {
  const bar = new T.Group();
  bar.position.set(0, 1.26, -0.32);
  bar.add(new T.Mesh(new T.BoxGeometry(1.06, 0.05, 0.2), new T.MeshStandardMaterial({ color: '#111', roughness: 0.4 })));
  const lamps = [[0.3, 0x1440ff], [-0.3, 0xff1010]].map(([x, color]) => {
    const mat = new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1, roughness: 0.2 });
    const lamp = new T.Mesh(new T.BoxGeometry(0.44, 0.1, 0.22), mat);
    lamp.position.set(x, 0.07, 0); bar.add(lamp);
    const glow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color, blending: T.AdditiveBlending, transparent: true, depthWrite: false }));
    glow.position.set(x, 0.12, 0); bar.add(glow);
    return { mat, glow };
  });
  car.mesh.body.add(bar);
  car.flash = (time) => lamps.forEach((l, i) => {
    const phase = (time * 2.2 + i * 0.5) % 1, on = phase < 0.4 && (phase * 10) % 1 < 0.62;
    l.mat.emissiveIntensity = on ? 9 : 0.25;
    l.glow.visible = on; l.glow.scale.setScalar(on ? 2.3 : 1);
  });
}
