"use client";

import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { Layout } from "@/lib/api";
import { useSize } from "@/lib/canvas";
import { useFrame, useThrottledTime, type PlaybackClock } from "@/lib/clock";
import { COLORS, PHASES, fmtClock, fmtGap, positionAt, sampleAt, timeAtDistance } from "@/lib/telemetry";
import MiniMap from "./MiniMap";
import type { Car } from "./TrackMap";

export type CamMode = "cockpit" | "tcam" | "chase";

type Props = {
  layout: Layout;
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
  cam: CamMode;
  showLine: boolean;
  /** number of cars in the session, for "P3 / 20" */
  fieldSize?: number;
};

const SKY = 0x030405;
const UP = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ geometry

/**
 * The driven line in 3D (x east, y up, z = -map y), with left-pointing normals.
 * The road itself is placed around it using the layout's estimated `centre` offsets.
 */
class Track3D {
  n: number;
  step: number;
  length: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  nx: Float32Array;
  nz: Float32Array;
  centre: number[];
  width: number;

  constructor(layout: Layout) {
    const n = layout.x.length;
    this.n = n;
    this.step = layout.step;
    this.length = layout.length;
    this.width = layout.width;
    this.centre = layout.centre;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.nx = new Float32Array(n);
    this.nz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.px[i] = layout.x[i];
      this.py[i] = layout.z[i];
      this.pz[i] = -layout.y[i];
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n;
      const b = (i + 1) % n;
      const tx = this.px[b] - this.px[a];
      const tz = this.pz[b] - this.pz[a];
      const l = Math.hypot(tx, tz) || 1;
      // left of the driving direction
      this.nx[i] = tz / l;
      this.nz[i] = -tx / l;
    }
  }

  /** Point `lat` metres left of the driven line, `d` metres from the timing line. */
  at(d: number, lat = 0, out = new THREE.Vector3()) {
    let f = (d / this.step) % this.n;
    if (f < 0) f += this.n;
    const i = Math.floor(f);
    const j = (i + 1) % this.n;
    const a = f - i;
    const mix = (arr: Float32Array) => arr[i] + (arr[j] - arr[i]) * a;
    return out.set(mix(this.px) + mix(this.nx) * lat, mix(this.py), mix(this.pz) + mix(this.nz) * lat);
  }

  left(i: number) {
    return this.centre[i % this.n] + this.width / 2;
  }

  right(i: number) {
    return this.centre[i % this.n] - this.width / 2;
  }
}

