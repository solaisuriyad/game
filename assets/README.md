# assets/

Drop-in folder for optional 3D art.

## `character.glb` — your own Blender character

If a file named **`character.glb`** exists in this folder, the game loads it and
uses it as the player's body **instead of** the built-in low-poly figure. No code
change needed — just put the file here and reload.

```
assets/character.glb
```

If the file is missing, empty or broken, the game logs one warning and quietly
keeps the built-in figure. It cannot break the game.

Full Blender export instructions: **[../docs/CHARACTER_MODEL.md](../docs/CHARACTER_MODEL.md)**

## Quick start

1. In Blender: **File → Export → glTF 2.0 (.glb)** — format **glTF Binary (.glb)**.
2. Name your actions `idle`, `walk`, `run`, `jump`, `fly`, `roll`, `bend`
   (names like `Armature|Walk` or `walk_cycle` are matched too).
3. Save the result as `assets/character.glb`.
4. Reload the game with `?3d=1` and press **Ctrl+Shift+R**.

The model is automatically rescaled to the player's height (~33 game pixels) and
its feet are planted on the ground, so you can model at real-world scale (1.8 m)
and it will just fit.
