import * as T from 'three';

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
    g.fillStyle='#382e24';g.beginPath();g.moveTo(246,1024);g.lineTo(256,4);g.lineTo(265,1024);g.fill();
    // Layered boughs with sunlit tips. Crossed cards give depth from either side.
    for(let i=0;i<360;i++){
      const height=random(.01,.95),y=height*920;
      const reach=(14+215*Math.pow(height,.72))*random(.33,1)*(i%2?1:-1);
      const bend=reach*random(-.12,.43)*Math.sign(reach);
      const light=random(.55,1.45)*(1.15-height*.34);
      g.strokeStyle='#2a3121';g.lineWidth=3;g.beginPath();g.moveTo(256,y);g.lineTo(256+reach,y+bend);g.stroke();
      for(let j=0;j<52;j++){
        const u=random(),x=256+reach*u,yy=y+bend*u+Math.sin(u*3)*12;
        const len=(9+28*height)*(1-u*.55)*random(.4,1.5);
        const scale=light*random(.6,1.4);
        g.strokeStyle=`rgb(${Math.floor(48*scale)},${Math.floor(74*scale)},${Math.floor(51*scale)})`;
        g.lineWidth=random(1,4);g.beginPath();
        for(let k=0;k<6;k++){g.moveTo(x,yy);g.lineTo(x+Math.sign(reach)*random(-6,len),yy+random(-len*.83,len));}g.stroke();
      }
    }
  },false);
  tex.anisotropy=1;
  return new T.MeshBasicMaterial({map:tex,alphaTest:.32,side:T.DoubleSide});
}

export function forestPass({scene,TX,TZ,LX,LZ,DS,trackStrip,canvasTex,distToTrack}){
  const count=TX.length;
  const place=(o,i,d,y)=>o.position.set(TX[i]+LX[i]*d,y,TZ[i]+LZ[i]*d);
  const angle=i=>Math.atan2(-LZ[i],LX[i]);
  const dummy=new T.Object3D();
  function batch(geo,mat,entries,shadow){
    // Local batches let the renderer cull forest sectors behind the camera.
    if(entries.length>650){for(let k=0;k<entries.length;k+=280)batch(geo,mat,entries.slice(k,k+280),shadow);return;}
    const mesh=new T.InstancedMesh(geo,mat,entries.length);
    entries.forEach(([i,d,y,a,w,h,z,color],k)=>{
      place(dummy,i,d,y);dummy.rotation.y=a;dummy.scale.set(w,h,z);dummy.updateMatrix();mesh.setMatrixAt(k,dummy.matrix);
      if(color)mesh.setColorAt(k,color);
    });
    mesh.castShadow=shadow;mesh.receiveShadow=true;scene.add(mesh);
  }
  const posts=[],studs=[],trees=[],hills=[];
  for(const s of [-1,1]){
    // Corrugated galvanized crash rails, at the collision boundary.
    const profile=[[10.72,.39],[10.58,.47],[10.72,.57],[10.58,.67],[10.72,.76]];
    for(let j=1;j<profile.length;j++){
      const [a,b]=profile[j-1],[c,d]=profile[j];
      const rail=new T.Mesh(trackStrip(a*s,b,c*s,d,3),steel);rail.receiveShadow=true;scene.add(rail);
    }
    for(let i=0;i<count;i+=3){
      posts.push([i,s*10.82,.425,angle(i),.15,.85,.17]);
      if(i%12===0)studs.push([i,s*10.56,.67,angle(i),.05,.1,.19]);
    }
    for(let i=0;i<count;i+=3){
      for(const row of [0,1,2]){
        const d=s*(row===0?random(13,24):row===1?random(25,47):random(48,98));
        const x=TX[i]+LX[i]*d,z=TZ[i]+LZ[i]*d;
        if(row && distToTrack(x,z)<17)continue;
        const h=random(9,26)*(1+row*.49)*(.92+.24*Math.cos(i*.035));
        const w=h*random(.27,.55),a=random(0,Math.PI);
        const tint=new T.Color(.88,.77,.66).multiplyScalar(random(.39,1.2));
        if(i%4===0){
          // Keep the entire ellipsoid outside the shoulder, including on switchbacks.
          const clear=Math.min(Math.abs(d),distToTrack(x,z))-12.5;
          const radius=Math.min(clear,w*1.55);
          if(radius>1)hills.push([i,d,-.8,a,radius,Math.min(radius*1.4,h*.44),radius*.93,tint]);
        }
        for(const r of (row===0 ? [a,a+Math.PI/2] : [angle(i)+random(-.9,.9)])) trees.push([i,d,h/2-.2,r,w,h,1,tint]);
      }
    }
  }
  batch(new T.BoxGeometry(),post,posts,true);
  batch(new T.BoxGeometry(),new T.MeshBasicMaterial({color:0xffbd50}),studs,false);
  const stone=new T.TextureLoader().load('./assets/stone.jpg');
  stone.colorSpace=T.SRGBColorSpace;stone.wrapS=stone.wrapT=T.RepeatWrapping;stone.repeat.set(4,2);
  batch(new T.IcosahedronGeometry(1,2),new T.MeshStandardMaterial({map:stone,color:0xb4afa5,roughness:1}),hills,false);
  batch(new T.PlaneGeometry(),evergreen(canvasTex),trees,true);
  // Highway markers face approaching traffic (local +Z points back along the track).
  for(let k=0;k<7;k++){
    const i=Math.round((90+620*k)/DS)%count;
    const sign=new T.Group();place(sign,i,0,0);sign.rotation.y=angle(i)+Math.PI;
    const map=canvasTex(1024,256,(g,w,h)=>{
      g.fillStyle='#114d43';g.fillRect(0,0,w,h);g.strokeStyle='#eee';g.lineWidth=7;g.strokeRect(8,8,w-16,h-16);
      g.fillStyle='#f9f5eb';g.font='bold 40px sans-serif';g.fillText('NORTH  /  17     •     SECTOR 0'+(k+1),48,74);
      g.font='bold 78px sans-serif';g.fillText(['Cedar Pass','Pine Ridge','Hawk Valley','Silver Lake','Summit Rd','Granite Falls','West Canyon'][k],44,186);
      g.font='bold 112px sans-serif';g.fillText('↑',866,166);
    },false);
    const panel=new T.Mesh(new T.PlaneGeometry(10,2.5),new T.MeshBasicMaterial({map}));panel.position.set(0,7.1,.23);sign.add(panel);
    for(const x of [-11.5,11.5]){const p=new T.Mesh(new T.CylinderGeometry(.16,.24,8,8),post);p.position.set(x,4,0);sign.add(p);}
    const beam=new T.Mesh(new T.BoxGeometry(23,.34,.34),post);beam.position.y=7.1;sign.add(beam);scene.add(sign);
  }
}
