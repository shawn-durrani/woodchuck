# Taking a design into Blender

Woodchuck saves the open design as one file for Blender, so you can light
and render the piece in a room you build there. Blender is free, from
[blender.org](https://www.blender.org). The file is a GLB, which most other
3D programs read too.

## Get the file

1. In Woodchuck, open the drawers and doors you want open.
2. Open the Share menu and choose Blender file.
3. In Blender, choose File, Import, glTF 2.0, and pick the file.

Under Mesh in Blender's import options, tick Merge Vertices if you plan to
soften the edges. From another chat, `woodchuck_blender` gives the same
file, as [MCP.md](MCP.md) says.

## What's in it

Everything is at true size. The front faces Blender's front view, and the
floor is at zero.

| In the piece | In Blender |
|---|---|
| A part | An object under its own name, with its size, material and grain direction as custom properties |
| Its broad faces, cut edges and end grain | A material each, such as `Shelf: face` and `Shelf: edge` |
| A finish | The material's colour and roughness |
| A fade | A small picture of its colours, on the second UV map |
| A drawer or a door | An empty that moves everything on it |
| A prop, such as a TV | An object with one plain material. Its `maker`, `model` and `source_url`, the page its size came from, are custom properties when it has them |
| Hardware with a model | An object with one metal material |

Only solid timber has end grain. Plywood shows its plies on every edge, so
all its edges share one material. A part with different finishes on
different faces has a material for each.

## Put real timber on it

The file has flat colours and no photos of wood. `UVMap`, the first UV map,
is laid out for adding them:

- On a face, U runs along the grain and V across it.
- On an edge, U runs along the edge and V through the thickness, so the
  plies of an edge photo line up.
- On a bevel, V still measures the thickness, so the plies spread out down
  the slope as they do in real plywood.
- One unit is one metre. A photo that shows 600 mm of timber needs a
  scale of 1 ÷ 0.6 in a Mapping node.

To keep a finish, multiply the photo by the material's own colour. Use a
photo of pale, bare timber, because the colour already has the timber's own
in it.

## Move a drawer or a door

Pick the empty, such as `Top drawer (opens)`. Its `opens` property says how
far it goes from shut and which way. A door turns about its hinge. Blender
imports turns as quaternions, so change its rotation mode to `XYZ Euler` to
type an angle.

## What isn't in it

- The room, the lights and the camera. You build those in Blender.
- The joints inside the wood. A housing or a mortise doesn't show, even on
  an open drawer, as in Woodchuck's own 3D view.
- The grain Woodchuck draws in its Finished look.
