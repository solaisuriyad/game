# Blender character model (optional)

Verdant Hollow can use a character you make in Blender instead of its built-in
low-poly figure. This is **optional** — the game ships working, and a missing or
broken model falls back to the built-in figure without errors.

---

## 1. Where the file goes

Export from Blender and save it here:

```
assets/character.glb
```

That is the only file the game looks for. Put it there, reload, done. There is no
menu setting and no code to change.

> The game checks the file once when 3D mode starts. After changing the model,
> hard-refresh the page (**Ctrl+Shift+R**) so the browser does not use a cached copy.

---

## 2. Blender export settings

**File → Export → glTF 2.0 (.glb)**

| Setting | Value | Why |
|---|---|---|
| Format | **glTF Binary (.glb)** | one file, includes mesh + rig + animation |
| Include → Limit to | Visible Objects | avoids exporting stray hidden objects |
| Transform → +Y Up | **on** (default) | Three.js uses Y-up |
| Transform → Apply Modifiers | on | so the exported mesh matches what you see |
| Data → Armature → Skin | **on** | required for a rigged character |
| Data → Animation | **on**, with **Animation Mode: Actions** | exports every action as a clip |
| Data → Animation → Sampling | on (default) | safest for constraints/IK |
| Geometry → Compression | **off** (no Draco) | keeps the loader dependency-free |

If you tick **Draco mesh compression** the model will not load — this build of the
game deliberately has no Draco decoder so it stays dependency-free.

---

## 3. Animation names (this is the important part)

The game picks an action by **matching words in the clip name**, case-insensitive.
So `Walk`, `walk_cycle`, `Armature|Walk` and `WALK` all work.

Name your actions to match these game states:

| Game state | When it plays | Clip names that match |
|---|---|---|
| `idle` | standing still | `idle`, `breath`, `stand`, `rest` |
| `walk` | moving normally | `walk` |
| `run` | moving while sprinting | `run`, `jog`, `sprint` |
| `jump` | in the air from a jump | `jump`, `leap` |
| `fly` | flying (the X key) | `fly`, `glide`, `swim`, `float` |
| `roll` | dodge roll (Sprint + Space) | `roll`, `dodge`, `tuck` |
| `bend` | crouching / bending (Shift or C) | `bend`, `crouch`, `sneak`, `duck`, `kneel` |

**You do not need all seven.** Missing actions fall back automatically:

- `run` → `walk` → `idle`
- `jump`, `fly`, `roll`, `bend` → `idle`

So a model with only `idle` + `walk` already works and looks good.

`jump` and `roll` play **once** and hold their last frame; everything else loops.

### If you do *not* supply `fly` / `roll` / `bend`

The game keeps its own procedural body poses for those states (lying horizontal
while flying, tumbling while rolling, crouching while bending). As soon as you add
a matching action, the game stops doing that and lets **your** animation do the
work — so your clip should include the full pose, not just a limb.

---

## 4. Scale, position and facing

You do **not** need to match the game's scale.

- Model at real-world size (a human is ~1.8 m tall). The exporter writes metres.
- On load the game measures the model's bounding box, rescales it so it is
  **~33 game pixels tall** (the same height as the built-in figure), centres it on
  X/Z and drops its **feet to y = 0**.
- So: build with the feet at the origin plane and it will just fit.

**Facing:** the character should face **-Z** in Blender (Blender's default "front"
view), which is what the exporter and Three.js expect. If your character ends up
running backwards in game, open `src/world/CharacterModel.js` and change:

```js
export const FACING_FIX = 0;        // → Math.PI
```

---

## 5. Performance budget

The player model is drawn every frame at close range, so keep it lean:

| | Target | Notes |
|---|---|---|
| Triangles | **under ~8,000** | the built-in figure is under 400 |
| Bones | **under ~40** | the whole rig is skinned every frame |
| Materials | **1–3** | each one is a separate GPU draw call |
| Textures | 1 × 1024² or smaller | compress to JPEG/PNG inside the GLB |
| Animations | keep clip count low | unused clips still cost memory |

A 50,000-triangle model will still load, but it will hurt frame rate on the phones
and laptops this game targets.

---

## 6. Checking it worked

1. Start the server: `node server.js`
2. Open `http://localhost:3000/?3d=1`
3. Press **Ctrl+Shift+R**
4. Open the browser console (**F12**). You should see:

```
[character] loaded assets/character.glb | clips: Armature|Idle, Armature|Walk, ...
```

If instead you see:

```
[character] could not load assets/character.glb - ...
```

the game is still running fine on the built-in figure — the message says why the
model was rejected (usually a missing file, Draco compression, or a bad path).

---

## 7. How it is wired (for reference)

| File | Role |
|---|---|
| `assets/character.glb` | your model — the only thing you add |
| `src/world/CharacterModel.js` | loads it, normalises scale, maps clips, drives the mixer |
| `src/world/World3DRenderer.js` | swaps it in for the player, keeps the ground shadow and flight pose |
| `vendor/loaders/GLTFLoader.js` | Three.js r160 glTF loader (vendored, no npm needed) |
| `vendor/utils/BufferGeometryUtils.js` | loader helper (vendored) |
| `test/character.mjs` | headless test with a generated rigged GLB |
| `tools/make-test-character.mjs` | builds that test GLB |

Headless test:

```bash
node test/character.mjs
```
