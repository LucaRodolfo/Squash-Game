import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { Settings } from '../ui';
import { COURT } from '../sim/constants';
import { CEL } from './cel';

export const profiles = {
  performance: { rank: 0, map: 512, radius: 0, min: .65, max: 1, particles: 0 },
  balanced: { rank: 1, map: 1024, radius: 1.6, min: .75, max: 1.5, particles: 64 },
  cinematic: { rank: 2, map: 2048, radius: 1.25, min: .85, max: 2, particles: 240 },
  ultra: { rank: 3, map: 4096, radius: .85, min: 1, max: Infinity, particles: 560 },
};
export type Preset = Settings['graphics'];

// Preserve GLTF glass opacity, depth policy and render order. Extend the original
// toon/basic shaders so the environment costs one lookup and no extra draw.
function surface(mesh: T.Mesh, rank: number, env: T.Texture | null) {
  const { category: name, glass, distant } = mesh.userData;
  const floor = /^COURT_Floor/.test(name), tin = /^COURT_Tin/.test(name);
  const lines = /^COURT_Lines/.test(name);
  mesh.castShadow = !glass && !distant && !floor && !lines &&
    (rank >= 2 || (rank === 1 && /^COURT_/.test(name)));
  const mat = mesh.material as T.Material;
  // Drop uniforms that reference the previous atlas, including on a return to a cached tier.
  if (mesh.userData.original) mat.dispose();
  const reflect = env && (glass || tin || (floor && rank >= 2));
  const polish = rank === 3 && (mat instanceof T.MeshToonMaterial);
  if (!mesh.userData.original) mesh.userData.original = mat.onBeforeCompile;
  const original = mesh.userData.original;
  const key = [floor, tin, lines, rank, !!reflect, !!glass, !!mesh.geometry.attributes.paintLight].join('/');
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader, renderer) => {
    original.call(mat, shader, renderer);
    if (polish) {
      const gradient = T.ShaderChunk.gradientmap_pars_fragment.replace(
        'return vec3( texture2D( gradientMap, coord ).r );',
        `float w = clamp(fwidth(dotNL)*.55,.001,.06);
         return vec3(${CEL.midLevel} * smoothstep(${CEL.bandLow}-w,${CEL.bandLow}+w,dotNL)
          + (1.-${CEL.midLevel}) * smoothstep(${CEL.bandHigh}-w,${CEL.bandHigh}+w,dotNL));`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <gradientmap_pars_fragment>', gradient);
    }
    if (floor) shader.defines = { ...shader.defines, COURT_TIER: rank };
    if (lines && rank === 3) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
      'outgoingLight += diffuseColor.rgb * 0.65;\n#include <opaque_fragment>');
    if (!reflect) return;
    shader.uniforms.studioMap = { value: env };
    const varying = 'varying highp vec3 studioN, studioV;\n';
    shader.vertexShader = varying + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      studioN = normalMatrix * normal;
      studioV = -mvPosition.xyz;`);
    shader.fragmentShader = varying + 'uniform sampler2D studioMap;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', `
        vec3 n = normalize(studioN), v = normalize(studioV);
        vec3 ray = transformDirectionByInverseViewMatrix(reflect(-v,n),viewMatrix);
        vec2 st = vec2(atan(ray.z,ray.x)*0.159155+.5,acos(clamp(ray.y,-1.,1.))*.31831);
        st.y = (st.y + ${floor ? '2.' : rank === 1 || tin ? '1.' : '0.'})/3.;
        float fresnel = pow(1.-clamp(abs(dot(n,v)),0.,1.),${rank > 1 ? '4.' : '2.'});
        outgoingLight += texture2D(studioMap,st).rgb * (.035 + fresnel * ${floor ? '.21' : glass ? '1.2' : '.65'});
        #include <opaque_fragment>`);
  };
  mat.needsUpdate = true;
}

