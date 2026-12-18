import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** The zero in the title uses the match renderer, with its own lighting and camera. */
export class TitleLogo {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private bagel = new THREE.Group();
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  ready = false;
  failed = false;

  constructor() {
    this.camera.position.z = 3;
    const key = new THREE.DirectionalLight(0xffeed3, 2.45);
    key.position.set(-3, 5, 4);
    const rim = new THREE.DirectionalLight(0xffbe51, 3);
    rim.position.set(3, 2, -2);
    this.scene.add(this.bagel, key, rim, new THREE.HemisphereLight(0xfff9f4, 0xffc4b0, 1.45));
    // XHR works for both the desktop file URL and the hosted game.
    const request = new XMLHttpRequest();
    request.open('GET', 'models/bagel.glb');
    request.responseType = 'arraybuffer';
    request.timeout = 15000;
    const fallback = () => { this.failed = this.ready = true; };
    request.onerror = request.ontimeout = fallback;
    request.onload = () => {
      if (!request.response || request.status >= 400) return fallback();
      new GLTFLoader().parseAsync(request.response, '').then(({ scene }) => {
        scene.rotation.x = Math.PI / 2;
        this.bagel.add(scene);
        this.ready = true;
      }).catch(fallback);
    };
    request.send();
  }

  render(renderer: THREE.WebGLRenderer, slot: HTMLElement, now: number): void {
    const rect = slot.getBoundingClientRect();
    if (!rect.width) return;
    // One world unit spans the diameter of the zero, including on narrow screens.
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const size = rect.width;
    this.camera.left = -x / size;
    this.camera.right = (innerWidth - x) / size;
    this.camera.top = y / size;
    this.camera.bottom = (y - innerHeight) / size;
    this.camera.updateProjectionMatrix();
    const t = this.reduced.matches ? 0 : now / 1000;
    this.bagel.rotation.set(0.14 + 0.08 * Math.sin(t * 1.4), 0.17 * Math.sin(t), 0.09 * t);
    renderer.render(this.scene, this.camera);
  }
}
