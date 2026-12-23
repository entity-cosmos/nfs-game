import * as T from 'three';
import { REFLECT } from './look.js';

// Independent seeded scenery so landmarks stay fixed across races.
let seed = 719;
function random(a=0,b=1){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return a+(b-a)*seed/4294967296;}
const steel = new T.MeshStandardMaterial({color:0x949994,metalness:.65,roughness:.41,side:T.DoubleSide});
const post = new T.MeshStandardMaterial({color:0x444947,metalness:.42,roughness:.65});

export async function pave(material,canvasTex,aniso){
  const loader=new T.TextureLoader();
  const [diff,norm,rough]=await Promise.all(['diff','nor_gl','rough'].map(k=>loader.loadAsync('./assets/road-'+k+'.jpg')));
  const map=canvasTex(2048,2048,(g,w,h)=>{
    for(let x=0;x<3;x++)for(let y=0;y<4;y++)g.drawImage(diff.image,x*w/3,y*h/4,Math.ceil(w/3),h/4);
    // Baked rubber on the travel lines, intermittent resurfacing seams.
    for(let i=0;i<4;i++)for(let side of [-1,1]){
      const mid=(i+.5)*512+side*100;
      const fade=g.createLinearGradient(mid-80,0,mid+80,0);
      fade.addColorStop(0,'#080a0b00');fade.addColorStop(.5,'#080a0b53');fade.addColorStop(1,'#080a0b00');
      g.fillStyle=fade;g.fillRect(mid-80,0,160,h);
      for(let k=0;k<130;k++){g.fillStyle='#06060417';g.fillRect(mid+random(-65,65),random(0,h),random(.3,2),random(20,350));}
    }
    for(let x of [510,1024,1535]){g.fillStyle='#14141389';g.fillRect(x-2,0,5,h);}
    g.globalAlpha=.85;g.fillStyle='#eeeae1';
    for(let x of [50,1982])g.fillRect(x,0,16,h);
    for(let x of [504,1528])for(let y of [0,1024])g.fillRect(x,y,14,365);
    g.fillStyle='#efac37';for(let x of [1001,1033])g.fillRect(x,0,14,h);
    g.globalAlpha=.22;g.drawImage(diff.image,0,0,w,h);g.globalAlpha=1;
    for(let k=0;k<38000;k++){g.fillStyle='#24211f50';g.fillRect(random(0,w),random(0,h),random(1,4),random(1,9));}
  });
  diff.dispose();
  for(const t of [norm,rough]){t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(3,4);t.anisotropy=Math.min(aniso,8);}
  material.map.dispose();material.map=map;material.normalMap=norm;material.roughnessMap=rough;
  material.normalScale.set(.36,.36);material.roughness=.72;material.envMapIntensity=.62;material.needsUpdate=true;
}

