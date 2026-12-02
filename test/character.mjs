// Headless test for the optional Blender / .glb player character.
//
// Proves the whole pipeline with a real (generated) skinned GLB:
//   HTTP fetch → GLTFLoader → CharacterModel (scale/feet normalisation)
//   → clip discovery with Blender "Armature|Walk" names → AnimationMixer
//   → state switching → World3DRenderer swap-in
// and that a missing / corrupt file falls back without throwing.

import http from 'node:http';
import { buildTestCharacterGLB } from '../tools/make-test-character.mjs';

// ---- fake DOM so the renderer modules can be imported headlessly ----
const gradient = { addColorStop() {} };
function fakeCtx() {
  return new Proxy({}, {
    get(t, k) {
      if (k === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray((w || 1) * (h || 1) * 4), width: w || 1, height: h || 1 });
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => gradient;
      if (k === 'measureText') return () => ({ width: 10 });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}
function fakeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), children: [], style: {}, _html: '', value: '',
    width: 0, height: 0, className: '', dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    appendChild(c) { el.children.push(c); return c; },
    addEventListener() {}, removeEventListener() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
    getContext() { return fakeCtx(); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
    setAttribute() {}
  };
  Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = v; } });
  return el;
}
const canvas = fakeEl('canvas');
canvas.width = 800; canvas.height = 600;
globalThis.window = { innerWidth: 800, innerHeight: 600, addEventListener() {}, removeEventListener() {}, location: { search: '' } };
globalThis.document = {
  body: { appendChild() {} },
  getElementById(id) { return id === 'game' ? canvas : fakeEl('div'); },
  createElement(tag) { return fakeEl(tag); },
  addEventListener() {}
};
globalThis.localStorage = { _m: {}, setItem(k, v) { this._m[k] = String(v); }, getItem(k) { return this._m[k] ?? null; } };
globalThis.requestAnimationFrame = () => {};
// Node has no ProgressEvent; three's FileLoader fires one while downloading.
if (typeof globalThis.ProgressEvent === 'undefined') {
  globalThis.ProgressEvent = class ProgressEvent extends Event {
    constructor(type, init = {}) {
      super(type);
      this.lengthComputable = !!init.lengthComputable;
      this.loaded = init.loaded || 0;
      this.total = init.total || 0;
    }
  };
}

// ---- serve the generated GLB over HTTP (three's FileLoader needs a URL) ----
const GLB = buildTestCharacterGLB();
let mode = 'ok';
const server = http.createServer((req, res) => {
  if (mode === 'corrupt') {
    res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
    return res.end(Buffer.from('this is definitely not a glb'));
  }
  if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': GLB.length }); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': GLB.length });
  res.end(GLB);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const URL_OK = `http://127.0.0.1:${PORT}/character.glb`;

const THREE = await import('../vendor/three.module.js');
const { loadCharacterModel, CharacterModel, CHARACTER_HEIGHT } = await import('../src/world/CharacterModel.js');

function near(a, b, tol) { return Math.abs(a - b) <= tol; }

// =====================================================================
// 1. load a valid model
// =====================================================================
const model = await loadCharacterModel(URL_OK);
if (!model) throw new Error('FAILED to load a valid GLB');
console.log('loaded GLB — clips:', model.clips.length);

const STATES = ['idle', 'walk', 'run', 'jump', 'fly', 'roll', 'bend'];
for (const s of STATES) {
  if (!model.hasClip(s)) throw new Error(`clip not mapped for state "${s}" (Blender names like "Armature|Walk" should still match)`);
}
console.log('all 7 Blender actions mapped from names like "Armature|Walk":', STATES.join(', '));

// is it actually a skinned mesh (i.e. a real rigged Blender export path)?
let skinned = 0;
model.root.traverse((o) => { if (o.isSkinnedMesh) skinned++; });
if (skinned < 1) throw new Error('expected a SkinnedMesh');
console.log('skinned meshes:', skinned, '| bones:', model.clips.length ? 'bound' : 'none');

// =====================================================================
// 2. scale + feet normalisation
// =====================================================================
const box = new THREE.Box3().setFromObject(model.root);
const size = box.getSize(new THREE.Vector3());
console.log(`normalised height: ${size.y.toFixed(2)}px (target ${CHARACTER_HEIGHT}) | feet at y=${box.min.y.toFixed(3)}`);
console.log(`centred on x/z: ${box.getCenter(new THREE.Vector3()).x.toFixed(3)}, ${box.getCenter(new THREE.Vector3()).z.toFixed(3)}`);
if (!near(size.y, CHARACTER_HEIGHT, 0.6)) throw new Error(`height not normalised: ${size.y} vs ${CHARACTER_HEIGHT}`);
if (!near(box.min.y, 0, 0.05)) throw new Error(`feet not on the ground: ${box.min.y}`);
if (!near(box.getCenter(new THREE.Vector3()).x, 0, 0.05)) throw new Error('not centred on x');