/** A flat ribbon between two lateral offsets, from index `from` to `to` (inclusive, may wrap). */
function ribbon(
  t: Track3D,
  from: number,
  to: number,
  lo: (i: number) => number,
  hi: (i: number) => number,
  lift: number,
  opts: { vScale?: number; color?: (i: number) => THREE.Color } = {},
) {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let k = 0;
  for (let s = from; s <= to; s++) {
    const i = ((s % t.n) + t.n) % t.n;
    for (const off of [lo(i), hi(i)]) {
      pos.push(t.px[i] + t.nx[i] * off, t.py[i] + lift, t.pz[i] + t.nz[i] * off);
    }
    const v = opts.vScale ? (s * t.step) / opts.vScale : 0;
    uv.push(0, v, 1, v);
    if (opts.color) {
      const c = opts.color(i);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    if (s > from) {
      const a = (k - 1) * 2;
      const b = k * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    k++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (opts.color) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A vertical strip (barrier) at a lateral offset. */
function wall(t: Track3D, off: (i: number) => number, height: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= t.n; s++) {
    const i = s % t.n;
    const o = off(i);
    const x = t.px[i] + t.nx[i] * o;
    const z = t.pz[i] + t.nz[i] * o;
    pos.push(x, t.py[i], z, x, t.py[i] + height, z);
    if (s > 0) {
      const a = (s - 1) * 2;
      const b = s * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function asphaltTexture(renderer: THREE.WebGLRenderer) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#3b3b3d";
  ctx.fillRect(0, 0, 256, 256);
  const img = ctx.getImageData(0, 0, 256, 256);
  for (let p = 0; p < img.data.length; p += 4) {
    const v = (Math.random() - 0.5) * 34;
    img.data[p] += v;
    img.data[p + 1] += v;
    img.data[p + 2] += v;
  }
  ctx.putImageData(img, 0, 0);
  // darker rubbered-in band where the cars run
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.3, "rgba(0,0,0,0)");
  grad.addColorStop(0.5, "rgba(0,0,0,0.22)");
  grad.addColorStop(0.7, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

function buildTrack(t: Track3D, layout: Layout, renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group();
  const n = t.n;
  const W = t.width;

  // road: the asphalt texture flows past at speed, which is what sells the motion
  const road = new THREE.Mesh(
    ribbon(
      t,
      0,
      n,
      (i) => t.right(i),
      (i) => t.left(i),
      0,
      { vScale: 14 },
    ),
    new THREE.MeshLambertMaterial({ map: asphaltTexture(renderer), side: THREE.DoubleSide }),
  );
  group.add(road);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8d8d8, side: THREE.DoubleSide });
  group.add(
    new THREE.Mesh(
      ribbon(
        t,
        0,
        n,
        (i) => t.left(i) - 0.45,
        (i) => t.left(i) - 0.2,
        0.02,
      ),
      lineMat,
    ),
  );
  group.add(
    new THREE.Mesh(
      ribbon(
        t,
        0,
        n,
        (i) => t.right(i) + 0.2,
        (i) => t.right(i) + 0.45,
        0.02,
      ),
      lineMat,
    ),
  );

  // run-off
  const grass = new THREE.MeshLambertMaterial({ color: 0x0d140f, side: THREE.DoubleSide });
  group.add(
    new THREE.Mesh(
      ribbon(
        t,
        0,
        n,
        (i) => t.left(i),
        (i) => t.left(i) + 70,
        -0.04,
      ),
      grass,
    ),
  );
  group.add(
    new THREE.Mesh(
      ribbon(
        t,
        0,
        n,
        (i) => t.right(i) - 70,
        (i) => t.right(i),
        -0.04,
      ),
      grass,
    ),
  );

  // kerbs on the inside of every corner
  const red = new THREE.Color(0xb3161e);
  const white = new THREE.Color(0xe4e4e4);
  const kerbMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const c of layout.corners) {
    const apex = Math.round(c.distance / t.step);
    const span = Math.round(32 / t.step);
    const insideRight = t.centre[apex % n] > 0; // road's middle is left of the car: the apex is on the right
    const lo = insideRight ? (i: number) => t.right(i) - 1.3 : (i: number) => t.left(i);
    const hi = insideRight ? (i: number) => t.right(i) : (i: number) => t.left(i) + 1.3;
    const stripe = (i: number) => (Math.floor((i * t.step) / 2.5) % 2 ? red : white);
    group.add(new THREE.Mesh(ribbon(t, apex - span, apex + span, lo, hi, 0.03, { color: stripe }), kerbMat));
  }

  // barriers with a pale top rail
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x2c2c2e, side: THREE.DoubleSide });
  const railMat = new THREE.MeshBasicMaterial({ color: 0x8a8a8a, side: THREE.DoubleSide });
  for (const side of [1, -1]) {
    const off = (i: number) => (side > 0 ? t.left(i) + 15 : t.right(i) - 15);
    group.add(new THREE.Mesh(wall(t, off, 1.1), wallMat));
    const rail = wall(t, off, 0.12);
    rail.translate(0, 1.1, 0);
    group.add(new THREE.Mesh(rail, railMat));
  }

  // floodlight poles: strong cues for speed
  const every = 60;
  const count = Math.floor(t.length / every) * 2;
  const pole = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.14, 0.2, 12, 6),
    new THREE.MeshLambertMaterial({ color: 0x3a3a3a }),
    count,
  );
  const lamp = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.6, 0.35, 0.6),
    new THREE.MeshBasicMaterial({ color: 0xfff3d6 }),
    count,
  );
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  let k = 0;
  for (let d = 0; k < count; d += every) {
    const i = Math.round(d / t.step) % n;
    for (const side of [1, -1]) {
      const off = side > 0 ? t.left(i) + 17 : t.right(i) - 17;
      t.at(d, off, p);
      m.makeTranslation(p.x, p.y + 6, p.z);
      pole.setMatrixAt(k, m);
      m.makeTranslation(p.x, p.y + 12.1, p.z);
      lamp.setMatrixAt(k, m);
      k++;
    }
  }
  group.add(pole, lamp);

  // start/finish line and gantry
  const startIdx = 0;
  group.add(
    new THREE.Mesh(
      ribbon(
        t,
        startIdx,
        startIdx + 1,
        (i) => t.right(i),
        (i) => t.left(i),
        0.025,
      ),
      new THREE.MeshBasicMaterial({ color: 0xf2f2f2, side: THREE.DoubleSide }),
    ),
  );
  const gantry = new THREE.Group();
  const steel = new THREE.MeshLambertMaterial({ color: 0x4a4a4a });
  const span = W + 4;
  for (const sx of [-span / 2, span / 2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8, 0.5), steel);
    post.position.set(sx, 4, 0);
    gantry.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.5, 1.2, 0.8), steel);
  beam.position.set(0, 7.6, 0);
  gantry.add(beam);
  const lights = new THREE.Mesh(
    new THREE.BoxGeometry(span * 0.5, 0.3, 0.2),
    new THREE.MeshBasicMaterial({ color: 0xd0d0d0 }),
  );
  lights.position.set(0, 7.1, 0.45);
  gantry.add(lights);
  const mid = t.at(0, t.centre[0]);
  gantry.position.copy(mid);
  const ahead = t.at(5, t.centre[1]);
  gantry.lookAt(ahead.x, mid.y, ahead.z);
  group.add(gantry);

  return group;
}

