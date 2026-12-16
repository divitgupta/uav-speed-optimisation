/* The same airframe as the opening film, sized and lit for the live planner.
   All geometry and lighting are local. Nothing runs until mountDrone(). */
import * as T from "./vendor/three/three.module.min.js";
import { RoundedBoxGeometry } from "./vendor/three/RoundedBoxGeometry.js";

const { PI, sin, cos } = Math;
const tau = 2 * PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

// A small HDR studio map supplies softbox reflections without a network fetch.
// The light falloff is separable, so each axis is evaluated only once per card.
function studioMap() {
  const w = 512, h = 256, pixels = new Float32Array(w * h * 4);
  const cards = [
    [1.90, .89, .21, .19, 5.2, 6.4, 8.5], [2.30, .49, .028, .43, 6, 7, 8],
    [-2.03, .45, .08, .5, 4.8, 5.8, 8.8], [-2.50, .93, .30, .2, 4, 4.8, 7.2],
    [1.45, 1.3, .7, .023, 9, 10, 13], [-.22, .19, .056, .73, 3, 7, 14],
    [-.70, .30, .03, .65, 4.4, 5, 8.2], [-.5, .97, .65, .25, 3, 3.3, 5],
    [3, -.16, .19, .035, 1.4, 1.7, 2.3], [-2, -.42, .35, .085, .7, 1, 1.7],
    [1.38, -.6, .65, .115, .24, .38, .59], [.87, .33, .1, .6, 1.1, 1.5, 1.9]
  ];
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = .054;
    pixels[i + 1] = .066;
    pixels[i + 2] = .093;
    pixels[i + 3] = 1;
  }
  for (const [x, y, width, height, r, g, b] of cards) {
    const xs = Float32Array.from({ length: w }, (_, i) =>
      Math.exp(-Math.pow(((i / w - .5) * tau - x) / width, 6)));
    for (let row = 0; row < h; row++) {
      const ys = Math.exp(-Math.pow(((row / h - .5) * PI - y) / height, 6));
      if (ys < .0001) continue;
      for (let col = 0; col < w; col++) {
        const gain = xs[col] * ys;
        const p = (row * w + col) * 4;
        pixels[p] += gain * r;
        pixels[p + 1] += gain * g;
        pixels[p + 2] += gain * b;
      }
    }
  }
  const map = new T.DataTexture(pixels, w, h, T.RGBAFormat, T.FloatType);
  map.mapping = T.EquirectangularReflectionMapping;
  map.needsUpdate = true;
  return map;
}

// Turn the hundreds of individually modelled screws, vents and airframe parts
// into one draw per material. The rounded boxes are unindexed, the rings and
// cylinders indexed. Only positions and normals are used by the studio paints.
function batchParts(root) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const byMaterial = new Map();
  root.traverse(node => {
    if (!node.isMesh) return;
    const geometry = node.geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
    if (!byMaterial.has(node.material)) byMaterial.set(node.material, []);
    byMaterial.get(node.material).push(geometry);
  });
  root.clear();
  for (const [material, list] of byMaterial) {
    const count = list.reduce((total, item) => total + item.attributes.position.count, 0);
    const xyz = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    const indices = [];
    let offset = 0;
    for (const item of list) {
      xyz.set(item.attributes.position.array, offset * 3);
      normals.set(item.attributes.normal.array, offset * 3);
      const n = item.index?.count ?? item.attributes.position.count;
      for (let j = 0; j < n; j++) indices.push(offset + (item.index ? item.index.array[j] : j));
      offset += item.attributes.position.count;
      item.dispose();
    }
    const combined = new T.BufferGeometry();
    combined.setAttribute("position", new T.BufferAttribute(xyz, 3));
    combined.setAttribute("normal", new T.BufferAttribute(normals, 3));
    combined.setIndex(indices);
    root.add(new T.Mesh(combined, material));
  }
}

