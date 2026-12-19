import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';

// Bake a lat-long studio environment with three prefiltered roughness bands.
// No environment capture or convolution is necessary on the player's GPU.
const browser = await chromium.launch({channel:'msedge'}).catch(()=>chromium.launch());
try {
  const page = await browser.newPage();
  await page.route('http://bake.local/**', route => {
    const name = new URL(route.request().url()).pathname;
    return name === '/' ? route.fulfill({contentType:'text/html',body:'<!doctype html>'}) :
      route.fulfill({contentType:'text/javascript',path:'node_modules/three/build/'+name.slice(1)});
  });
  page.on('console',m=>{if(m.type()==='error')console.error(m.text())});
  await page.goto('http://bake.local/');
  for (const width of [256,1024]) {
    const png = await page.evaluate(async w => {
      const h = w / 2;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = 3*h;
      const T = await import('/three.module.js');
      const src = document.createElement('canvas');
      src.width = w; src.height = h;
      const paint = src.getContext('2d');
      const sky = paint.createLinearGradient(0,0,0,h);
      sky.addColorStop(0,'#6882ae');
      sky.addColorStop(.46,'#253348');
      sky.addColorStop(.55,'#161827');
      sky.addColorStop(1,'#705641');
      paint.fillStyle = sky;
      paint.fillRect(0,0,w,h);
      for(let i=0;i<8;i++){
        paint.fillStyle = i%2 ? '#dcf7ff':'#fff9ec';
        paint.fillRect((i+.22)*w/8,h*.22,w*.07,h*.043);
        paint.fillRect((i+.18)*w/8,h*.38,w*.009,h*.135);
      }
      const renderer = new T.WebGLRenderer({canvas,preserveDrawingBuffer:true});
      const input = new T.CanvasTexture(src);
      input.colorSpace = T.SRGBColorSpace;
      input.mapping = T.EquirectangularReflectionMapping;
      const generator = new T.PMREMGenerator(renderer);
      const result = generator.fromEquirectangular(input);
      // Project selected GGX mip levels to a single strip for the toon and glass shaders.
      const shader = new T.ShaderMaterial({
        uniforms:{studio:{value:result.texture}},
        vertexShader:'varying vec2 st; void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:`
          varying vec2 st;
          uniform samplerCube studio;
          void main(){
            float y=(1.-st.y)*3.;
            float phi=(st.x-.5)*6.2831853;
            float theta=fract(y)*3.14159265;
            vec3 ray=vec3(sin(theta)*cos(phi),cos(theta),sin(theta)*sin(phi));
            gl_FragColor=vec4(textureLod(studio,ray,floor(y)*1.5).rgb,1.);
            #include <colorspace_fragment>
          }`
      });
      renderer.setRenderTarget(null);
      renderer.render(new T.Mesh(new T.PlaneGeometry(2,2),shader),new T.OrthographicCamera(-1,1,1,-1,0,1));
      return canvas.toDataURL().split(',')[1];
    },width);
    await writeFile('public/studio-'+width+'.png',Buffer.from(png,'base64'));
  }
} finally {await browser.close()}
