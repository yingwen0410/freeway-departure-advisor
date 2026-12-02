// Navigation-map freeways: every freeway as a thick road with a dark casing, coloured by traffic state.
// Widths are in screen pixels (kept constant while the camera flies), so roads stay legible at any zoom.
import * as THREE from "three";
import { project } from "./geo.js";
import { roadState } from "./road-math.js";

const FILL_PX = 7, CASE_PX = 11, JAM_WIDEN = 1.35, LIFT = 0.6;

const VERT = `
  attribute vec2 aNormal; attribute float aSide; attribute float aWiden; attribute vec3 aColor;
  uniform float uHalf; uniform float uJam;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    float w = aWiden > 1.0 ? aWiden * uJam : aWiden;   // uJam > 1 swells only the congested stretches
    vec3 p = position + vec3(aNormal.x, 0.0, aNormal.y) * aSide * uHalf * w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const FRAG = `varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); }`;

function miterNormals(pts) {
  const n = pts.length;
  return pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
    return { x: -dz / len, z: dx / len };
  });
}

export class Roads {
  constructor(stage, network) {
    this.stage = stage;
    this.roads = network.roads.map((r) => ({ ...r, xz: r.pts.map(([lon, lat]) => project(lon, lat)) }));
    this.state = this.roads.map((r) => new Array(r.pts.length - 1).fill("nodata"));
    this.casing = this._mesh(10, "casing");
    this.fill = this._mesh(11, "fill");
    stage.onTheme((t) => { this.tokens = t; this._paint(); });
    stage.onFrame(() => this._fitWidth());
  }

  _mesh(order, kind) {
    const pos = [], nrm = [], side = [], widen = [], col = [], idx = [];
    for (const r of this.roads) {
      const N = miterNormals(r.xz);
      for (let k = 0; k < r.xz.length - 1; k++) {
        const base = pos.length / 3;
        for (const i of [k, k + 1]) {
          const p = r.xz[i], y = this.stage.heightAt(p.x, p.z) + LIFT;
          for (const s of [-1, 1]) { pos.push(p.x, y, p.z); nrm.push(N[i].x, N[i].z); side.push(s); widen.push(1); col.push(0, 0, 0); }
        }
        idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aNormal", new THREE.Float32BufferAttribute(nrm, 2));
    geo.setAttribute("aSide", new THREE.Float32BufferAttribute(side, 1));
    geo.setAttribute("aWiden", new THREE.Float32BufferAttribute(widen, 1));
    geo.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({ uniforms: { uHalf: { value: 1 }, uJam: { value: 1 } }, vertexShader: VERT, fragmentShader: FRAG,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.userData.kind = kind;
    this.stage.scene.add(mesh);
    return mesh;
  }

  // speeds: {S: [...], N: [...]} for the story segments of N1 at one time step (km/h)
  setSpeeds(speeds) {
    this.roads.forEach((r, ri) => {
      this.state[ri] = r.pts.slice(1).map((_, k) => {
        const link = r.story?.[k];
        if (!link) return "nodata";
        const v = [link[0] >= 0 ? speeds.S[link[0]] : null, link[1] >= 0 ? speeds.N[link[1]] : null];
        return roadState(v);
      });
    });
    this._paint();
  }

  _paint() {
    const t = this.tokens;
    if (!t) return;
    const cs = new THREE.Color(t.casing), c = new THREE.Color();
    for (const mesh of [this.casing, this.fill]) {
      const col = mesh.geometry.attributes.aColor.array, wid = mesh.geometry.attributes.aWiden.array;
      let v = 0;
      this.roads.forEach((r, ri) => {
        for (let k = 0; k < r.xz.length - 1; k++) {
          const st = this.state[ri][k];
          c.set(mesh === this.casing ? cs : t[st]);
          for (let q = 0; q < 4; q++, v++) {
            col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
            wid[v] = st === "jam" ? JAM_WIDEN : 1;      // congestion also reads by width, not colour alone
          }
        }
      });
      mesh.geometry.attributes.aColor.needsUpdate = true;
      mesh.geometry.attributes.aWiden.needsUpdate = true;
    }
  }

  // world units per screen pixel at the look-at point, so widths stay in pixels
  _fitWidth() {
    const cam = this.stage.camera, h = this.stage.renderer.domElement.clientHeight || 1;
    const upp = (2 * this.stage.view.dist * Math.tan((cam.fov * Math.PI) / 360)) / h;
    this.fill.material.uniforms.uHalf.value = (FILL_PX / 2) * upp;
    this.casing.material.uniforms.uHalf.value = (CASE_PX / 2) * upp;
  }

  setJamBoost(k) {
    this.fill.material.uniforms.uJam.value = k;
    this.casing.material.uniforms.uJam.value = k;
  }

  // a point a fraction of the way along a freeway (for shields and labels)
  pointOn(fw, frac) {
    const r = this.roads.find((q) => q.fw === fw);
    const p = r.xz[Math.min(r.xz.length - 1, Math.floor(frac * (r.xz.length - 1)))];
    return { x: p.x, y: this.stage.heightAt(p.x, p.z) + LIFT, z: p.z };
  }
}

// A single highlighted route (accent ribbon over the roads) that can be revealed from start to end.
export class RouteLine {
  constructor(stage, lonlats, color, px = 12) {
    this.stage = stage;
    this.px = px;
    this.xz = lonlats.map(([lon, lat]) => project(lon, lat));
    const N = miterNormals(this.xz);
    const pos = [], nrm = [], side = [], idx = [];
    this.xz.forEach((p, i) => {
      const y = stage.heightAt(p.x, p.z) + LIFT;
      for (const sd of [-1, 1]) { pos.push(p.x, y, p.z); nrm.push(N[i].x, N[i].z); side.push(sd); }
      if (i) { const b = (i - 1) * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aNormal", new THREE.Float32BufferAttribute(nrm, 2));
    geo.setAttribute("aSide", new THREE.Float32BufferAttribute(side, 1));
    geo.setAttribute("aWiden", new THREE.Float32BufferAttribute(new Array(side.length).fill(1), 1));
    geo.setAttribute("aColor", new THREE.Float32BufferAttribute(this.xz.flatMap(() => {
      const c = new THREE.Color(color); return [c.r, c.g, c.b, c.r, c.g, c.b];
    }), 3));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: { uHalf: { value: 1 }, uJam: { value: 1 } },
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.renderOrder = 13;
    this.mesh.frustumCulled = false;
    this.cum = [0];
    for (let i = 1; i < this.xz.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(this.xz[i].x - this.xz[i - 1].x, this.xz[i].z - this.xz[i - 1].z));
    this.reveal(0);
    stage.scene.add(this.mesh);
    stage.onFrame(() => {
      const cam = stage.camera, h = stage.renderer.domElement.clientHeight || 1;
      this.mesh.material.uniforms.uHalf.value = (this.px / 2) * (2 * stage.view.dist * Math.tan((cam.fov * Math.PI) / 360)) / h;
    });
  }

  // show the first fraction f (0..1) of the route, by whole segments
  reveal(f) {
    const L = this.cum[this.cum.length - 1] * f;
    let n = 0;
    while (n < this.cum.length - 1 && this.cum[n + 1] <= L) n++;
    this.mesh.geometry.setDrawRange(0, n * 6);
    this.mesh.visible = n > 0;
  }

  // scene position at fraction f of the route length
  pointAt(f) {
    const L = this.cum[this.cum.length - 1] * Math.min(Math.max(f, 0), 1);
    let i = 0;
    while (i < this.cum.length - 2 && this.cum[i + 1] < L) i++;
    const s = (L - this.cum[i]) / ((this.cum[i + 1] - this.cum[i]) || 1);
    const x = this.xz[i].x + (this.xz[i + 1].x - this.xz[i].x) * s, z = this.xz[i].z + (this.xz[i + 1].z - this.xz[i].z) * s;
    return { x, y: this.stage.heightAt(x, z) + LIFT, z };
  }
}