function atmosphere(count: number, meadow: boolean) {
  const group = new T.Group();
  const geometry = new T.BufferGeometry();
  const positions = new Float32Array(count * 3);
  for (let i=0;i<count;i++) {
    positions[3*i] = 11 * ((i*.618034)%1 - .5);
    positions[3*i+1] = 7 * ((i*.414214)%1);
    positions[3*i+2] = 12 * ((i*.73205)%1);
  }
  geometry.setAttribute('position', new T.BufferAttribute(positions,3));
  const material = new T.PointsMaterial({color: meadow ? 0xffeb93 : 0xb8deff,
    size: meadow ? .032 : .019, transparent:true, opacity:.29, depthWrite:false});
  const dust = new T.Points(geometry,material);
  group.add(dust);
  if (count > 400) {
    const beam = new T.CylinderGeometry(.22,1.6,8,24,1,true);
    const shafts = new T.ShaderMaterial({
      transparent:true, depthWrite:false, blending:T.AdditiveBlending,
      vertexShader:`varying float fade;
        void main(){
          vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);
          fade=uv.y*abs(dot(normalize(normalMatrix*mat3(instanceMatrix)*normal),normalize(p.xyz)));
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader:`varying float fade;
        void main(){gl_FragColor=vec4(${meadow ? '1.,.88,.56' : '.68,.84,1.'},.065*fade);}`
    });
    const lights = new T.InstancedMesh(beam,shafts,4);
    for(let i=0;i<4;i++) lights.setMatrixAt(i,new T.Matrix4().makeRotationZ(meadow ? -.45 : 0)
      .setPosition(i%2 ? 2.3 : -2.3,4.2,i<2 ? 2 : 7));
    group.add(lights);
  }
  return group;
}

// HDR intermediate preserves bright ribbon cores. Only the glow is downsampled.
class Finish {
  private color: T.WebGLRenderTarget;
  private glow: T.WebGLRenderTarget | null;
  private camera = new T.OrthographicCamera(-1,1,1,-1,0,1);
  private uniforms = {
    frame: {value: null as T.Texture|null}, halo: {value:null as T.Texture|null},
    punch: {value:0}, pixel:{value:new T.Vector2()}
  };
  private pass(fragmentShader:string) {
    return new T.ShaderMaterial({uniforms:this.uniforms,depthTest:false,depthWrite:false,
      vertexShader:'varying vec2 st; void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:'varying vec2 st; uniform sampler2D frame,halo; uniform float punch; uniform vec2 pixel;\n'+fragmentShader});
  }
  private extract = this.pass(`
    void main(){
      vec3 sum=vec3(0.);
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        vec3 c=texture2D(frame,st+vec2(i,j)*pixel*1.4).rgb;
        sum+=min(c,vec3(3.))*smoothstep(1.05,1.85,max(c.r,max(c.g,c.b)));
      }
      gl_FragColor=vec4(sum/9.,1.);
    }`);
  private composite: T.ShaderMaterial;
  private quad = new T.Mesh(new T.PlaneGeometry(2,2),this.extract);
  constructor(ultra:boolean, hdr:boolean) {
    this.color=new T.WebGLRenderTarget(1,1,{samples:ultra?4:2,type:hdr?T.HalfFloatType:T.UnsignedByteType});
    this.glow=ultra?new T.WebGLRenderTarget(1,1,{depthBuffer:false}):null;
    this.uniforms.frame.value=this.color.texture;
    this.uniforms.halo.value=this.glow?.texture ?? null;
    this.composite=this.pass(`
      void main(){
        vec2 d=st-.5;
        vec3 c=texture2D(frame,st).rgb;
        ${ultra ? `
        if(punch>0.){
          c.r=texture2D(frame,st+d*pixel*3.*punch).r;
          c.b=texture2D(frame,st-d*pixel*3.*punch).b;
        }
        // Four bilinear samples cover a 3x3 tent at quarter resolution.
        vec2 offset = pixel*2.5;
        vec3 bloom=texture2D(halo,st+offset).rgb+texture2D(halo,st-offset).rgb;
        offset.x=-offset.x;
        bloom+=texture2D(halo,st+offset).rgb+texture2D(halo,st-offset).rgb;
        c+=bloom*.043;` : ''}
        gl_FragColor=vec4(c*(1.-.105*smoothstep(.09,.54,dot(d,d))),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`);
  }
  render(r:T.WebGLRenderer, scene:T.Scene, camera:T.Camera, punch:number) {
    const {width:w,height:h}=r.domElement;
    this.color.setSize(w,h);
    this.uniforms.pixel.value.set(1/w,1/h);
    this.uniforms.punch.value=punch;
    r.setRenderTarget(this.color);
    r.render(scene,camera);
    if(this.glow){
      this.glow.setSize(Math.max(1,w>>2),Math.max(1,h>>2));
      r.setRenderTarget(this.glow);
      this.quad.material=this.extract;
      r.render(this.quad,this.camera);
    }
    r.setRenderTarget(null);
    this.quad.material=this.composite;
    r.render(this.quad,this.camera);
  }
  dispose(){
    this.color.dispose(); this.glow?.dispose(); this.quad.geometry.dispose();
    this.extract.dispose(); this.composite.dispose();
  }
}

export class Graphics {
  private finish?: Finish;
  private mirror?: Reflector;
  private air?: T.Group;
  private env?: T.Texture;
  private hud = document.createElement('div');
  private frames = 0;
  private since = 0;
  private punch = 0;
  preset: Preset = 'balanced';
  constructor(private renderer:T.WebGLRenderer,private scene:T.Scene){
    this.hud.id='perf-hud';
    this.hud.hidden=true;
    document.body.append(this.hud);
  }
  stats(show:boolean) {
    if (this.hud.hidden === show) {
      this.hud.hidden=!show;
      this.hud.textContent='';
      this.frames=this.since=0;
    }
  }
  configure(preset:Preset, arena?:T.Object3D) {
    this.preset=preset;
    this.punch=0;
    const {rank,particles}=profiles[preset];
    this.finish?.dispose();
    this.env?.dispose();
    this.env=undefined;
    if (this.air) {
      this.scene.remove(this.air);
      this.air.traverse(o=>{
        if(o instanceof T.Points || o instanceof T.Mesh){o.geometry.dispose();o.material.dispose();}
        if(o instanceof T.InstancedMesh)o.dispose();
      });
      this.air=undefined;
    }
    if(this.mirror){
      this.scene.remove(this.mirror);
      this.mirror.geometry.dispose();
      this.mirror.dispose();
      this.mirror=undefined;
    }
    this.finish=undefined;
    if(!arena)return;
    const hdr=this.renderer.extensions.has('EXT_color_buffer_float');
    if(rank>=2)this.finish=new Finish(rank===3,hdr);
    if(rank){
      this.env=new T.TextureLoader().load('studio-'+(rank===1?256:1024)+'.png');
      this.env.flipY=false;
      this.env.colorSpace=T.SRGBColorSpace;
      this.env.wrapS=T.RepeatWrapping;
      this.air=atmosphere(particles,arena.name==='court_meadow');
      this.scene.add(this.air);
    }
    arena.traverse(o=>{if(o instanceof T.Mesh)surface(o,rank,this.env??null);});
    if(rank===3 && hdr){
      const mirror=this.mirror=new Reflector(new T.PlaneGeometry(2*COURT.HW,COURT.L),
        {textureWidth:768,textureHeight:768,multisample:0,clipBias:.001});
      mirror.rotation.x=-Math.PI/2;
      mirror.position.set(0,.001,COURT.L/2);
      const material = mirror.material as T.ShaderMaterial;
      material.transparent=true;
      material.depthWrite=false;
      material.fragmentShader=material.fragmentShader.replace('#include <tonemapping_fragment>',
        'gl_FragColor.a = .075;\n#include <tonemapping_fragment>');
      mirror.renderOrder=-1;
      this.scene.add(mirror);
    }
  }
  hideStats(){this.hud.textContent = ''; this.since=0;}
  impact(){this.punch=1;}
  update(dt:number,time:number){
    this.punch=Math.max(0,this.punch-dt*7);
    if(this.air)this.air.children[0].position.set(.32*Math.sin(time*.32),.45*Math.sin(time*.23),.23*Math.cos(time*.5));
  }
  render(camera:T.Camera){
    const r=this.renderer;
    const autoReset = r.info.autoReset;
    r.info.autoReset=false;
    r.info.reset();
    try {
      if(this.finish)this.finish.render(r,this.scene,camera,this.punch);
      else r.render(this.scene,camera);
    } finally {
      r.info.autoReset=autoReset;
    }
    if(this.hud.hidden)return;
    const now=performance.now();
    if(!this.since || now-this.since>1000){this.since=now;this.frames=0;return;}
    this.frames++;
    if(now-this.since<400)return;
    const ms=(now-this.since)/this.frames;
    const {calls,triangles}=r.info.render;
    this.hud.textContent=Math.round(1000/ms)+' FPS · '+ms.toFixed(2)+' ms · '+calls+' calls · '+triangles+' tris · '+r.getPixelRatio().toFixed(2)+'×';
    this.since=now;this.frames=0;
  }
}
