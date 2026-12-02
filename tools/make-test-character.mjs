// Builds a tiny but *valid* skinned + animated .glb in memory, used by
// test/character.mjs to prove the Blender/glTF character pipeline works
// (loader → scale normalisation → clip discovery → AnimationMixer → state switch).
//
// It is NOT a game asset — no real character ships with the repo. Run directly to
// write a copy you can drop in assets/character.glb for a visual sanity check:
//
//   node tools/make-test-character.mjs            → writes /tmp/test-character.glb
//   node tools/make-test-character.mjs out.glb    → writes out.glb

import { writeFile } from 'node:fs/promises';

// glTF component types
const FLOAT = 5126;
const USHORT = 5123;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

const HW = 0.35;  // half width
const HT = 1.8;   // total height (metres — the game rescales it)
const HD = 0.18;  // half depth
const MID = 0.9;  // joint split height

function boxGeometry() {
  const pos = [];
  const nrm = [];
  const idx = [];
  const x = HW, y = HT, z = HD;
  const faces = [
    // 4 corners, normal
    [[-x, 0, z], [x, 0, z], [x, y, z], [-x, y, z], [0, 0, 1]],
    [[x, 0, -z], [-x, 0, -z], [-x, y, -z], [x, y, -z], [0, 0, -1]],
    [[x, 0, z], [x, 0, -z], [x, y, -z], [x, y, z], [1, 0, 0]],
    [[-x, 0, -z], [-x, 0, z], [-x, y, z], [-x, y, -z], [-1, 0, 0]],
    [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], [0, 1, 0]],
    [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [0, -1, 0]]
  ];
  for (const [a, b, c, d, n] of faces) {
    const base = pos.length / 3;
    for (const v of [a, b, c, d]) { pos.push(...v); nrm.push(...n); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { pos, nrm, idx };
}

function quatZ(angle) {
  return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
}
function quatX(angle) {
  return [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];
}

export function buildTestCharacterGLB() {
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let offset = 0;

  const pad = () => {
    while (offset % 4 !== 0) { chunks.push(Buffer.alloc(1)); offset++; }
  };

  function addView(buffer, target) {
    pad();
    const i = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buffer.length, ...(target ? { target } : {}) });
    chunks.push(buffer);
    offset += buffer.length;
    return i;
  }

  function addAccessor(view, componentType, count, type, extra = {}) {
    const i = accessors.length;
    accessors.push({ bufferView: view, componentType, count, type, ...extra });
    return i;
  }

  // ---- geometry ----
  const { pos, nrm, idx } = boxGeometry();
  const vertCount = pos.length / 3;

  const posArr = new Float32Array(pos);
  const posView = addView(Buffer.from(posArr.buffer.slice(0)), ARRAY_BUFFER);
  const posAcc = addAccessor(posView, FLOAT, vertCount, 'VEC3', {
    min: [-HW, 0, -HD],
    max: [HW, HT, HD]
  });

  const nrmArr = new Float32Array(nrm);
  const nrmView = addView(Buffer.from(nrmArr.buffer.slice(0)), ARRAY_BUFFER);
  const nrmAcc = addAccessor(nrmView, FLOAT, vertCount, 'VEC3');

  // ---- skin weights: lower half → bone 0, upper half → bone 1 ----
  const joints = new Uint16Array(vertCount * 4);
  const weights = new Float32Array(vertCount * 4);
  for (let v = 0; v < vertCount; v++) {
    const y = pos[v * 3 + 1];
    const bone = y < MID ? 0 : 1;
    joints[v * 4] = bone;
    weights[v * 4] = 1;
  }
  const jView = addView(Buffer.from(joints.buffer.slice(0)), ARRAY_BUFFER);
  const jAcc = addAccessor(jView, USHORT, vertCount, 'VEC4');
  const wView = addView(Buffer.from(weights.buffer.slice(0)), ARRAY_BUFFER);
  const wAcc = addAccessor(wView, FLOAT, vertCount, 'VEC4');

  const idxArr = new Uint16Array(idx);
  const iView = addView(Buffer.from(idxArr.buffer.slice(0)), ELEMENT_ARRAY_BUFFER);
  const iAcc = addAccessor(iView, USHORT, idx.length, 'SCALAR');

  // ---- inverse bind matrices (bone0 at origin, bone1 at y=MID) ----
  const ibm = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,          // bone 0 = identity
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -MID, 0, 1       // bone 1 = translate(0,-MID,0)
  ]);
  const ibmView = addView(Buffer.from(ibm.buffer.slice(0)));
  const ibmAcc = addAccessor(ibmView, FLOAT, 2, 'MAT4');

  // ---- animations: Blender-style action names on the upper bone ----
  // duration, and a function of t → quaternion
  const ACTIONS = [
    ['Armature|Idle', 2.0, (t) => quatZ(Math.sin(t * Math.PI * 2) * 0.04)],
    ['Armature|Walk', 1.0, (t) => quatZ(Math.sin(t * Math.PI * 4) * 0.25)],
    ['Armature|Run', 0.6, (t) => quatZ(Math.sin(t * Math.PI * 4) * 0.5)],
    ['Armature|Jump', 0.8, (t) => quatX(-0.4 * Math.sin(t * Math.PI))],
    ['Armature|Fly', 1.4, (t) => quatX(Math.PI / 2 + Math.sin(t * Math.PI * 2) * 0.08)],
    ['Armature|Roll', 0.45, (t) => quatZ(t * Math.PI * 2)],
    ['Armature|Bend', 1.0, () => quatZ(0.55)]
  ];

  const animations = ACTIONS.map(([name, duration, fn]) => {
    const STEPS = 5;
    const times = new Float32Array(STEPS);
    const quats = new Float32Array(STEPS * 4);
    for (let s = 0; s < STEPS; s++) {
      const t = (s / (STEPS - 1)) * duration;
      times[s] = t;
      quats.set(fn(s / (STEPS - 1)), s * 4);
    }
    const tView = addView(Buffer.from(times.buffer.slice(0)));
    const tAcc = addAccessor(tView, FLOAT, STEPS, 'SCALAR', { min: [0], max: [duration] });
    const qView = addView(Buffer.from(quats.buffer.slice(0)));
    const qAcc = addAccessor(qView, FLOAT, STEPS, 'VEC4');

    return {
      name,
      samplers: [{ input: tAcc, output: qAcc, interpolation: 'LINEAR' }],
      // node 2 = "Chest"
      channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }]
    };
  });

  const bin = Buffer.concat(chunks);

  const gltf = {
    asset: { version: '2.0', generator: 'verdant-hollow test character' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Character', children: [1, 3] },
      { name: 'Hips', children: [2], translation: [0, 0, 0] },
      { name: 'Chest', translation: [0, MID, 0] },
      { name: 'Body', mesh: 0, skin: 0 }
    ],
    meshes: [{
      name: 'CharacterMesh',
      primitives: [{
        attributes: { POSITION: posAcc, NORMAL: nrmAcc, JOINTS_0: jAcc, WEIGHTS_0: wAcc },
        indices: iAcc,
        material: 0
      }]
    }],
    materials: [{
      name: 'Cloth',
      pbrMetallicRoughness: { baseColorFactor: [0.48, 0.42, 0.29, 1], metallicFactor: 0, roughnessFactor: 0.9 }
    }],
    skins: [{ name: 'Rig', joints: [1, 2], inverseBindMatrices: ibmAcc, skeleton: 1 }],
    animations,
    buffers: [{ byteLength: bin.length }],
    bufferViews,
    accessors
  };

  // ---- GLB container ----
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  if (json.length % 4 !== 0) {
    json = Buffer.concat([json, Buffer.alloc(4 - (json.length % 4), 0x20)]);
  }
  let binPad = bin;
  if (binPad.length % 4 !== 0) {
    binPad = Buffer.concat([binPad, Buffer.alloc(4 - (binPad.length % 4), 0)]);
  }

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);            // 'glTF'
  header.writeUInt32LE(2, 4);                     // version
  header.writeUInt32LE(12 + 8 + json.length + 8 + binPad.length, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);        // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binPad.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);         // 'BIN'

  return Buffer.concat([header, jsonHeader, json, binHeader, binPad]);
}

// run directly → write the file
if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] || '/tmp/test-character.glb';
  const glb = buildTestCharacterGLB();
  await writeFile(out, glb);
  console.log(`wrote ${out} (${glb.length} bytes)`);
}
