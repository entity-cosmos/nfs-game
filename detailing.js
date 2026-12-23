import * as T from 'three';
import { RGBELoader } from './vendor/three/RGBELoader.js';

async function read(url) {
  const res = await fetch('./assets/' + url);
  if (!res.ok) throw new Error(url + ': ' + res.status);
  return url.endsWith('json') ? res.json() : res.arrayBuffer();
}
export async function loadParts() {
  const [layout, data] = await Promise.all([read('italia.json'), read('italia.bin')]);
  let offset = 0;
  return layout.map(([wheel, name, material, floats, indices]) => {
    const g = new T.BufferGeometry();
    const buf = new T.InterleavedBuffer(new Float32Array(data, offset, floats), 6);
    offset += floats * 4;
    g.setAttribute('position', new T.InterleavedBufferAttribute(buf, 3, 0));
    g.setAttribute('normal', new T.InterleavedBufferAttribute(buf, 3, 3));
    g.setIndex(new T.BufferAttribute(new Uint32Array(data, offset, indices), 1));
    offset += indices * 4;
    return {wheel, name, material, g};
  });
}
const finish = (color, metalness, roughness) => new T.MeshStandardMaterial({color, metalness, roughness});
const trim = [finish(0x611718,0,.55),null,finish(0x202125,.15,.44),finish(0x98999b,.86,.26),
  finish(0xf7ffff,.38,.12),finish(0xffeddc,.1,.18),null,finish(0x979ba1,.9,.26),finish(0x18191a,0,.79),
  finish(0x0c1420,.47,.095),finish(0xc8cacf,.97,.15),null,finish(0x242427,.44,.32),
  null,null,finish(0x113499,.1,.5),finish(0xffbc13,.3,.29)];
trim[5].emissive.set(0xffeacc);
const caliper = finish(0xcb1010,.38,.28);
const rotor = finish(0x505052,.73,.42);
export function fitCar(car, parts) {
  const {body, wheels, flames, paint, tailMat} = car.mesh;
  const old = body.children.filter(o=>!flames.includes(o));
  const detailed = new T.Group();
  body.add(detailed);
  paint.roughness = .215;
  paint.metalness = .61;
  paint.clearcoatRoughness = .075;
  const pivots = [[.843,-1.155],[-.829,-1.154],[.821,1.495],[-.824,1.496]];
  const wheelsHD = wheels.map((w,i)=>{
    const group = new T.Group(), spin = new T.Group();
    group.position.set(pivots[i][0],.358,-pivots[i][1]);
    group.add(spin); car.mesh.root.add(group);
    return {group,spin};
  });
  for (const {wheel,name,material,g} of parts) {
    const mat = name==='body' ? paint : name==='lights_red' ? tailMat : name==='brakes' ? caliper : name==='brake' ? rotor : trim[material];
    // A null material aborts the entire Three.js render, not just this part.
    const piece = new T.Mesh(g,mat ?? trim[2]);
    piece.castShadow = name==='body' || name==='glass' || name==='tire';
    piece.receiveShadow = name==='body';
    (wheel ? wheelsHD[wheel-1].spin : detailed).add(piece);
  }
  flames.forEach((f,i)=>{f.position.x=i ? .16 : -.16; f.position.y=.445;});
  car.mesh.glows=[-1,1].map(side=>{
    const lamp=new T.Sprite(new T.SpriteMaterial({map:flames[0].material.map,color:0xff1808,blending:T.AdditiveBlending,depthWrite:false,transparent:true}));
    lamp.position.set(side*.775,.875,-2.115);lamp.scale.set(.55,.43,1);detailed.add(lamp);return lamp;
  });
  let active;
  car.detail = enabled => {
    if (enabled===active) return;
    active=enabled;
    old.forEach(o=>o.visible=!enabled);
    detailed.visible=enabled;
    wheels.forEach(w=>w.group.visible=!enabled);
    wheelsHD.forEach(w=>w.group.visible=enabled);
    car.mesh.wheels=enabled?wheelsHD:wheels;
  };
  car.detail(car.isPlayer);
}
export async function lightScene(scene,sky,sun) {
  const hdr = await new RGBELoader().loadAsync('./assets/day.hdr');
  hdr.mapping=T.EquirectangularReflectionMapping;
  sky.visible=false;
  scene.background=scene.environment=hdr;
  scene.backgroundBlurriness=.025;
  scene.backgroundIntensity=1.05;
  sun.color.set(0xffd5ad);
  sun.intensity=3.55;
}
