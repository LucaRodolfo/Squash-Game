import { MotionPreview, demos } from './motionPreview';
import { Mesh, MeshBasicMaterial, SphereGeometry, PerspectiveCamera, Scene, Vector3, Quaternion, type WebGLRenderer } from 'three';
import { probes } from './characterRig';
import type { Side } from './rigMap';
import type { ModelAvatar } from './modelAvatar';

const poses = ['neutral', 'grip', ...probes] as const;
const labels: Record<typeof poses[number], string> = {
  neutral: 'Neutral A-pose', grip: 'Racket grip', knee: 'Knee flexion', elbow: 'Elbow flexion',
  forward: 'Forward raise', side: 'Lateral raise', twist: 'Torso twist', curl: 'Index curl', thumb: 'Thumb opposition',
};

/** Reuse the two menu skins. No match actor, live bone, or camera is touched. */
export class RigPreview {
  private readonly panel = document.createElement('section');
  private readonly camera = new PerspectiveCamera(34, 1, 0.005, 12);
  private readonly scenes = [new Scene(), new Scene()];
  private readonly restore: (() => void)[] = [];
  private index = 0;
  private movie?: MotionPreview;
  private readonly markers = [0, 1].map(() =>
    new Mesh(new SphereGeometry(0.038, 14, 10), new MeshBasicMaterial({ color: 0xffdc39 })));
  private side: Side = 'Right';
  private angle = 0;
  private compare = false;
  private dirty = true;
  private width = 0;
  private height = 0;

  constructor(private readonly actors: [ModelAvatar, ModelAvatar]) {
    this.panel.id = 'rig-preview';
    this.panel.innerHTML = `<header><small></small><strong></strong></header>
      <div><b>Boy</b><code></code></div><div><b>Girl</b><code></code></div>
      <footer></footer>`;
    this.legend();
    document.body.append(this.panel);
    this.camera.userData.studio = true;
    actors.forEach((actor, i) => {
      const parent = actor.root.parent;
      this.markers[i].visible = false;
      this.scenes[i].add(actor.root, this.markers[i]);
      this.restore.push(() => {
        actor.rig.socket.visible = true;
        actor.resetMotion();
        this.markers[i].geometry.dispose();
        this.markers[i].material.dispose();
        actor.root.removeFromParent();
        parent?.add(actor.root);
      });
    });
  }

  private legend(): void {
    this.panel.querySelector('footer')!.innerHTML = `<kbd>Tab</kbd> ${this.movie ? 'Joint tests' : 'Animations'}
      &nbsp; <kbd>F9</kbd> Next &nbsp; <kbd>Shift F9</kbd> Back &nbsp; <kbd>← →</kbd> Orbit &nbsp; <kbd>M</kbd> Side
      ${this.movie ? '&nbsp; <kbd>S</kbd> Speed &nbsp; <kbd>Space</kbd> Pause &nbsp; <kbd>.</kbd> Step &nbsp; <kbd>C</kbd> Contact &nbsp; <kbd>G</kbd> Grip &nbsp; <kbd>R</kbd> Restart'
      : '&nbsp; <kbd>B</kbd> Compare bind'} &nbsp; <kbd>Esc</kbd> Exit`;
  }

  close(): void {
    for (const restore of this.restore) restore();
    this.panel.remove();
  }

  key(code: string, backwards: boolean): void {
    if (code === 'Tab') {
      this.movie = this.movie ? undefined : new MotionPreview(this.actors);
      if (!this.movie) for (const a of this.actors) a.resetMotion();
      this.legend();
      this.angle = 0;
    } else if (this.movie) this.movie.key(code, backwards);
    else if (code === 'F9') {
      this.index = (this.index + (backwards ? -1 : 1) + poses.length) % poses.length;
      this.compare = false;
      this.angle = 0;
    }
    if (code === 'ArrowLeft' || code === 'ArrowRight') this.angle += (code === 'ArrowLeft' ? -1 : 1) * Math.PI / 8;
    if (!this.movie && code === 'KeyM') this.side = this.side === 'Right' ? 'Left' : 'Right';
    if (!this.movie && code === 'KeyB') this.compare = !this.compare;
    this.dirty = true;
  }

