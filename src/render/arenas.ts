import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { type Court } from '../courts';
import { COURT } from '../sim/constants';
import { courtGradient, shadeCourt } from './cel';

export function outdoor(id: Court): boolean {
  return id === 'court_meadow' || id === 'court_rooftop';
}

// GLTFLoader splits multi-material objects into a named group and primitive meshes.
function category(mesh: THREE.Mesh): string {
  for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
    if (/^(COURT_|ARENA_)/.test(node.name)) return node.name.replace(/_\d+$/, '');
  }
  return '';
}

// Blender emits one draw per paint colour (90 for Rooftop's skyline).
// Batch only opaque siblings with identical transforms and shading policy.
function batchPaint(root: THREE.Group) {
  const groups = new Map<string, THREE.Mesh[]>();
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !mesh.parent || !mesh.visible) return;
    const mat = mesh.material;
    if (mat.transparent || mat.map || mat.vertexColors || !mesh.geometry.index) return;
    const key = [mesh.parent.id, mesh.userData.category, mat.type, mat.side,
      Object.keys(mesh.geometry.attributes).sort().join(), mesh.matrix.toArray().join()].join('/');
    const group = groups.get(key) ?? [];
    group.push(mesh);
    groups.set(key,group);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const first = group[0];
    const toon = first.material instanceof THREE.MeshToonMaterial;
    const parts = group.map(mesh => {
      const g = mesh.geometry.clone();
      const mat = mesh.material as THREE.MeshToonMaterial;
      const count = g.attributes.position.count;
      const colors = new Float32Array(count * 3);
      const light = new Float32Array(count * 3);
      const emission = toon ? mat.emissive.clone().multiplyScalar(mat.emissiveIntensity) : null;
      for (let i=0;i<count;i++) {
        mat.color.toArray(colors,i*3);
        emission?.toArray(light,i*3);
      }
      g.setAttribute('color',new THREE.BufferAttribute(colors,3));
      if (toon) g.setAttribute('paintLight',new THREE.BufferAttribute(light,3));
      return g;
    });
    const merged = mergeGeometries(parts);
    if (!merged) continue;
    first.geometry = merged;
    const mat = first.material as THREE.MeshToonMaterial;
    mat.color.setScalar(1);
    mat.vertexColors = true;
    if (toon) {
      const previous = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader,renderer) => {
        previous.call(mat,shader,renderer);
        shader.vertexShader = 'attribute vec3 paintLight; varying vec3 vPaint;\n' +
          shader.vertexShader.replace('#include <begin_vertex>', 'vPaint=paintLight;\n#include <begin_vertex>');
        shader.fragmentShader = 'varying vec3 vPaint;\n' +
          shader.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vPaint;');
      };
    }
    for (const mesh of group.slice(1)) {
      mesh.removeFromParent();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

export function prepareArena(scene: THREE.Group, id: Court, feet: THREE.Vector3[]): THREE.Group {
  const root = new THREE.Group();
  root.name = id;
  // Blender centres the floor at the origin, with the front at negative Z.
  root.position.z = COURT.L / 2;
  root.add(scene);
  // The exports use a 43 cm pro tin. Move only its painted band and
  // panel to the game's singles height, leaving the other lines in place.
  const tin = scene.getObjectByName('COURT_Tin');
  if (tin) {
    const height = new THREE.Box3().setFromObject(tin).max.y;
    tin.scale.y *= COURT.TIN / height;
    scene.getObjectByName('COURT_Lines')?.traverse(line => {
      if (!(line instanceof THREE.Mesh)) return;
      const pos = line.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (Math.abs(pos.getZ(i) + COURT.L / 2) < 0.01 && y > height - COURT.LINE && y <= height) {
          pos.setY(i, y > height - COURT.LINE / 2 ? COURT.TIN : COURT.TIN - COURT.LINE);
        }
      }
      pos.needsUpdate = true;
    });
  }
  // Club's spectator gallery ends between the rally camera and the back glass.
  const galleryBack = scene.getObjectByName('ARENA_GalleryBack');
  if (galleryBack) galleryBack.visible = false;
  scene.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const name = category(mesh);
    const source: THREE.MeshStandardMaterial = mesh.material;
    const sky = /^ARENA_(SkyDome|Backdrop)/.test(name);
    mesh.userData.category = name;
    mesh.userData.distant = sky || /Hill|Horizon|Mountain|Distant|Skyline/.test(name);
    const back = name.startsWith('COURT_GlassBack');
    const wall = /^COURT_(FrontWall|SideWalls)/.test(name);
    const glass = back || (wall && (outdoor(id) || source.opacity < 1));
    const base = { color: source.color, map: source.map, vertexColors: source.vertexColors, side: source.side };
    mesh.userData.glass = glass;
    if (sky || glass) {
      mesh.material = new THREE.MeshBasicMaterial({
        ...base, side: THREE.DoubleSide, transparent: glass, depthWrite: !glass,
        opacity: glass ? Math.min(source.opacity, back ? 0.09 : 0.42) : 1,
      });
      mesh.material.forceSinglePass = true;
      mesh.renderOrder = back ? 2 : glass ? 1 : 0;
      mesh.castShadow = mesh.receiveShadow = false;
    } else {
      const mat = new THREE.MeshToonMaterial({ ...base, gradientMap: courtGradient, emissive: source.emissive,
        emissiveIntensity: source.emissiveIntensity });
      if (name.startsWith('COURT_Floor')) shadeCourt(mat, COURT.HW, id, feet);
      mesh.material = mat;
      mesh.receiveShadow = !mesh.userData.distant;
      mesh.castShadow = name.startsWith('ARENA_') && outdoor(id);
    }
    source.dispose();
  });
  root.updateMatrixWorld(true);
  batchPaint(root);
  root.traverse(node => { node.matrixAutoUpdate = false; });
  return root;
}

// Share in-flight requests. Keep decoded assets, release GPU allocations on detach.
export class ArenaCache {
  private requests = new Map<Court, Promise<THREE.Group>>();
  constructor(private feet: THREE.Vector3[]) {}

  get(id: Court) {
    let request = this.requests.get(id);
    if (!request) {
      const draco = new DRACOLoader();
      request = new GLTFLoader().setDRACOLoader(draco).loadAsync('models/courts/' + id + '.glb')
        .then(({ scene }) => prepareArena(scene, id, this.feet))
        .catch(error => { this.requests.delete(id); throw error; })
        .finally(() => draco.dispose());
      this.requests.set(id, request);
    }
    return request;
  }
}

export function releaseArena(root: THREE.Object3D) {
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    mesh.geometry.dispose();
    mesh.material.map?.dispose();
    mesh.material.dispose();
  });
}