function evergreen(canvasTex){
  const tex=canvasTex(512,1024,(g)=>{
    g.fillStyle='#33291f';g.beginPath();g.moveTo(244,1024);g.lineTo(256,4);g.lineTo(267,1024);g.fill();
    // Drooping boughs with gaps between them, sunlit along the upper edge.
    for(let i=0;i<150;i++){
      const height=.02+.9*(i/150),y=height*940+random(-8,8);
      const reach=(12+225*Math.pow(height,.8))*random(.5,1)*(i%2?1:-1);
      const droop=Math.abs(reach)*random(.12,.38);
      g.strokeStyle='#2b261b';g.lineWidth=2.5;g.beginPath();g.moveTo(256,y);g.quadraticCurveTo(256+reach*.5,y+droop*.3,256+reach,y+droop);g.stroke();
      for(let j=0;j<120;j++){
        const u=Math.pow(random(),.8),x=256+reach*u,yy=y+droop*u*u;
        const len=(7+20*height)*(1.1-u*.6);
        const v=random(.5,1.25)*(j%4===0?1.5:1);
        g.strokeStyle='rgb('+Math.floor(47*v)+','+Math.floor(57*v)+','+Math.floor(34*v)+')';
        g.lineWidth=random(1,2.6);g.beginPath();g.moveTo(x,yy);
        g.lineTo(x+Math.sign(reach)*random(-2,len*.7),yy+random(-len*.35,len));g.stroke();
      }
    }
  },false);
  tex.anisotropy=1;
  return new T.MeshBasicMaterial({map:tex,alphaTest:.3,side:T.DoubleSide});
}
function dryGrass(canvasTex){
  const tex=canvasTex(256,128,(g,w,h)=>{
    for(let k=0;k<230;k++){
      // Fine blades fanning out from a narrow base, shorter towards the edges.
      const o=(random()+random()+random()-1.5)/1.5,x=w/2+o*62,lean=o*random(20,64)+random(-12,12),top=6+Math.abs(o)*70+random(0,46);
      const v=random(.6,1.2);
      g.strokeStyle='rgb('+Math.min(255,Math.floor(196*v))+','+Math.floor(158*v)+','+Math.floor(88*v)+')';
      g.lineWidth=random(.7,1.6);g.beginPath();g.moveTo(x,h);g.quadraticCurveTo(x+lean*.2,h*.6,x+lean,top);g.stroke();
    }
  },false);
  tex.anisotropy=1;
  const mat=new T.MeshLambertMaterial({map:tex,alphaTest:.3,side:T.DoubleSide});
  // Both faces keep the upward normal; flipping it would leave back faces black.
  mat.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <normal_fragment_begin>','vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;');};
  return mat;
}
// Two crossed cards with upward normals, so tufts are lit like the ground beneath them.
function crossed(){
  const g=new T.BufferGeometry(),p=[],u=[],n=[],ix=[];
  [[1,0],[0,1]].forEach(([x,z],k)=>{
    p.push(-x/2,0,-z/2,x/2,0,z/2,x/2,1,z/2,-x/2,1,-z/2);u.push(0,0,1,0,1,1,0,1);
    for(let q=0;q<4;q++)n.push(0,1,0);
    ix.push(...[0,1,2,0,2,3].map(v=>v+k*4));
  });
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(u,2));
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3));g.setIndex(ix);return g;
}

// Pine-covered ridges around the valley. Light and haze are baked into vertex colours.
function mountains(scene,TX,TZ,sunDir,haze){
  let cx=0,cz=0;const n=TX.length;
  for(let i=0;i<n;i++){cx+=TX[i]/n;cz+=TZ[i]/n;}
  let r0=0;for(let i=0;i<n;i++)r0=Math.max(r0,Math.hypot(TX[i]-cx,TZ[i]-cz));
  r0+=70;
  const table=Float32Array.from({length:4096},()=>random());
  const val=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),f=v=>v*v*(3-2*v),a=f(x-ix),b=f(y-iy);
    const at=(p,q)=>table[((p*57+q*131)%4096+4096)%4096];
    return (at(ix,iy)*(1-a)+at(ix+1,iy)*a)*(1-b)+(at(ix,iy+1)*(1-a)+at(ix+1,iy+1)*a)*b;};
  const fbm=(x,y)=>val(x,y)*.52+val(x*2.1,y*2.1)*.27+val(x*4.3,y*4.3)*.14+val(x*9,y*9)*.07;
  const height=(x,z)=>{
    const d=Math.hypot(x-cx,z-cz)-r0;if(d<=0)return -2;
    const rise=1-Math.exp(-d/330);
    return rise*(40+430*Math.pow(fbm(x/420+40,z/420+40),1.55))*(1+.35*Math.abs(fbm(x/95,z/95)-.5))-2;
  };
  const S=260,R=26,pos=[],col=[],ix=[],c=new T.Color(),rock=new T.Color('#94785a'),pine=new T.Color('#3b4229'),grass=new T.Color('#9b8350');
  const normal=(x,z)=>{const e=9;return new T.Vector3(height(x-e,z)-height(x+e,z),2*e,height(x,z-e)-height(x,z+e)).normalize();};
  const hazeAt=(x,z,y)=>{const d=Math.hypot(x-cx,z-cz)-r0*.55;return Math.min(.8,.05+d/3600+.38*Math.exp(-Math.max(y,0)/30));};
  for(let j=0;j<=R;j++)for(let i=0;i<=S;i++){
    const a=i/S*Math.PI*2,r=r0+1500*Math.pow(j/R,1.25),x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r,y=height(x,z);
    const nn=normal(x,z),lit=.22+.95*Math.max(0,nn.dot(sunDir));
    c.copy(grass).lerp(pine,T.MathUtils.smoothstep(fbm(x/130+9,z/130),.38,.56)).lerp(rock,T.MathUtils.smoothstep(1-nn.y,.16,.34));
    c.multiplyScalar(lit*(.8+.4*fbm(x/22,z/22))).lerp(haze,hazeAt(x,z,y));
    pos.push(x,y,z);col.push(c.r,c.g,c.b);
    if(i<S&&j<R){const k=j*(S+1)+i;ix.push(k,k+1,k+S+1,k+1,k+S+2,k+S+1);}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.setIndex(ix);
  const ridge=new T.Mesh(g,new T.MeshBasicMaterial({vertexColors:true,fog:false,side:T.DoubleSide}));
  ridge.frustumCulled=false;ridge.layers.enable(REFLECT);scene.add(ridge);
  const cone=new T.ConeGeometry(1,1,5,1,true);cone.translate(0,.5,0);
  const M=5200,trees=new T.InstancedMesh(cone,new T.MeshBasicMaterial({fog:false}),M),o=new T.Object3D();let k=0;
  for(let tries=0;k<M&&tries<40000;tries++){
    const a=random(0,Math.PI*2),r=r0+random(25,900),x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r;
    if(fbm(x/130+9,z/130)<.41)continue;
    const y=height(x,z),h=random(9,19);
    o.position.set(x,y-1,z);o.scale.set(h*.2,h,h*.2);o.updateMatrix();trees.setMatrixAt(k,o.matrix);
    c.set('#2f3822').multiplyScalar(random(.55,1.3)).lerp(haze,hazeAt(x,z,y)*.9);trees.setColorAt(k++,c);
  }
  trees.count=k;trees.frustumCulled=false;trees.layers.enable(REFLECT);scene.add(trees);
}

