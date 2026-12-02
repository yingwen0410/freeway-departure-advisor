// Traffic dots riding on the map roads: density follows real vehicle counts, speed follows segment speeds.
// They are secondary to the road colour, so they are small, plain and never glow.
import * as THREE from "three";
import { targetCount, stepParticle, qualityScaler, VEH_PER_DOT } from "./flow-math.js";

const MAX_DOTS = 6000;
const LIFT = 0.35;

export class Traffic {
  constructor(stage, polys) {
    this.stage = stage;
    this.polys = polys;                 // {S: poly, N: poly} from polylineFromGeometry
    this.segs = { S: [], N: [] };
    this.parts = { S: [], N: [] };
    this.simRate = 6;                   // simulated minutes per real second
    this.quality = 1;
    this.fps = [];
    this.paused = false;
    this.groups = {};
    for (const dir of ["S", "N"]) this.groups[dir] = this._makePoints(dir);
    this.stage.onTheme(() => this.applyTheme());
    stage.onFrame((dt) => this.update(dt));
  }

  _makePoints(dir) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_DOTS * 3), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX_DOTS * 3), 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({ size: 2.6, vertexColors: true, transparent: true, opacity: 0.85,
      depthWrite: false, depthTest: false, sizeAttenuation: false });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 12;
    this.stage.scene.add(pts);
    return pts;
  }

  applyTheme() {
    this.base = new THREE.Color(this.stage.themeTokens.dot);
  }

  // segs: [{ttMin, veh5, speedKmh, predicted}] aligned with the polyline's segments
  setFlow(dir, segs) {
    this.segs[dir] = segs;
    // drop particles on segments that no longer exist; fill fresh segments immediately
    this.parts[dir] = this.parts[dir].filter((p) => p.seg < segs.length);
    this._fill(dir, true);
  }

  setSimRate(minPerSec) { this.simRate = minPerSec; }
  setQuality(q) { this.quality = q; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }

  _fill(dir, anywhere) {
    const segs = this.segs[dir];
    if (!segs.length) return;
    const counts = new Array(segs.length).fill(0);
    for (const p of this.parts[dir]) counts[p.seg]++;
    const cap = Math.floor((MAX_DOTS / 2) * this.quality);
    for (let k = 0; k < segs.length && this.parts[dir].length < cap; k++) {
      const want = targetCount(segs[k].veh5, segs[k].ttMin, VEH_PER_DOT);
      for (let i = counts[k]; i < want && this.parts[dir].length < cap; i++) {
        this.parts[dir].push({ seg: k, s: anywhere ? Math.random() : Math.random() * 0.08 });
      }
    }
  }

  update(dt) {
    if (dt > 0) {
      this.fps.push(1 / dt);
      if (this.fps.length > 180) this.fps.shift();
      if (this.fps.length === 180 && this.fps.length % 60 === 0) this.quality = qualityScaler(this.fps.slice(-180));
    }
    if (!this.paused) {
      const sim = dt * this.simRate;
      for (const dir of ["S", "N"]) {
        const segs = this.segs[dir];
        if (!segs.length) continue;
        const next = [];
        const counts = new Array(segs.length).fill(0);
        for (const p of this.parts[dir]) {
          const q = stepParticle(p, segs, sim);
          if (!q) continue;
          if (q.seg !== p.seg) {                       // vehicles leave at interchanges in proportion to over-supply
            const want = targetCount(segs[q.seg].veh5, segs[q.seg].ttMin);
            if (counts[q.seg] >= want) continue;
          }
          counts[q.seg]++;
          next.push(q);
        }
        this.parts[dir] = next;
        this._fill(dir, false);
      }
    }
    this._draw();
  }

  _draw() {
    for (const dir of ["S", "N"]) {
      const pts = this.groups[dir];
      const pos = pts.geometry.attributes.position.array;
      const col = pts.geometry.attributes.color.array;
      const poly = this.polys[dir], segs = this.segs[dir], base = this.base;
      const parts = this.parts[dir];
      const n = Math.min(parts.length, MAX_DOTS);
      for (let i = 0; i < n; i++) {
        const p = parts[i];
        const a = poly.points[p.seg], b = poly.points[p.seg + 1] || a;
        const x = a.x + (b.x - a.x) * p.s, z = a.z + (b.z - a.z) * p.s;
        pos[i * 3] = x;
        pos[i * 3 + 1] = this.stage.heightAt(x, z) + LIFT;
        pos[i * 3 + 2] = z;
        const dim = segs[p.seg]?.predicted ? 0.7 : 1.0;
        col[i * 3] = base.r * dim;
        col[i * 3 + 1] = base.g * dim;
        col[i * 3 + 2] = base.b * dim;
      }
      pts.geometry.setDrawRange(0, n);
      pts.geometry.attributes.position.needsUpdate = true;
      pts.geometry.attributes.color.needsUpdate = true;
    }
  }

  // slowest stretch right now (for callouts / camera)
  slowest(dir) {
    const segs = this.segs[dir];
    let best = -1, v = Infinity;
    segs.forEach((s, k) => { if (s.speedKmh < v) { v = s.speedKmh; best = k; } });
    return { index: best, speedKmh: v };
  }
}
