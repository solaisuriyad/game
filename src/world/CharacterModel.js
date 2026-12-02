// Optional Blender / glTF player character support.
//
// The game ships with a procedurally-built low-poly figure (src/world/Figure3D.js).
// If a rigged + animated .glb exists at assets/character.glb it is loaded instead,
// and its Blender actions are driven by the player's movement state.
//
// NOTHING HERE IS REQUIRED. If the file is missing, empty or broken we log one
// warning and the procedural figure is used exactly as before — the game can
// never break because of a bad export.
//
// Blender export notes (see docs/CHARACTER_MODEL.md):
//   - File > Export > glTF 2.0 (.glb), format "glTF Binary (.glb)"
//   - +Y up, scale 1.0, apply modifiers
//   - give the actions the names idle / walk / run / jump / fly / roll / bend
//   - keep the character facing -Z (Blender's default "front") so it faces the
//     camera correctly; if it ends up backwards set FACING_FIX to Math.PI below.

import * as THREE from '../../vendor/three.module.js';
import { GLTFLoader } from '../../vendor/loaders/GLTFLoader.js';

// where the game looks for the model (relative to the web root)
export const CHARACTER_URL = 'assets/character.glb';

// model height in world pixels — matches the built-in low-poly figure (~33px)
export const CHARACTER_HEIGHT = 33;

// rotate the whole model if it faces the wrong way (0 or Math.PI)
export const FACING_FIX = 0;

// Blender action name → game state. Matching is case-insensitive and just looks
// for the word inside the clip name, so "Armature|Walk", "walk_cycle" and
// "WALK" all match the walk state.
const CLIP_WORDS = {
  idle: ['idle', 'breath', 'stand', 'rest'],
  walk: ['walk'],
  run: ['run', 'jog', 'sprint'],
  jump: ['jump', 'leap'],
  fly: ['fly', 'glide', 'swim', 'float'],
  roll: ['roll', 'dodge', 'tuck'],
  bend: ['bend', 'crouch', 'sneak', 'duck', 'kneel']
};

// when an action is missing, fall back to something sensible
const CLIP_FALLBACK = {
  run: 'walk',
  walk: 'idle',
  jump: 'idle',
  fly: 'idle',
  roll: 'idle',
  bend: 'idle',
  idle: null
};

// these play once instead of looping
const ONCE = { jump: true, roll: true };

const FADE = 0.18; // seconds of crossfade between actions

function pickClip(clips, state) {
  const words = CLIP_WORDS[state] || [state];
  for (const w of words) {
    for (const clip of clips) {
      const name = (clip.name || '').toLowerCase();
      if (name.includes(w)) return clip;
    }
  }
  return null;
}

export class CharacterModel {
  constructor(gltf, opts = {}) {
    this.targetHeight = opts.targetHeight || CHARACTER_HEIGHT;

    // outer group the renderer moves/rotates, same contract as the low-poly figure
    this.root = new THREE.Group();
    this.root.name = 'playerModel';

    // the glTF scene itself, scaled/centred so feet sit on y=0
    this.scene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!this.scene) throw new Error('glTF contains no scene');

    this.root.add(this.scene);

    // ---- face the right way, then normalise size ----
    this.scene.rotation.y = opts.facingFix != null ? opts.facingFix : FACING_FIX;
    this.scene.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(this.scene);
    const size = box.getSize(new THREE.Vector3());
    if (size.y > 1e-6) {
      this.scene.scale.setScalar(this.targetHeight / size.y);
    }

    // re-measure after scaling and plant the feet at y=0, centred on x/z
    this.scene.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(this.scene);
    const mid = box2.getCenter(new THREE.Vector3());
    this.scene.position.x -= mid.x;
    this.scene.position.z -= mid.z;
    this.scene.position.y -= box2.min.y;

    // ---- materials / culling ----
    this.scene.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      // skinned bounds are computed from the bind pose and can cull the model
      // mid-animation, so keep it always drawn (there is only ever one player)
      o.frustumCulled = false;
      if (o.material && o.material.map) o.material.map.anisotropy = 1;
    });

    // ---- animations ----
    this.clips = gltf.animations || [];
    this.actions = new Map();
    this.current = null;
    this.state = null;
    this.mixer = null;

    if (this.clips.length) {
      this.mixer = new THREE.AnimationMixer(this.scene);
      for (const state of Object.keys(CLIP_WORDS)) {
        const clip = pickClip(this.clips, state);
        if (!clip) continue;
        const action = this.mixer.clipAction(clip);
        if (ONCE[state]) {
          action.loop = THREE.LoopOnce;
          action.clampWhenFinished = true;
        } else {
          action.loop = THREE.LoopRepeat;
        }
        this.actions.set(state, action);
      }
      this.play('idle', 0);
    }
  }

  // does the model actually have an animation for this state?
  hasClip(state) {
    return this.actions.has(state);
  }

  // switch to a state's action (crossfading). Falls back to idle/walk when the
  // exporter did not include that action.
  play(state, fade = FADE) {
    if (!this.mixer || state === this.state) return;
    let action = this.actions.get(state);
    if (!action) {
      const fb = CLIP_FALLBACK[state];
      if (fb) return this.play(fb, fade);
      return;
    }
    this.state = state;

    const prev = this.current;
    if (prev === action) return;

    action.reset();
    action.enabled = true;
    action.setEffectiveTimeScale(1);
    action.setEffectiveWeight(1);
    if (prev && fade > 0) {
      action.crossFadeFrom(prev, fade, false);
      action.play();
    } else {
      if (prev) prev.stop();
      action.play();
    }
    this.current = action;
  }

  update(dt) {
    if (this.mixer) this.mixer.update(dt);
  }

  dispose() {
    if (this.mixer) this.mixer.stopAllAction();
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
            if (m[k]) m[k].dispose();
          }
          m.dispose();
        }
      }
    });
  }
}

// Load assets/character.glb. Resolves to a CharacterModel, or null when the file
// is not there / fails to parse (the caller then keeps the procedural figure).
export async function loadCharacterModel(url = CHARACTER_URL, opts = {}) {
  try {
    // cheap existence check so a missing model is silent instead of an error
    if (typeof fetch === 'function') {
      try {
        const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        if (!head.ok) return null;
      } catch (e) {
        // some environments (file://) reject HEAD — let the loader try anyway
        if (typeof window === 'undefined') return null;
      }
    }

    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
    const model = new CharacterModel(gltf, opts);
    console.log('[character] loaded', url, '| clips:', model.clips.map((c) => c.name).join(', ') || '(none)');
    return model;
  } catch (e) {
    console.warn('[character] could not load', url, '-', e && e.message ? e.message : e);
    return null;
  }
}