function buildDrone() {
  function attach(g, p, x = 0, y = 0, z = 0) { p.add(g); g.position.set(x, y, z); return g; }
  const group = (p, ...q) => attach(new T.Group(), p, ...q);
  const craft = new T.Group(), hull = group(craft);
  const coat = (color, metalness = .6, roughness = .35, opts = {}) => new T.MeshStandardMaterial({ color, metalness, roughness, ...opts });
  const plastic = coat(0x171a1f, .25, .5);
  const seal = coat(0x07090c, .23, .48);
  const under = coat(0x25272b, .47, .36);
  const plate = coat(0x696969, .72, .29);
  const bright = coat(0xbfc1c6, .86, .24);
  const rim = coat(0x35383c, .88, .24);
  const shell = coat(0xa7a9ac, .66, .36);
  const carbon = coat(0x181a1c, .64, .33);
  const glass = coat(0x060b11, .76, .11);
  const optics = coat(0x041336, .85, .095);
  const tint = coat(0x0c1b2b, .9, .18);
  const mag = coat(0x130720, .8, .19);
  const accent = coat(0xff7a22, .44, .26);
  const alpha = coat(0x16191e, .62, .245);
  const lamp = (c, pow = 1.1) => coat(0x050608, .32, .22, { emissive: c, emissiveIntensity: pow });
  const led = lamp(0x3dc9ff, 2), red = lamp(0xff4600, 2), white = lamp(0xd8deff, .9);
  const mesh = (p, geo, mat, x = 0, y = 0, z = 0) => attach(new T.Mesh(geo, mat), p, x, y, z);
  const box = (p, x, y, z, w, h, d, rr, m) => mesh(p, rr < .016 ? new T.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, rr > .06 ? 3 : 1, rr), m, x, y, z);
  function cyl(p, x, y, z, a, b, h, m, axis = 'y', n = 28) {
    const o = mesh(p, new T.CylinderGeometry(a, b, h, n), m, x, y, z);
    if (axis === 'x')
      o.rotation.z = -PI / 2;
    if (axis === 'z')
      o.rotation.x = PI / 2;
    return o;
  }
  function tor(p, x, y, z, a, b, m, axis = 'z') {
    const o = mesh(p, new T.TorusGeometry(a, b, 5, 32), m, x, y, z);
    if (axis === 'x')
      o.rotation.y = PI / 2;
    if (axis === 'y')
      o.rotation.x = PI / 2;
    return o;
  }
  function sph(p, x, y, z, a, b, c, m) {
    const o = mesh(p, new T.SphereGeometry(1, 28, 14), m, x, y, z);
    o.scale.set(a, b, c);
    return o;
  }
  function beam(p, from, to, w, h, r, m) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to), mid = a.clone().lerp(b, .5);
    const o = box(p, ...mid.toArray(), w, h, a.distanceTo(b), r, m);
    o.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), b.sub(a).normalize());
    return o;
  }
  // Loft the airframe through rounded rectangular cross sections.
  function body(p, sections, mat, exp = .58) {
    const v = [], idx = [], N = 44;
    const pw = x => Math.sign(x) * Math.pow(Math.abs(x), exp);
    for (let j = 0; j < sections.length; j++) {
      const [z, sx, y, sy] = sections[j];
      for (let i = 0; i < N; i++) {
        const a = i / N * tau;
        v.push(pw(cos(a)) * sx, y + pw(sin(a)) * sy, z);
        const k = j * N + i, q = j * N + (i + 1) % N;
        if (j)
          idx.push(k - N, q - N, k, q - N, q, k);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return mesh(p, g, mat);
  }
  // Elliptical fuselage sections, from battery bay to nose.
  body(hull, [
    [-1.62, .01, .16, .01],
    [-1.6, .44, .16, .105],
    [-1.51, .58, .18, .19],
    [-1.35, .615, .19, .211],
    [-.78, .632, .206, .236],
    [.05, .691, .24, .278],
    [.62, .806, .19, .277],
    [.92, .84, .171, .25],
    [1.14, .792, .138, .219],
    [1.32, .68, .123, .178],
    [1.44, .495, .103, .138],
    [1.49, .36, .086, .099],
    [1.499, .28, .089, .083],
    [1.502, .01, .09, .01]
  ], shell, .57);
  body(hull, [
    [-1.58, .015, -.014, .01],
    [-1.5, .48, -.025, .103],
    [-1.37, .578, -.098, .2],
    [-.85, .634, -.16, .244],
    [.06, .68, -.15, .253],
    [.73, .7, -.108, .204],
    [1.15, .592, -.06, .124],
    [1.4, .37, -.02, .068],
    [1.45, .02, -.03, .01]
  ], under);
  box(hull, 0, .40, -.69, 1.05, .086, 1.32, .043, under);
  box(hull, 0, .437, -.69, 1.025, .078, 1.29, .038, shell);
  box(hull, 0, .477, -.9, .32, .01, .135, .004, rim);
  for (let i = 0; i < 4; i++)
    box(hull, (i - 1.5) * .057, .484, -.9, .033, .007, .021, .003, led);
  box(hull, 0, .478, -.6, .28, .034, .127, .016, plate);
  for (let i = 0; i < 7; i++)
    box(hull, 0, .151 - .019 * i, 1.502, .38 - i * .015, .009, .011, .004, seal);
  const props = [];
  const tip = coat(0xd98742, .39, .35, { side: T.DoubleSide });
  const bladeMaterial = coat(0x252931, .48, .4, { side: T.DoubleSide });
  for (const s of [-1, 1]) {
    // paired stereo front modules
    const eye = group(hull, s * .588, .12, 1.335);
    eye.rotation.y = s * .456;
    eye.rotation.x = -.06;
    cyl(eye, 0, 0, -.026, .187, .205, .154, shell, 'z');
    cyl(eye, 0, 0, .049, .165, .177, .033, seal, 'z');
    cyl(eye, 0, 0, .073, .143, .155, .023, rim, 'z');
    tor(eye, 0, 0, .087, .126, .009, bright);
    cyl(eye, 0, 0, .09, .118, .121, .014, glass, 'z');
    sph(eye, 0, 0, .093, .091, .091, .04, tint);
    tor(eye, 0, 0, .121, .052, .005, alpha);
    sph(eye, 0, 0, .121, .044, .044, .017, glass);
    // lateral intake and underside heatsink
    for (let i = 0; i < 12; i++) {
      const z = -1.19 + .064 * i;
      const vent = box(hull, s * (.617 + .0032 * i), .202, z, .023, .19, .033, .011, seal);
      vent.rotation.x = -.25;
    }
    for (let i = 0; i < 15; i++)
      box(hull, s * (.584 + .006 * i), -.155, -1.04 + i * .065, .028, .159, .039, .014, rim).rotation.x = .21;
    box(hull, s * .66, .09, -.02, .015, .09, .4, .007, under);
    box(hull, s * .668, .09, -.02, .008, .034, .26, .004, led);
    const strut = group(hull, s * .46, -.174, .92);
    box(strut, 0, -.124, .024, .14, .39, .42, .068, plastic);
    cyl(strut, 0, -.255, .14, .16, .16, .164, under, 'x');
    cyl(strut, s * .087, -.255, .14, .14, .14, .02, rim, 'x');
    cyl(strut, s * .099, -.255, .14, .078, .078, .015, seal, 'x');
    for (const f of [1, -1]) {
      const x = s * (f > 0 ? 2.30 : 2.08), y = f > 0 ? .05 : .26, z = f > 0 ? 1.64 : -1.74;
      const A = [s * .59, f > 0 ? -.008 : .06, f > 0 ? .59 : -.81], B = [x, y, z];
      const joint = group(craft, ...A);
      cyl(joint, 0, .012, 0, .245, .245, .35, under);
      cyl(joint, 0, .053, 0, .254, .254, .259, plate);
      cyl(joint, 0, .199, 0, .20, .235, .042, shell);
      cyl(joint, 0, .221, 0, .13, .13, .012, plate);
      const o = beam(craft, A, B, .329, .245, .078, shell);
      const arm = o.geometry.attributes.position;
      const armLength = new T.Vector3(...A).distanceTo(new T.Vector3(...B));
      for (let i = 0; i < arm.count; i++) {
        const fac = 1.21 - .38 * (arm.getZ(i) / armLength + .5);
        arm.setX(i, arm.getX(i) * fac);
      }
      const mix = (t) => A.map((a, i) => a + (B[i] - a) * t);
      beam(craft, mix(.71), mix(.759), .329, .253, .076, carbon);
      beam(craft, mix(.765), mix(.824), .323, .252, .048, accent);
      const lower = (a) => [a[0], a[1] - .11, a[2]];
      beam(craft, lower(mix(.1)), lower(mix(.94)), .243, .087, .04, under);
      const pod = group(craft, x, y, z);
      cyl(pod, 0, 0, 0, .24, .222, .201, shell);
      cyl(pod, 0, -.112, 0, .219, .178, .062, plate);
      cyl(pod, 0, -.149, 0, .174, .161, .03, carbon);
      cyl(pod, 0, -.17, 0, .153, .15, .015, f > 0 ? led : red);
      cyl(pod, 0, .117, 0, .215, .232, .057, under);
      cyl(pod, 0, .177, 0, .191, .19, .119, seal);
      cyl(pod, 0, .184, 0, .193, .193, .026, accent);
      for (let i = 0; i < 10; i++) {
        const a = i * tau / 10;
        const slot = box(pod, .191 * sin(a), .188, .191 * cos(a), .044, .058, .011, .004, rim);
        slot.rotation.y = a;
      }
      cyl(pod, 0, .239, 0, .205, .205, .048, rim);
      tor(pod, 0, .259, 0, .196, .007, bright, 'y');
      cyl(pod, 0, .279, 0, .153, .201, .05, plate);
      cyl(pod, 0, .308, 0, .136, .139, .041, carbon);
      cyl(pod, 0, .35, 0, .097, .13, .059, under);
      cyl(pod, 0, .389, 0, .067, .095, .018, rim);
      cyl(pod, 0, .398, 0, .038, .038, .007, seal, 'y', 6);
      const rotor = group(pod, 0, .33, 0);
      props.push({ rotor, s, f });
      for (const t of [-1, 1]) {
        const blade = group(rotor);
        blade.rotation.y = t > 0 ? 0 : PI;
        const verts = [], indices = [];
        for (let j = 0; j <= 30; j++) {
          const u = j / 30, x = .06 + 1.4 * u, y = .019 * sin(u * PI), z = .048 * u + .15 * u ** 3;
          let hr = .034 + .059 * Math.sin(Math.pow(u, .76) * PI) + .013 * u;
          if (j === 30)
            hr *= .55;
          const tilt = .05 * (1 - u * .82);
          for (const q of [-1, 1])
            verts.push(x, y + tilt * q, z + hr * q);
          if (j > 0)
            indices.push(j * 2 - 2, j * 2 - 1, j * 2, j * 2, j * 2 - 1, j * 2 + 1);
        }
        // Tapered, twisted airfoils with a separate painted tip.
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
        g.setIndex(indices);
        g.computeVertexNormals();
        g.addGroup(0, 28 * 6, 0);
        g.addGroup(28 * 6, 12, 1);
        mesh(blade, g, [bladeMaterial, tip]);
      }
      if (f > 0) {
        beam(pod, [0, -.07, -.021], [s * .052, -.777, .042], .157, .19, .054, plate);
        beam(pod, [s * .051, -.714, .039], [s * .06, -.824, .041], .143, .168, .039, seal);
        beam(pod, [s * .013, -.224, .082], [s * .024, -.438, .097], .079, .036, .015, led);
      }
      else {
        cyl(pod, 0, -.234, 0, .101, .08, .102, plastic);
      }
    }
  }
  for (let i = 0; i < 15; i++)
    box(hull, 0, -.396, -1.1 + .092 * i, .77, .046, .047, .013, plastic);
  // Fully articulated optical gimbal
  const lens = group(hull, 0, -.391, 1.13);
  lens.rotation.x = .078;
  box(lens, 0, 0, 0, .855, .672, .67, .169, under);
  box(lens, 0, 0, .218, .814, .652, .299, .141, rim);
  box(lens, 0, 0, .276, .788, .639, .242, .115, plastic);
  function ring(rad, dep, z, mat) { cyl(lens, 0, 0, z, rad, rad, dep, mat, 'z', 44); }
  ring(.309, .089, .4, carbon);
  ring(.291, .031, .455, bright);
  ring(.283, .071, .495, rim);
  ring(.27, .024, .538, plastic);
  for (let i = 0; i < 34; i++) {
    const a = i * tau / 34;
    const p = box(lens, .282 * sin(a), .282 * cos(a), .493, .007, .006, .054, .002, under);
    p.rotation.z = -a;
  }
  ring(.254, .009, .553, seal);
  tor(lens, 0, 0, .56, .242, .006, plate);
  ring(.223, .02, .561, glass);
  tor(lens, 0, 0, .573, .215, .006, carbon);
  for (let i = 0; i < 6; i++)
    tor(lens, 0, 0, .575, .17 + i * .008, .0032, i % 2 ? under : seal);
  sph(lens, 0, 0, .572, .171, .171, .049, optics);
  sph(lens, 0, 0, .589, .135, .135, .038, mag);
  sph(lens, 0, 0, .61, .11, .11, .032, tint);
  tor(lens, 0, 0, .639, .074, .0029, plate);
  sph(lens, 0, 0, .63, .069, .069, .026, glass);
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2 + PI / 4;
    cyl(lens, .40 * cos(a), .357 * sin(a), .403, .017, .017, .008, rim, 'z', 12);
  }
  for (let k = 0; k < 4; k++)
    box(lens, .354, .105 - .025 * k, .404, .032, .009, .01, .002, k === 0 ? white : plate);

  // Keep the moving parts out of the static material batches.
  for (const { rotor } of props) {
    craft.attach(rotor);
    craft.remove(rotor);
  }
  craft.attach(lens);
  craft.remove(lens);
  batchParts(craft);
  batchParts(lens);
  craft.add(lens, ...props.map(p => p.rotor));
  // Interchangeable mission equipment. The common hardpoint sits below the
  // aircraft's centre of mass, behind the stabilised camera.
  const rack = group(craft, 0, -.415, -.16);
  const kits = {
    SAR: group(rack), Delivery: group(rack), Inspection: group(rack),
    Mapping: group(rack), Surveillance: group(rack), Agricultural: group(rack)
  };
  const { Delivery, SAR, Mapping, Surveillance, Agricultural, Inspection } = kits;
  box(Delivery, 0, -.285, 0, 1.17, .56, 1.18, .08, shell);
  box(Delivery, 0, -.18, 0, 1.2, .10, 1.2, .04, accent);
  box(Delivery, 0, -.56, 0, 1.05, .035, 1.12, .017, carbon);
  for (const side of [-1, 1]) {
    box(Delivery, .38 * side, -.29, 0, .073, .58, 1.22, .03, under);
    const light = group(SAR, .56 * side, -.12, .36);
    light.rotation.x = .24;
    cyl(light, 0, 0, .02, .152, .137, .42, plastic, "z");
    cyl(light, 0, 0, .20, .161, .161, .10, accent, "z");
    cyl(light, 0, 0, .254, .121, .121, .028, white, "z");
    box(Mapping, .305 * side, -.138, 0, .55, .293, 1.17, .065, under);
    for (const z of [-.26, .26]) {
      cyl(Mapping, .305 * side, -.304, z, .187, .171, .08, accent);
      cyl(Mapping, .305 * side, -.354, z, .155, .161, .075, glass);
    }
    beam(Agricultural, [0, -.21, 0], [side * 2.17, -.26, 0], .082, .078, .03, plate);
    for (const x of [.9, 1.53, 2.14]) {
      cyl(Agricultural, side * x, -.266, 0, .069, .049, .14, accent);
      cyl(Agricultural, side * x, -.35, 0, .035, .06, .05, plastic);
    }
  }
  box(Agricultural, 0, -.235, -.06, 1.18, .54, 1.37, .165, shell);
  box(Agricultural, 0, -.25, -.06, 1.185, .09, 1.38, .04, accent);
  cyl(Surveillance, 0, -.14, 0, .32, .38, .25, plate);
  sph(Surveillance, 0, -.28, 0, .376, .32, .376, tint);
  cyl(Surveillance, 0, -.24, 0, .39, .39, .052, accent);
  cyl(Inspection, 0, -.15, 0, .39, .39, .3, under);
  cyl(Inspection, 0, -.30, 0, .395, .366, .104, accent);
  cyl(Inspection, 0, -.407, 0, .359, .344, .115, glass);
  cyl(Inspection, 0, -.477, 0, .384, .36, .053, bright);
  for (const kit of Object.values(kits))
    batchParts(kit);
  const colours = { SAR: 0xff7a22, Delivery: 0x398cff, Agricultural: 0x48ca82,
    Surveillance: 0xa884ff, Mapping: 0x22cef5, Inspection: 0xffc338 };
  function configure(category, payload, health) {
    for (const [key, kit] of Object.entries(kits))
      kit.visible = key === category;
    const color = colours[category] ?? colours.SAR;
    tip.color.set(color);
    accent.color.set(color);
    led.emissive.set(health < .5 ? 0xffac3d : 0x69dfff);
    rack.scale.setScalar(.94 + .22 * Math.min(1, payload / 12));
  }
  return { craft, props, lens, configure };
}