/** The driven line painted on the road in phase colours. */
function buildLine(t: Track3D, car: Car) {
  const colors = PHASES.map((p) => new THREE.Color(p.color));
  const color = (i: number) => {
    const ts = timeAtDistance(car.tel, i * t.step);
    return colors[sampleAt(car.tel, ts).phase];
  };
  return new THREE.Mesh(
    ribbon(
      t,
      0,
      t.n,
      () => -0.2,
      () => 0.2,
      0.03,
      { color },
    ),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
  );
}

/** A simple open-wheel car, nose towards +z. */
function buildCar(teamColor: string, ghost: boolean) {
  const g = new THREE.Group();
  const opacity = ghost ? 0.5 : 1;
  // slightly darker than the team colour so the bodywork doesn't glare in cockpit view
  const paint = new THREE.MeshLambertMaterial({
    color: new THREE.Color(teamColor).multiplyScalar(0.7),
    transparent: ghost,
    opacity,
  });
  const carbon = new THREE.MeshLambertMaterial({ color: 0x151515, transparent: ghost, opacity });
  const tyre = new THREE.MeshLambertMaterial({ color: 0x0b0b0b, transparent: ghost, opacity });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  add(new THREE.BoxGeometry(0.85, 0.42, 3.4), paint, 0, 0.36, -0.2); // tub
  add(new THREE.BoxGeometry(0.34, 0.24, 1.7), paint, 0, 0.3, 2.2); // nose
  add(new THREE.BoxGeometry(1.95, 0.06, 0.5), carbon, 0, 0.1, 2.85); // front wing
  for (const sx of [-0.62, 0.62]) add(new THREE.BoxGeometry(0.45, 0.36, 1.6), paint, sx, 0.32, -0.2); // sidepods
  add(new THREE.BoxGeometry(0.5, 0.45, 1.2), paint, 0, 0.72, -0.9); // engine cover
  add(new THREE.BoxGeometry(1.0, 0.07, 0.4), carbon, 0, 0.98, -2.45); // rear wing
  for (const sx of [-0.48, 0.48]) add(new THREE.BoxGeometry(0.05, 0.55, 0.45), carbon, sx, 0.72, -2.45); // endplates
  const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.38, 16);
  wheel.rotateZ(Math.PI / 2);
  for (const [sx, sz] of [
    [-0.82, 1.6],
    [0.82, 1.6],
    [-0.82, -1.75],
    [0.82, -1.75],
  ])
    add(wheel, tyre, sx, 0.36, sz);
  const halo = new THREE.TorusGeometry(0.36, 0.035, 6, 16, Math.PI);
  halo.rotateX(-Math.PI / 2);
  add(halo, carbon, 0, 0.78, 0.2);
  add(new THREE.BoxGeometry(0.05, 0.25, 0.05), carbon, 0, 0.66, 0.56); // halo pillar
  const helmet = add(
    new THREE.SphereGeometry(0.13, 12, 10),
    new THREE.MeshLambertMaterial({ color: 0xdedede, transparent: ghost, opacity }),
    0,
    0.74,
    -0.1,
  );
  helmet.name = "helmet";
  return g;
}