export function forestPass({scene,TX,TZ,LX,LZ,DS,trackStrip,canvasTex,distToTrack,sunDir}){
  const count=TX.length,sectors=[];
  const place=(o,i,d,y)=>o.position.set(TX[i]+LX[i]*d,y,TZ[i]+LZ[i]*d);
  const angle=i=>Math.atan2(-LZ[i],LX[i]);
  const dummy=new T.Object3D();
  function batch(geo,mat,entries,shadow,reflect){
    // Local batches: sectors behind the camera or beyond the haze are skipped.
    if(entries.length>650){for(let k=0;k<entries.length;k+=280)batch(geo,mat,entries.slice(k,k+280),shadow,reflect);return;}
    const mesh=new T.InstancedMesh(geo,mat,entries.length);
    entries.forEach(([i,d,y,a,w,h,z,color],k)=>{
      place(dummy,i,d,y);dummy.rotation.y=a;dummy.scale.set(w,h,z);dummy.updateMatrix();mesh.setMatrixAt(k,dummy.matrix);
      if(color)mesh.setColorAt(k,color);
    });
    mesh.castShadow=shadow;mesh.receiveShadow=true;if(reflect)mesh.layers.enable(REFLECT);
    mesh.computeBoundingSphere();sectors.push({mesh,far:reflect?620:190});scene.add(mesh);
  }
  // Alternate open meadows with wooded stretches so the mountains stay in view.
  const wooded=(i,s)=>.5+.5*Math.sin(i*.0121*s+s*1.7+Math.sin(i*.0047)*2.2);
  const posts=[],studs=[],trees=[],hills=[],grass=[],fence=[],poles=[],bars=[],wires=[];
  for(const s of [-1,1]){
    const profile=[[10.72,.39],[10.58,.47],[10.72,.57],[10.58,.67],[10.72,.76]];
    for(let j=1;j<profile.length;j++){
      const [a,b]=profile[j-1],[c,d]=profile[j];
      const rail=new T.Mesh(trackStrip(a*s,b,c*s,d,3),steel);rail.receiveShadow=true;rail.layers.enable(REFLECT);scene.add(rail);
    }
    for(let i=0;i<count;i+=3){
      posts.push([i,s*10.82,.425,angle(i),.15,.85,.17]);
      if(i%12===0)studs.push([i,s*10.56,.67,angle(i),.05,.1,.19]);
      const d=s*17;if(i%2===0&&distToTrack(TX[i]+LX[i]*d,TZ[i]+LZ[i]*d)>16)fence.push([i,d,.6,angle(i)+random(-.2,.2),.13,1.25+random(-.1,.15),.13]);
    }
    for(let i=0;i<count;i++)for(let k=0;k<4;k++){
      const d=s*(11.3+Math.pow(random(),1.7)*22);
      if(Math.abs(d)>14&&distToTrack(TX[i]+LX[i]*d,TZ[i]+LZ[i]*d)<11.4)continue;
      const w=random(.8,1.9);grass.push([i,d,-.03,random(0,3),w,random(.35,.9),w,new T.Color(1,1,1).multiplyScalar(random(.75,1.3))]);
    }
    for(let i=0;i<count;i+=2){
      const wood=wooded(i,s);
      for(const row of [0,1,2]){
        if(random()>[.05+.3*wood,.08+.72*wood*wood,.16+.8*wood][row])continue;
        const d=s*(row===0?random(14.5,24):row===1?random(25,47):random(48,110));
        const x=TX[i]+LX[i]*d,z=TZ[i]+LZ[i]*d;
        if(distToTrack(x,z)<14)continue;
        const h=random(8,21)*(1+row*.12),w=h*random(.36,.52),a=random(0,Math.PI);
        const tint=new T.Color().setScalar(random(.7,1.45));
        trees.push([i,d,-.2,a,w,h,w,tint]);
      }
      if(random()<.035+.05*wood){
        const d=s*random(16,44),x=TX[i]+LX[i]*d,z=TZ[i]+LZ[i]*d;
        const radius=Math.min(distToTrack(x,z)-12.5,random(1.2,7));
        if(radius>.9)hills.push([i,d,-radius*.18,random(0,6),radius,radius*random(.5,.85),radius*random(.7,1),new T.Color(.95,.82,.68).multiplyScalar(random(.6,1.1))]);
      }
    }
  }
  // Timber utility poles with sagging lines along one side.
  let prev=null;const step=Math.round(44/DS);
  for(let i=0;i+step<=count;i+=step){
    const d=-14;const x=TX[i]+LX[i]*d,z=TZ[i]+LZ[i]*d;
    if(distToTrack(x,z)<12.5){prev=null;continue;}
    poles.push([i,d,5,0,1,10,1]);bars.push([i,d,9.2,angle(i),2.6,.16,.16]);
    const tips=[-1.2,0,1.2].map(o=>[x+LX[i]*o,9.35,z+LZ[i]*o]);
    if(prev)tips.forEach((t,k)=>{const p=prev[k];for(let q=0;q<8;q++)for(const e of [q/8,(q+1)/8])wires.push(p[0]+(t[0]-p[0])*e,p[1]-4*e*(1-e)*.95,p[2]+(t[2]-p[2])*e);});
    prev=tips;
  }
  const wood=new T.MeshStandardMaterial({color:0x5a4735,roughness:1});
  batch(new T.CylinderGeometry(.13,.18,1,7),wood,poles,true,true);
  batch(new T.BoxGeometry(),wood,bars,true,true);
  const wg=new T.BufferGeometry();wg.setAttribute('position',new T.Float32BufferAttribute(wires,3));
  scene.add(new T.LineSegments(wg,new T.LineBasicMaterial({color:0x1c1b1a})));
  batch(new T.BoxGeometry(),post,posts,true,false);
  batch(new T.BoxGeometry(),wood,fence,true,false);
  batch(new T.BoxGeometry(),new T.MeshBasicMaterial({color:0xffbd50}),studs,false,false);
  const stone=new T.TextureLoader().load('./assets/stone.jpg');
  stone.colorSpace=T.SRGBColorSpace;stone.wrapS=stone.wrapT=T.RepeatWrapping;stone.repeat.set(3,2);
  const boulder=new T.IcosahedronGeometry(1,3),bp=boulder.attributes.position;
  for(let k=0;k<bp.count;k++){
    const x=bp.getX(k),y=bp.getY(k),z=bp.getZ(k),f=.86+.11*Math.sin(x*4.1+y*2.3)+.09*Math.sin(z*6.3-x*3.1)+.05*Math.sin(y*11+z*9);
    bp.setXYZ(k,x*f,y*f,z*f);
  }
  boulder.computeVertexNormals();
  batch(boulder,new T.MeshStandardMaterial({map:stone,color:0xc4b7a4,roughness:1}),hills,true,true);
  batch(crossed(),evergreen(canvasTex),trees,true,true);
  batch(crossed(),dryGrass(canvasTex),grass,false,false);
  mountains(scene,TX,TZ,sunDir,scene.fog.color);

  // Yellow chevrons on the outside of tight bends.
  const chev=canvasTex(128,160,(g,w,h)=>{g.fillStyle='#f0b51c';g.fillRect(0,0,w,h);g.strokeStyle='#15130f';g.lineWidth=28;g.beginPath();g.moveTo(38,18);g.lineTo(88,80);g.lineTo(38,142);g.stroke();},false);
  const chevR=chev.clone();chevR.wrapS=T.RepeatWrapping;chevR.repeat.x=-1;chevR.needsUpdate=true;
  const mats=[chev,chevR].map(map=>new T.MeshBasicMaterial({map}));
  const plate=new T.PlaneGeometry(1.05,1.3),K=10;
  for(let i=0;i<count;i+=11){
    const a=(i-K+count)%count,b=(i+K)%count;
    const turn=LX[a]*LZ[b]-LZ[a]*LX[b]; // sine of the heading change
    if(Math.abs(turn)<.24)continue;
    const left=turn<0,d=left?-11.7:11.7;
    const m=new T.Mesh(plate,mats[left?1:0]);place(m,i,d,1.55);m.rotation.y=angle(i)+Math.PI+(left?.35:-.35);
    m.layers.enable(REFLECT);scene.add(m);sectors.push({mesh:m,far:320});
  }
  for(let k=0;k<7;k++){
    const i=Math.round((90+620*k)/DS)%count;
    const sign=new T.Group();place(sign,i,0,0);sign.rotation.y=angle(i)+Math.PI;
    const map=canvasTex(1024,256,(g,w,h)=>{
      g.fillStyle='#114d43';g.fillRect(0,0,w,h);g.strokeStyle='#eee';g.lineWidth=7;g.strokeRect(8,8,w-16,h-16);
      g.fillStyle='#f9f5eb';g.font='bold 40px sans-serif';g.fillText('NORTH  /  17     •     SECTOR 0'+(k+1),48,74);
      g.font='bold 78px sans-serif';g.fillText(PLACES[k],44,186);
      g.font='bold 112px sans-serif';g.fillText('↑',866,166);
    },false);
    const panel=new T.Mesh(new T.PlaneGeometry(10,2.5),new T.MeshBasicMaterial({map}));panel.position.set(0,7.1,.23);sign.add(panel);
    for(const x of [-11.5,11.5]){const p=new T.Mesh(new T.CylinderGeometry(.16,.24,8,8),post);p.position.set(x,4,0);sign.add(p);}
    const beam=new T.Mesh(new T.BoxGeometry(23,.34,.34),post);beam.position.y=7.1;sign.add(beam);
    sign.traverse(o=>o.layers.enable(REFLECT));scene.add(sign);
  }
  const centre=new T.Vector3();
  return (x,z)=>{for(const {mesh,far} of sectors){
    const bs=mesh.boundingSphere;if(bs)centre.copy(bs.center);else centre.copy(mesh.position);
    mesh.visible=Math.hypot(centre.x-x,centre.z-z)-(bs?bs.radius:0)<far;
  }};
}
export const PLACES=['Cedar Pass','Pine Ridge','Hawk Valley','Silver Lake','Summit Rd','Granite Falls','West Canyon'];
