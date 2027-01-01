// The page the server photographs to make a picture of the open design:
// just the 3D view, filling the window, in the look, lighting and camera
// view the address asks for. With preview=<id> it draws the design with
// that preview's change made, without making it. With compare it stands
// the colour variations or the named versions side by side. It marks the page ready
// once the design has arrived and a few frames have drawn, so the shot
// isn't taken half-built.

import { useEffect, useMemo, useRef } from "react";
import { applyOps, derive, variationsOf } from "@woodchuck/core";
import { useServer } from "./api";
import { NOW, useNamedVersions, versionEntries } from "./namedVersions";
import { makeRow } from "./row";
import { LIGHTINGS, type Lighting } from "./components/Lights";
import { Viewport, type CameraView, type Look, type ViewportApi } from "./components/Viewport";

const VIEWS: CameraView[] = ["iso", "front", "top", "left", "right", "back"];
const noop = () => {};
const NONE: never[] = [];

export function RenderOnly({ params }: { params: URLSearchParams }) {
  const { state } = useServer("render");
  const api = useRef<ViewportApi | null>(null);
  const look: Look = params.get("look") === "plain" ? "plain" : "finished";
  const lighting = (LIGHTINGS.find((l) => l.id === params.get("lighting"))?.id ?? "daylight") as Lighting;
  const view = (VIEWS.find((v) => v === params.get("view")) ?? "iso") as CameraView;

  const compare = params.get("compare");
  const versions = useNamedVersions(state?.project.slug, state?.milestones ?? NONE, compare === "versions");
  // The named versions come after the design does.
  const drawable = state !== null && (compare !== "versions" || !versions.loading);

  useEffect(() => {
    if (!drawable) return;
    let frames = 0;
    let raf = 0;
    const tick = () => {
      if (++frames < 6) raf = requestAnimationFrame(tick);
      else
        setTimeout(() => {
          // A computer with no graphics card takes longer, so it settles for as long as a chat will wait.
          api.current?.settle(8000);
          document.body.dataset.ready = "1";
        }, 600);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [drawable]);

  // A preview's change, worked out on a copy of the design.
  const previewId = params.get("preview");
  const shown = useMemo(() => {
    if (!state) return null;
    const item = previewId ? state.chat.find((c) => c.kind === "preview" && c.id === previewId) : undefined;
    if (item?.kind !== "preview") return { design: state.design, derived: state.derived };
    try {
      const design = applyOps(state.design, item.ops);
      return { design, derived: derive(design) };
    } catch {
      return { design: state.design, derived: state.derived };
    }
  }, [state, previewId]);

  const row = useMemo(() => {
    if (!compare || !shown) return null;
    if (compare === "versions") return makeRow("render", versionEntries(state!.milestones, versions.loaded, shown, previewId ? null : state!.milestone_now), NOW, state!.spacing_mm);
    const { parts, joints, hardware } = shown.derived;
    const all = variationsOf(shown.design);
    return makeRow("render", all.map((v) => ({ key: v.name, name: v.name, parts, joints, hardware, design: { materials: shown.design.materials, finishes: v.finishes } })), all.find((v) => v.on)?.name ?? "", state!.spacing_mm);
  }, [compare, shown, versions, state?.spacing_mm]);

  // The camera frames what's there when the view opens, so the whole row has to be.
  if (!state || !shown || !drawable) return null;
  return (
    <div className="render-only">
      <Viewport
        parts={shown.derived.parts}
        joints={shown.derived.joints}
        hardware={shown.derived.hardware}
        row={row}
        selection={[]}
        highlight={[]}
        view={view}
        xray={false}
        fitKey={`render:${view}`}
        mode="pick"
        pins={[]}
        apiRef={api}
        onSelect={noop}
        onPin={noop}
        design={shown.design}
        look={look}
        lighting={lighting}
        stands={state.stands}
        faceMode={false}
        faces={[]}
        onFaces={noop}
      />
    </div>
  );
}
