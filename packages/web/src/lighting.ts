// The three rooms the Finished look can show a piece in. room.ts sets
// each one out; the names are here so the toolbar can list them without
// loading the 3D view.

export type Lighting = "daylight" | "evening" | "workshop";

export const LIGHTINGS: { id: Lighting; label: string; tip: string }[] = [
  { id: "daylight", label: "Daylight", tip: "Soft light from a window to the side on a bright day" },
  { id: "evening", label: "Evening", tip: "A warm lamp beside the piece at night, about 2700 K" },
  { id: "workshop", label: "Workshop", tip: "Two bright tubes overhead, about 4000 K" },
];
