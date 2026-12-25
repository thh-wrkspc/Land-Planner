// Instanced batcher: collects (geometry, material) -> many instances with optional colour + pick owner.
import * as THREE from 'three';

export function makeShared() {
  const prism = new THREE.BufferGeometry();
  // triangular prism, ridge along local x, cross-section in (z,y): base z=+-0.5 at y=-0.5, apex (0, 0.5)
  const P = [
    [-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, 0], [.5, -.5, .5], [.5, -.5, -.5], [.5, .5, 0], // gable ends
    [-.5, -.5, .5], [.5, -.5, .5], [.5, .5, 0], [-.5, -.5, .5], [.5, .5, 0], [-.5, .5, 0], // +z slope
    [.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, 0], [.5, -.5, -.5], [-.5, .5, 0], [.5, .5, 0], // -z slope
  ];
  prism.setAttribute('position', new THREE.Float32BufferAttribute(P.flat(), 3));
  prism.computeVertexNormals();
  const g = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
    cyl12: new THREE.CylinderGeometry(1, 1, 1, 12),
    cyl20: new THREE.CylinderGeometry(1, 1, 1, 20),
    trunk: new THREE.CylinderGeometry(.16, .24, 1, 5),
    crown: new THREE.IcosahedronGeometry(1, 0),
    crown1: new THREE.IcosahedronGeometry(1, 1),
    cone4: new THREE.ConeGeometry(1, 1, 4),
    cone8: new THREE.ConeGeometry(1, 1, 8),
    cone: new THREE.ConeGeometry(1, 1, 12),
    sphere: new THREE.SphereGeometry(1, 10, 8),
    prism,
  };
  g.cyl12.userData.shared = true;
  return g;
}

export function makeBatcher() {
  const map = new Map(), o = new THREE.Object3D();
  return {
    // generic: geometry centred at origin, scaled (sx,sy,sz), centred at layout (x,y) at height yc, rotated by layout angle rot
    put(geo, mat, x, y, yc, sx, sy, sz, rot = 0, color = null, owner = null) {
      const k = geo.uuid + '|' + mat.uuid;
      let e = map.get(k); if (!e) { e = { geo, mat, m: [], c: [], owners: [], anyColor: false, noPick: false }; map.set(k, e); }
      o.position.set(x, yc, -y); o.scale.set(sx, sy, sz); o.rotation.set(0, rot, 0); o.updateMatrix();
      e.m.push(o.matrix.clone()); e.c.push(color); e.owners.push(owner); if (color) e.anyColor = true;
    },
    // box with base at y0, size (sx along local x, sh up, sz along local z)
    box(geo, mat, x, y, y0, sx, sh, sz, rot = 0, color = null, owner = null) {
      this.put(geo, mat, x, y, y0 + sh / 2, sx, sh, sz, rot, color, owner);
    },
    build(group, { shadows = true, pickable = true, pickList = null } = {}) {
      const out = [];
      const white = new THREE.Color(1, 1, 1);
      for (const e of map.values()) {
        const im = new THREE.InstancedMesh(e.geo, e.mat, e.m.length);
        for (let i = 0; i < e.m.length; i++) { im.setMatrixAt(i, e.m[i]); if (e.anyColor) im.setColorAt(i, e.c[i] || white); }
        im.castShadow = shadows; im.receiveShadow = true;
        im.userData.owners = e.owners;
        im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
        if (!pickable) im.raycast = () => {}; else if (pickList) pickList.push(im);
        group.add(im); out.push(im);
      }
      return out;
    },
    get size() { let n = 0; for (const e of map.values()) n += e.m.length; return n; },
  };
}