// =====================================================================
// 3. the mixer actually animates, and states switch
// =====================================================================
model.play('idle');
for (let i = 0; i < 10; i++) model.update(1 / 60);
if (!model.current) throw new Error('no action is playing');
const idleTime = model.current.time;

model.play('walk');
for (let i = 0; i < 10; i++) model.update(1 / 60);
if (model.state !== 'walk') throw new Error('state did not switch to walk');
if (model.current.time <= 0) throw new Error('walk action time did not advance');
console.log(`state switch ok — idle t=${idleTime.toFixed(3)}s, walk t=${model.current.time.toFixed(3)}s, crossfade ${model.current.getEffectiveWeight().toFixed(2)}`);

// every state must be reachable without throwing
for (const s of STATES) {
  model.play(s);
  model.update(1 / 60);
  if (model.state !== s) throw new Error(`play("${s}") left state at "${model.state}"`);
}
console.log('every state plays and stays selected');

// an unknown state must be ignored (keep the last valid action), not throw
const beforeUnknown = model.state;
model.play('dance');
model.update(1 / 60);
if (model.state !== beforeUnknown) throw new Error(`unknown state changed the action to "${model.state}"`);
console.log('unknown state ignored gracefully, still playing "' + model.state + '"');

// =====================================================================
// 4. missing file → null (procedural figure stays)
// =====================================================================
globalThis.window = { ...globalThis.window };
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: false, status: 404 });
const missing = await loadCharacterModel('assets/character.glb');
globalThis.fetch = originalFetch;
if (missing !== null) throw new Error('a missing model should resolve to null, not ' + missing);
console.log('missing model → null (game keeps the low-poly figure)');

// =====================================================================
// 5. corrupt file → null, no throw
// =====================================================================
mode = 'corrupt';
const bad = await loadCharacterModel(URL_OK);
if (bad !== null) throw new Error('a corrupt model should resolve to null');
console.log('corrupt model → null, no exception');
mode = 'ok';

// =====================================================================
// 6. World3DRenderer swaps the model in for the player
// =====================================================================
const { World3DRenderer } = await import('../src/world/World3DRenderer.js');
const { default: _ } = await import('../src/main.js');
const game = window.game;
game.npcCount = 30;
game.newGame({ name: 'T', gender: 'm', skinTone: '#e8c39a', hairColor: '#4a3624', clothColor: '#7a6a4a', hairStyle: 0 });

const r3 = new World3DRenderer(game);
if (r3.playerModel !== null) throw new Error('playerModel should start null');
r3._modelTried = true; // stop it trying to fetch the real asset in the test

// without a model: procedural figure, with its walk/idle limb functions
r3.sync();
const without = r3._meshCache.get('player');
if (!without) throw new Error('player entry missing from mesh cache');
if (!without.group.userData.walk) throw new Error('procedural figure should expose walk()');
console.log('no model → procedural figure (walk/idle swing present):', !!without.group.userData.walk);

// with a model: the model root replaces it, procedural swing is switched off
const fresh = await loadCharacterModel(URL_OK);
r3.playerModel = fresh;
r3._meshCache.delete('player');
r3.sync();
const withM = r3._meshCache.get('player');
if (!withM) throw new Error('player entry missing after model swap');
const pose = withM.group.userData.pose;
let foundModel = false;
pose.traverse((o) => { if (o === fresh.root) foundModel = true; });
if (!foundModel) throw new Error('loaded model was not attached to the player pose group');
if (withM.group.userData.walk) throw new Error('procedural limb swing should be off when a model is used');
if (!withM.group.userData.shadow) throw new Error('ground shadow must survive the model swap');
console.log('model swap ok — attached to pose group, procedural swing off, shadow kept');

// driving the state machine from real player flags
game.player.moving = true;
game.player.sprinting = true;
r3._frameDt = 1 / 60;
r3._drivePlayerAnim(game.player, 1 / 60);
if (fresh.state !== 'run') throw new Error('sprinting player should drive the "run" action, got ' + fresh.state);
game.player.sprinting = false;
r3._drivePlayerAnim(game.player, 1 / 60);
if (fresh.state !== 'walk') throw new Error('moving player should drive "walk", got ' + fresh.state);
game.player.moving = false;
r3._drivePlayerAnim(game.player, 1 / 60);
if (fresh.state !== 'idle') throw new Error('still player should drive "idle", got ' + fresh.state);
console.log('player flags drive actions: sprint→run, move→walk, still→idle');

server.close();
console.log('CHARACTER MODEL TESTS PASSED');