  render(renderer: WebGLRenderer, dt: number): void {
    const movie = this.movie;
    if ((!movie || movie.paused) && !this.dirty && innerWidth === this.width && innerHeight === this.height) return;
    movie?.tick(dt);
    this.dirty = false;
    this.width = innerWidth;
    this.height = innerHeight;
    const w = this.width / 2, h = this.height;
    const pose = poses[this.index];
    const side = pose === 'grip' ? 'Right' : this.side;
    const sign = side === 'Right' ? 1 : -1;
    const close = pose === 'grip' || pose === 'curl' || pose === 'thumb';
    const single = pose !== 'neutral' && pose !== 'grip';
    const caption = single && pose !== 'twist' ? side + ' · ' : '';
    const status = this.panel.querySelector('small')!, name = this.panel.querySelector('strong')!;
    if (movie) {
      status.textContent = `Motion ${movie.index + 1} of ${demos.length}   /   ${movie.slow ? '0.25×' : '1×'}   /   ${movie.paused ? 'Paused' : 'Playing'}   /   ${movie.frame} of ${movie.length}`;
      if (name.textContent !== movie.demo.name) name.textContent = movie.demo.name;
    } else {
      status.textContent = `Rig check   /   0${this.index + 1} of 0${poses.length}`;
      name.textContent = this.compare ? 'Bind pose' : caption + labels[pose];
    }
    const cam = this.camera;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const outputs = this.panel.querySelectorAll('code');
    renderer.setScissorTest(true);
    this.actors.forEach((actor, i) => {
      const { root, rig } = actor;
      const marker = this.markers[i];
      marker.visible = !!movie?.visible;
      if (movie) {
        const { p } = movie;
        marker.position.copy(movie.serving ? actor.serviceBall : movie.ball);
        const high = movie.demo.delivery && movie.demo.delivery !== 'lob' || movie.demo.trick === 'flip' || movie.demo.stroke === 'smash';
        const target = new Vector3(p.x, high ? 1.33 : 1.02, p.z);
        const ray = new Vector3(0.37, 0.04, -1);
        let distance = Math.max(high ? 6.65 : 5.09, 4.34 / cam.aspect);
        if (movie.close) {
          target.copy(rig.grip);
          rig.socket.localToWorld(target);
          ray.set(-1, 0.32, -0.4).applyQuaternion(rig.socket.getWorldQuaternion(new Quaternion()));
          distance = Math.max(0.49, 0.42 / cam.aspect);
        }
        const gap = actor.racketHead!.getWorldPosition(new Vector3()).distanceTo(marker.position);
        outputs[i].textContent = movie.atImpact ? `Contact  /  ${(gap * 100).toFixed(1)} cm from center`
          : movie.demo.trick ? 'Celebration' : p.toss >= 0 ? 'Toss' : p.lunge ? 'Lunge'
          : p.swingT >= 0 ? 'Swing' : p.ready ? 'Preparation' : 'Full body';
        this.draw(renderer, i, ray, distance, target, w, h, movie.paused ? 0 : dt * (movie.slow ? 0.25 : 1));
        return;
      }
      root.position.set(0, 0, 0);
      root.rotation.set(0, 0, 0);
      rig.reset();
      rig.socket.visible = pose === 'grip' && !this.compare;
      let info = '52 joints  /  1.80 m';
      if (close) {
        // Isolate the hand from the shorts, equally in the comparison pose.
        const raise = rig.probe('side', side);
        rig.rotate(raise.key, raise.axis, 62);
        if (pose === 'grip' && !this.compare) rig.hands();
        info = 'Right hand  /  ' + rig.map.RightHand;
      }
      if (single) {
        const { key, axis, degrees } = rig.probe(pose, side);
        if (!this.compare) rig.rotate(key, axis, degrees);
        info = rig.map[key] + '  /  ' + (this.compare ? 0 : degrees) + '°  /  ' +
          axis.toArray().map(n => n.toFixed(2)).join('  ');
      }
      outputs[i].textContent = info;
      root.updateMatrixWorld(true);
      const target = new Vector3(0, 0.9, 0);
      const ray = new Vector3(0, 0, -1);
      if (close) {
        const hand = rig.get(`${side}Hand`);
        if (pose === 'grip') {
          target.copy(rig.grip);
          rig.socket.localToWorld(target);
          ray.set(-1, 0.32, -0.4).applyQuaternion(rig.socket.getWorldQuaternion(new Quaternion()));
        } else {
          target.set(0, 0.13, 0);
          hand.localToWorld(target);
          ray.set(0.32 * sign, 0.5, -1);
        }
      } else if (pose === 'knee' || pose === 'forward') ray.set(sign, 0, -0.23);
      else if (pose === 'elbow') ray.set(sign * 0.85, 0.16, -1);
      else if (pose === 'twist') ray.set(0, 0.32, -1);
      const distance = close ? Math.max(0.45, 0.34 / cam.aspect) : Math.max(4.62, 2.94 / cam.aspect);
      this.draw(renderer, i, ray, distance, target, w, h, 0);
    });
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.width, this.height);
  }
  private draw(renderer: WebGLRenderer, i: number, ray: Vector3, distance: number, target: Vector3, w: number, h: number, dt: number): void {
    const cam = this.camera;
    ray.normalize().applyAxisAngle(new Vector3(0, 1, 0), this.angle);
    cam.position.copy(target).addScaledVector(ray, distance);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    this.actors[i].frame(cam, dt);
    renderer.setViewport(i * w, 0, w, h);
    renderer.setScissor(i * w, 0, w, h);
    renderer.render(this.scenes[i], cam);
  }
}
