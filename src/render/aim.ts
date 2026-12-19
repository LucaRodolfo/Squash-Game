import * as THREE from 'three';

// Both targets have a dark keyline so the same artwork works on glass, maple and neon.
export function targetMaterial(landing = false): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const g = canvas.getContext('2d')!;
  g.translate(96, 96);
  for (const outline of [true, false]) {
    g.strokeStyle = g.fillStyle = outline ? '#151b3e' : '#ffffff';
    g.lineWidth = outline ? 17 : 10;
    g.beginPath();
    g.arc(0, 0, 64, 0, 2 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, outline ? 19 : 13, 0, 2 * Math.PI);
    g.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map, color: landing ? 0xffdd44 : 0x81f6ff, transparent: true,
    depthWrite: false, depthTest: landing, toneMapped: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
}