function labelSprite(text: string) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 48;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  ctx.fillRect(0, 0, 128, 48);
  ctx.fillStyle = "#efefef";
  ctx.font = "600 28px Roboto, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 64, 25);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(0.9, 0.34, 1);
  s.position.set(0, 1.5, 0);
  return s;
}

/** Scale a car's opacity (0 = invisible) relative to its materials' base opacity. */
function setFade(car: THREE.Object3D, fade: number) {
  for (const mat of car.userData.materials as THREE.Material[]) {
    mat.opacity = (mat.userData.baseOpacity as number) * fade;
  }
}

function disposeTree(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of mats) {
      (mat as THREE.MeshBasicMaterial).map?.dispose();
      mat.dispose();
    }
  });
}

// ----------------------------------------------------------------- component

type World = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  track: Track3D | null;
  trackGroup: THREE.Group | null;
  line: THREE.Mesh | null;
  car: THREE.Group | null;
  ghost: THREE.Group | null;
};

export default function Pov3D({ layout, clock, primary, compare, cam, showLine, fieldSize }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const world = useRef<World | null>(null);
  const { w, h } = useSize(wrapRef);

  // renderer, scene, camera, lights
  useEffect(() => {
    // A fresh canvas per renderer: reusing one hands the new renderer the old
    // WebGL context with its upload state (flip-Y left on by the last texture),
    // which breaks three.js's start-up texture uploads.
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.domElement.style.display = "block";
    sceneRef.current!.appendChild(renderer.domElement);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, 120, 1100);
    scene.add(new THREE.HemisphereLight(0xb8c4d6, 0x0a0a0a, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(300, 600, 200);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2500);
    world.current = { renderer, scene, camera, track: null, trackGroup: null, line: null, car: null, ghost: null };
    return () => {
      disposeTree(scene);
      renderer.dispose();
      // free the GPU context now rather than whenever the canvas is collected
      renderer.forceContextLoss();
      renderer.domElement.remove();
      world.current = null;
    };
  }, []);

  // track
  useEffect(() => {
    const wd = world.current;
    if (!wd) return;
    const t = new Track3D(layout);
    const group = buildTrack(t, layout, wd.renderer);
    wd.scene.add(group);
    wd.track = t;
    wd.trackGroup = group;
    return () => {
      wd.scene.remove(group);
      disposeTree(group);
      wd.trackGroup = null;
    };
  }, [layout]);

  // driven line
  useEffect(() => {
    const wd = world.current;
    if (!wd?.track || !primary || !showLine) return;
    const mesh = buildLine(wd.track, primary);
    wd.scene.add(mesh);
    wd.line = mesh;
    return () => {
      wd.scene.remove(mesh);
      disposeTree(mesh);
      wd.line = null;
    };
  }, [primary, showLine, layout]);

  // cars
  const primaryColor = primary?.driver.color;
  useEffect(() => {
    const wd = world.current;
    if (!wd || !primaryColor) return;
    const car = buildCar(primaryColor, false);
    wd.scene.add(car);
    wd.car = car;
    return () => {
      wd.scene.remove(car);
      disposeTree(car);
      wd.car = null;
    };
  }, [primaryColor]);

  const ghostKey = compare ? `${compare.driver.code}|${compare.driver.color}` : null;
  useEffect(() => {
    const wd = world.current;
    if (!wd || !ghostKey) return;
    const [code, color] = ghostKey.split("|");
    const car = buildCar(color, true);
    car.add(labelSprite(code));
    // remember every material's opacity so the car can be faded when close to the camera
    const materials = new Set<THREE.Material>();
    car.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) materials.add(m);
    });
    for (const m of materials) m.userData.baseOpacity = m.opacity;
    car.userData.materials = [...materials];
    wd.scene.add(car);
    wd.ghost = car;
    return () => {
      wd.scene.remove(car);
      disposeTree(car);
      wd.ghost = null;
    };
  }, [ghostKey]);

  // size
  useEffect(() => {
    const wd = world.current;
    if (!wd || !w || !h) return;
    wd.renderer.setSize(w, h);
    wd.camera.aspect = w / h;
    wd.camera.updateProjectionMatrix();
  }, [w, h]);

  const tmp = useRef({ a: new THREE.Vector3(), b: new THREE.Vector3(), f: new THREE.Vector3() });

  const draw = useCallback(
    (t: number) => {
      const wd = world.current;
      if (!wd?.track || !w || !h) return;
      const track = wd.track;
      const { a, b, f } = tmp.current;
      const cameraOnly = !primary;
      const s = primary ? sampleAt(primary.tel, t) : null;
      const d = s?.distance ?? 0;

      const place = (obj: THREE.Object3D | null, dist: number) => {
        if (!obj) return;
        track.at(dist, 0, obj.position);
        track.at(dist + 4, 0, a);
        obj.lookAt(a);
      };
      if (wd.car) {
        wd.car.visible = !cameraOnly;
        place(wd.car, d);
        const helmet = wd.car.getObjectByName("helmet");
        if (helmet) helmet.visible = cam === "chase";
      }
      if (wd.ghost) {
        if (compare && t <= compare.tel.duration) {
          const gd = sampleAt(compare.tel, t).distance;
          // from inside the car, fade the other car out as it comes within a few metres,
          // so it never sits on top of the camera
          const fade = cam === "chase" || cameraOnly ? 1 : THREE.MathUtils.clamp((Math.abs(gd - d) - 2) / 10, 0, 1);
          wd.ghost.visible = fade > 0;
          setFade(wd.ghost, fade);
          place(wd.ghost, gd);
        } else wd.ghost.visible = false;
      }

      const camera = wd.camera;
      const pos = track.at(d, 0, b);
      f.copy(track.at(d + 4, 0, a))
        .sub(pos)
        .normalize();
      if (cam === "chase") {
        camera.fov = 62;
        track.at(d - 8.5, 0, camera.position).addScaledVector(UP, 2.6);
        camera.lookAt(track.at(d + 14, 0, a).addScaledVector(UP, 0.9));
      } else {
        const tcam = cam === "tcam";
        camera.fov = tcam ? 68 : 74;
        camera.position
          .copy(pos)
          .addScaledVector(UP, tcam ? 1.3 : 0.98)
          .addScaledVector(f, tcam ? -0.9 : -0.12);
        camera.lookAt(track.at(d + (tcam ? 45 : 38), 0, a).addScaledVector(UP, 0.7));
        if (s) {
          // the driver's head moves with the g-forces (exaggerated slightly)
          camera.rotateZ(THREE.MathUtils.clamp(s.ay * 0.012, -0.07, 0.07));
          camera.rotateX(THREE.MathUtils.clamp(s.ax * 0.014, -0.07, 0.04));
        }
      }
      camera.updateProjectionMatrix();
      wd.renderer.render(wd.scene, camera);
    },
    [primary, compare, cam, w, h],
  );

  useFrame(clock, draw);
  useEffect(() => draw(clock.t), [draw, clock, showLine]);

  return (
    <Box ref={wrapRef} sx={{ position: "absolute", inset: 0 }}>
      <Box ref={sceneRef} sx={{ position: "absolute", inset: 0 }} />
      <Hud layout={layout} clock={clock} primary={primary} compare={compare} fieldSize={fieldSize} />
    </Box>
  );
}

