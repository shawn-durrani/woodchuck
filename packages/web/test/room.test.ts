import { describe, expect, it } from "vitest";
import type { Box, Vec3 } from "@woodchuck/core";
import { bounceFrom, litAt, pointOn, pointStrength, roomFor, spreadPair } from "../src/room";
import { LIGHTINGS } from "../src/lighting";

const cabinet: Box = { min: [0, 0, 0], max: [900, 700, 400] };
const row: Box = { min: [0, 0, 0], max: [6000, 700, 400] };
const inside = (p: Vec3, a: Box) => p.every((v, i) => v >= a.min[i]! - 30 && v <= a.max[i]! + 30);

describe("the rooms the Finished look stands a piece in", () => {
  for (const { id } of LIGHTINGS) {
    it(`holds the whole piece and every light in ${id}`, () => {
      for (const piece of [cabinet, row, { min: [-50, -20, -900], max: [2500, 3100, 3000] } as Box]) {
        for (const away of [false, true]) {
          const room = roomFor(id, piece, away);
          expect(inside(piece.min, room) && inside(piece.max, room)).toBe(true);
          expect(room.min[1]).toBe(Math.min(0, piece.min[1]));
          for (const l of room.lights) for (const [a, b] of [[0, 0], [1, 1], [0.5, 0.5]] as const) expect(inside(pointOn(l, a, b), room)).toBe(true);
        }
      }
    });

    it(`lights the faces you look at to about full strength in ${id}, whatever the size`, () => {
      for (const piece of [cabinet, row, { min: [0, 0, 0], max: [300, 200, 200] } as Box]) {
        const room = roomFor(id, piece);
        const front = litAt(room, [room.centre[0], room.centre[1], piece.max[2]], [0, 0, 1]);
        const top = litAt(room, [room.centre[0], piece.max[1], room.centre[2]], [0, 1, 0]);
        expect(Math.max(front, top)).toBeGreaterThan(0.6);
        expect(Math.max(front, top)).toBeLessThan(1.5);
      }
    });

    it(`lights each piece of a row about the same in ${id}`, () => {
      const room = roomFor(id, row);
      const at = [600, 2200, 3800, 5400].map((x) => litAt(room, [x, 700, 200], [0, 1, 0]));
      expect(Math.max(...at) / Math.min(...at)).toBeLessThan(1.25);
    });

    it(`lights the back as it would the front in ${id}`, () => {
      const a = roomFor(id, cabinet);
      const b = roomFor(id, cabinet, true);
      expect(litAt(b, [450, 350, 0], [0, 0, -1])).toBeCloseTo(litAt(a, [450, 350, 400], [0, 0, 1]), 6);
    });
  }

  for (const { id } of LIGHTINGS) {
    it(`lights every side of a piece free in the room in ${id}, and holds still as you walk round it`, () => {
      for (const piece of [cabinet, row, { min: [0, 0, 0], max: [2400, 750, 1100] }, { min: [-50, -20, -900], max: [2500, 3100, 3000] }] as Box[]) {
        const room = roomFor(id, piece, false, "free");
        expect(roomFor(id, piece, true, "free")).toEqual(room);
        expect(inside(piece.min, room) && inside(piece.max, room)).toBe(true);
        for (const l of room.lights) for (const [a, b] of [[0, 0], [1, 1], [0.5, 0.5]] as const) expect(inside(pointOn(l, a, b), room)).toBe(true);
        // A floor's width of clear space all round, so no wall is ever close behind it.
        for (const k of [0, 2] as const) expect(Math.min(piece.min[k] - room.min[k], room.max[k] - piece.max[k])).toBeGreaterThan(1700);
        const [x, y, z] = room.centre;
        const [front, back, left, right] = [
          litAt(room, [x, y, piece.max[2]], [0, 0, 1]),
          litAt(room, [x, y, piece.min[2]], [0, 0, -1]),
          litAt(room, [piece.min[0], y, z], [-1, 0, 0]),
          litAt(room, [piece.max[0], y, z], [1, 0, 0]),
        ] as [number, number, number, number];
        expect(back).toBeCloseTo(front, 6);
        expect(right).toBeCloseTo(left, 6);
        expect(Math.min(front, left), `${piece.max}`).toBeGreaterThan(0.35);
        expect(Math.max(front, left)).toBeLessThan(1.6);
      }
    });
  }

  it("leaves a cabinet hung on the wall above the floor", () => {
    for (const { id } of LIGHTINGS) expect(roomFor(id, { min: [0, 1500, 0], max: [900, 2100, 300] }).min[1]).toBe(0);
  });

  it("comes from the side by day, from overhead in a workshop, and warmer in the evening", () => {
    const [day, eve, work] = LIGHTINGS.map((l) => roomFor(l.id, cabinet)) as [ReturnType<typeof roomFor>, ReturnType<typeof roomFor>, ReturnType<typeof roomFor>];
    expect(litAt(day, [0, 350, 200], [-1, 0, 0])).toBeGreaterThan(1.5 * litAt(day, [900, 350, 200], [1, 0, 0]));
    expect(litAt(work, [450, 700, 200], [0, 1, 0])).toBeGreaterThan(litAt(work, [450, 350, 400], [0, 0, 1]));
    const warmth = (r: typeof day) => r.tint[0] / r.tint[2];
    expect(warmth(eve)).toBeGreaterThan(warmth(work));
    expect(warmth(work)).toBeGreaterThan(warmth(day));
  });
});

describe("the many small lights that stand in for a real one", () => {
  it("add up to the whole light, wherever they stop", () => {
    for (const { id } of LIGHTINGS) {
      const room = roomFor(id, cabinet);
      const at: Vec3 = [450, 700, 200];
      const direct = (n: number) => {
        let sum = 0;
        for (const l of room.lights)
          for (let i = 0; i < n; i++) {
            const p = pointOn(l, ...spreadPair(i));
            const to = p.map((v, k) => v - at[k]!) as Vec3;
            const d2 = to[0] ** 2 + to[1] ** 2 + to[2] ** 2;
            sum += (pointStrength(l, p, at, 1 / n) * Math.max(0, to[1] / Math.sqrt(d2))) / (Math.PI * d2);
          }
        return sum;
      };
      expect(direct(24) / direct(4096)).toBeCloseTo(1, 1);
      expect(direct(256) / direct(4096)).toBeCloseTo(1, 1);
    }
  });

  it("come from all round, so the bounced light leans no way", () => {
    const room = roomFor("workshop", cabinet);
    const mean = [0, 0, 0];
    for (let i = 0; i < 256; i++) bounceFrom(room, i).way.forEach((v, k) => (mean[k]! += v / 256));
    for (const v of mean) expect(Math.abs(v)).toBeLessThan(0.02);
  });

  it("are the same every time, so a picture comes out the same twice", () => {
    const of = () => Array.from({ length: 20 }, (_, i) => [spreadPair(i), bounceFrom(roomFor("evening", cabinet), i)]);
    expect(of()).toEqual(of());
  });
});