export function mountDrone(container, { params, categoryKey, data }) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { alpha:true, antialias:true, powerPreference:"low-power" });
  if (!context) throw new Error("WebGL 2 unavailable");
  const renderer = new T.WebGLRenderer({ canvas, context, alpha:true, antialias:true });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(18, 1, .1, 48);
  camera.position.z = 16;
  if (context.getExtension("EXT_color_buffer_float")) scene.environment = studioMap();
  scene.environmentRotation.y = -.28;
  const key = new T.DirectionalLight(0xeaf3ff, 3.1);
  const cool = new T.DirectionalLight(0x8bb6ff, 2.75);
  const edge = new T.DirectionalLight(0xffca9f, 2.4);
  const softbox = new T.PointLight(0xd6eaff, 32);
  const fill = new T.HemisphereLight(0xc4dbff, 0x636681, .85);
  key.position.set(-3, 6, 3);
  cool.position.set(3, 1, -3);
  edge.position.set(-4, 2, -5);
  softbox.position.set(-4, 2.5, 2);
  const {craft, props, lens, configure} = buildDrone();
  scene.add(craft, key, cool, edge, softbox, fill);

  Object.assign(canvas.style, {display:"block", width:"100%", height:"100%", touchAction:"pan-y"});
  canvas.setAttribute("aria-hidden", "true");
  container.appendChild(canvas);

  // Fit the full swept rotor discs so the framing is independent of blade phase.
  const bounds = [];
  for (const {rotor} of props) {
    for (let i=0; i<20; i++) {
      const p = rotor.position;
      bounds.push(new T.Vector3(p.x+1.49*cos(i*tau/20), p.y, p.z+1.49*sin(i*tau/20)));
    }
  }
  for (const side of [-1,1]) {
    bounds.push(new T.Vector3(side*2.37,-.8,1.68),
      new T.Vector3(side*.68,-1.13,-.71),new T.Vector3(side*.49,-.764,1.71));
  }
  const projected = new T.Vector3();
  function fit() {
    let left=Infinity, right=-Infinity, top=-Infinity, bottom=Infinity;
    for (const p of bounds) {
      projected.copy(p).applyQuaternion(craft.quaternion);
      const depth = camera.position.z - projected.z;
      const x = projected.x / depth, y = projected.y / depth;
      left = Math.min(left,x); right = Math.max(right,x);
      top = Math.max(top,y); bottom = Math.min(bottom,y);
    }
    const height = Math.max((right-left)/camera.aspect,top-bottom) * 1.075;
    camera.fov = 360 / PI * Math.atan(height / 2);
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = (left+right)/(height*camera.aspect);
    camera.projectionMatrix.elements[9] = (top+bottom)/height;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const controller = new AbortController();
  const listen = (el,type,fn) => el.addEventListener(type,fn,{signal:controller.signal});
  let running = false, lost = false, frameId = 0, previous = 0, seconds = 0;
  let turn = 0, elevation = 0, yaw = 0, pitch = .37, pointer = null;
  let wind = 0, load = 0, speed = 0, rpm = 0, angle = 1.83;
  let width = 0, height = 0;
  const animate = () => !reduce.matches && document.documentElement.dataset.motion !== "off";

  function wake() {
    if (!frameId && running && width && height && !lost && !document.hidden) frameId = requestAnimationFrame(draw);
  }
  function draw(now) {
    frameId = 0;
    const moving = animate();
    if (!running || !width || !height || document.hidden || lost) return;
    const elapsed = now - previous;
    // 30 fps in ambient motion, native refresh while dragging.
    if (moving && pointer === null && elapsed < 30) return wake();
    const dt = Math.min(.06, elapsed / 1000);
    previous = now;
    const response = moving ? 1 - Math.exp(-dt * (pointer === null ? 10 : 28)) : 1;
    const targetPitch = clamp(.37 + elevation + wind*.11 + load*.055, -.38, 1.16);
    yaw += (turn-yaw)*response;
    pitch += (targetPitch-pitch)*response;
    rpm += (speed-rpm)*response;
    if (moving) {
      seconds += dt;
      angle = (angle + dt * (3.4 + 4.1 * rpm)) % tau;
    } else {
      seconds = 0;
      angle = 1.83;
    }
    const tilt = .008*sin(seconds*1.1);
    craft.rotation.set(pitch + tilt, yaw - .60 + .048*sin(seconds*.57), -.066 - wind*.045 + tilt);
    craft.position.y = .038 * sin(seconds*1.8) * (.5 + rpm*.55);
    lens.rotation.y = .205 * cos(yaw);
    lens.rotation.x = .078 - .26*pitch;
    for (const {rotor, s, f} of props) {
      const phase = f < 0 ? 1 : (s > 0 ? -.76 : .07);
      rotor.rotation.y = s * f * (angle + phase) + .28;
    }
    softbox.position.x = -3.7 + .85 * sin(seconds*.69);
    fit();
    renderer.render(scene,camera);
    if (!container.dataset.ready) container.dataset.ready = "true";
    if (moving) wake();
  }
  function releaseResources() {
    const materials = new Set();
    scene.traverse(node => {
      node.geometry?.dispose();
      if (node.material) [node.material].flat().forEach(m => materials.add(m));
    });
    for (const material of materials) material.dispose();
    scene.environment?.dispose();
  }
  function resize() {
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.65, Math.sqrt(720000/(width*height)));
    renderer.setSize(Math.round(width*ratio), Math.round(height*ratio), false);
    camera.aspect = width / height;
    wake();
  }
  function settings({params = {}, categoryKey = 'SAR'}) {
    wind = clamp((params.headwind ?? 0) / 20, -1, 1);
    load = clamp((params.payload ?? 0) / 15, 0, 1);
    configure(categoryKey, params.payload ?? 0, params.soh ?? 1);
    wake();
  }
  function mission(result) {
    speed = result?.ok && Number.isFinite(result.v_star) ? clamp(result.v_star / 24,0,1.35) : 0;
    wake();
  }
  function appearance() {
    const light = document.documentElement.dataset.theme === "light";
    fill.intensity = light ? 1.86 : .85;
    cool.intensity = light ? 1.66 : 2.75;
    wake();
  }
  function reset() {
    turn = elevation = 0;
    // Take the shortest path home, even after several full turns.
    yaw = Math.atan2(sin(yaw),cos(yaw));
    wake();
  }

  listen(canvas,"pointerdown",event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = {id:event.pointerId, x:event.clientX, y:event.clientY, turn, elevation};
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
    wake();
  });
  listen(canvas,"pointermove",event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    turn = pointer.turn + (event.clientX - pointer.x) * tau / width;
    elevation = clamp(pointer.elevation - (event.clientY - pointer.y) * 1.9 / height, -.65, .81);
    wake();
  });
  listen(canvas,"lostpointercapture",event => {
    if (pointer?.id === event.pointerId) {
      pointer = null;
      canvas.style.removeProperty("cursor");
      wake();
    }
  });
  listen(container,"keydown",event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    switch(event.key) {
      case "ArrowLeft": turn -= PI/8; break;
      case "ArrowRight": turn += PI/8; break;
      case "ArrowUp": elevation = Math.min(.81, elevation + .14); break;
      case "ArrowDown": elevation = Math.max(-.65, elevation - .14); break;
      case "Home": reset(); break;
      default: return;
    }
    event.preventDefault();
    wake();
  });
  listen(window,"plannerchange",event => settings(event.detail));
  listen(window,"missionchange",event => mission(event.detail.data));
  listen(window,"drone-reset",reset);
  listen(window,"themechange",appearance);
  listen(window,"motionchange",wake);
  listen(reduce,"change",wake);
  listen(document,"visibilitychange",wake);
  listen(canvas,"webglcontextlost",event => {
    event.preventDefault();
    lost = true;
    // Detach the old context’s GPU resources before Three re-uploads them.
    releaseResources();
    delete container.dataset.ready;
  });
  listen(canvas,"webglcontextrestored",() => { lost = false; resize(); });
  const sizes = new ResizeObserver(resize);
  const viewport = new IntersectionObserver(([entry]) => { running = entry.isIntersecting; wake(); });
  sizes.observe(container);
  viewport.observe(container);
  settings({params,categoryKey});
  mission(data);
  appearance();
  resize();

  return () => {
    controller.abort();
    sizes.disconnect();
    viewport.disconnect();
    cancelAnimationFrame(frameId);
    releaseResources();
    renderer.dispose();
    canvas.remove();
    delete container.dataset.ready;
  };
}