// ------------------------------------------------------------------------ HUD

function Hud({
  layout,
  clock,
  primary,
  compare,
  fieldSize,
}: {
  layout: Layout;
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
  fieldSize?: number;
}) {
  const t = useThrottledTime(clock, 20);
  if (!primary) return null;
  const s = sampleAt(primary.tel, t);
  const inCompareLap = compare != null && t <= compare.tel.duration;
  const gap = compare && inCompareLap ? t - timeAtDistance(compare.tel, s.distance) : null;
  const pos = positionAt(primary.tel, t);
  const comparePos = compare && inCompareLap ? positionAt(compare.tel, t) : null;
  const phase = PHASES[s.phase];
  const brakeFill = s.brake ? Math.max(8, (Math.max(0, -s.ax) / 5) * 100) : 0;

  return (
    <>
      <Box sx={{ position: "absolute", top: 12, left: 14, pointerEvents: "none", textShadow: "0 1px 3px #000" }}>
        <Typography variant="overline" component="div">
          {primary.driver.code} · Lap {primary.tel.lap}
        </Typography>
        <Stack direction="row" spacing={2} sx={{ alignItems: "baseline" }}>
          {pos != null && (
            <Typography variant="h4" className="num" aria-label={`Position ${pos}`}>
              P{pos}
              {fieldSize ? (
                <Typography component="span" variant="body2" color="text.secondary" className="num">
                  {" "}
                  / {fieldSize}
                </Typography>
              ) : null}
            </Typography>
          )}
          <Typography variant="h4" className="num">
            {fmtClock(t)}
          </Typography>
        </Stack>
        {compare && (
          <Typography variant="h6" className="num" sx={{ mt: 0.5 }}>
            {gap == null ? "—" : `${fmtGap(gap)} s`}{" "}
            <Typography component="span" variant="body2" color="text.secondary">
              to {compare.driver.code}
              {comparePos != null ? ` · P${comparePos}` : ""}
            </Typography>
          </Typography>
        )}
      </Box>
      <Box
        sx={{
          position: "absolute",
          bottom: 16,
          right: 16,
          borderRadius: 1,
          bgcolor: "rgba(0,0,0,0.6)",
          pointerEvents: "none",
        }}
      >
        <MiniMap layout={layout} clock={clock} primary={primary} compare={compare} />
      </Box>
      <Stack
        direction="row"
        spacing={2}
        sx={{
          position: "absolute",
          bottom: 16,
          left: 16,
          alignItems: "flex-end",
          px: 2.5,
          py: 1.25,
          borderRadius: 1,
          bgcolor: "rgba(0,0,0,0.6)",
          pointerEvents: "none",
        }}
      >
        <VBar value={brakeFill} color={COLORS.brake} label="BRK" />
        <Box sx={{ textAlign: "center", minWidth: 96 }}>
          <Typography variant="h3" className="num" sx={{ lineHeight: 1 }}>
            {Math.round(s.speed)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            km/h
          </Typography>
        </Box>
        <Box sx={{ textAlign: "center", minWidth: 40 }}>
          <Typography variant="h3" className="num" sx={{ lineHeight: 1 }}>
            {s.gear || "N"}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            gear
          </Typography>
        </Box>
        <VBar value={s.throttle} color={COLORS.throttle} label="THR" />
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", alignSelf: "center", minWidth: 120 }}>
          <Box sx={{ width: 9, height: 9, borderRadius: "50%", bgcolor: phase.color }} />
          <Typography variant="body2">{phase.label}</Typography>
        </Stack>
      </Stack>
    </>
  );
}

function VBar({ value, color, label }: { value: number; color: string; label: string }) {
  return (
    <Box sx={{ textAlign: "center" }}>
      <Box sx={{ width: 12, height: 56, bgcolor: "#1a1a1a", borderRadius: 1, position: "relative", mx: "auto" }}>
        <Box
          sx={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            height: `${Math.min(Math.max(value, 0), 100)}%`,
            bgcolor: color,
            borderRadius: 1,
          }}
        />
      </Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}
