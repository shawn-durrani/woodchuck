// Which product a prop is, and the page its size came from. All of it is
// text from a web page or a person, so it's held to one short line, and the
// link to a plain web address. Nothing here opens the link.

import type { Design, Panel } from "./types.js";

export const PROP_FIELDS = ["maker", "model", "source_url"] as const;
export type PropField = (typeof PROP_FIELDS)[number];

/** The longest maker or model, in characters. */
export const MAX_PROP_TEXT = 80;
/** The longest link. A cut link opens nothing, so a longer one is refused. */
export const MAX_PROP_LINK = 500;

/** The address of a web page, read by its parts. Null for anything that isn't a plain http or https link. */
function webPage(link: string): URL | null {
  // An @ before the host, as in you@example.com, is there to mislead.
  if (link.length > MAX_PROP_LINK || !/^https?:\/\/[^\s\p{C}/\\?#@]+([/?#][^\s\p{C}]*)?$/iu.test(link)) return null;
  try {
    return new URL(link);
  } catch {
    return null;
  }
}

/** The host a link really goes to, for showing beside it, or null when it isn't safe to open. */
export const linkHost = (link: unknown): string | null => (typeof link === "string" ? (webPage(link)?.host ?? null) : null);

/** What a refusal calls each field, in words that suit the window too. */
const CALLED: Record<PropField, string> = { maker: "The maker", model: "The model", source_url: "The link" };

/** One field, tidied. Undefined when it's empty, which clears it. Throws with what's wrong. */
export function propField(field: PropField, v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`${CALLED[field]} must be text`);
  if (field === "source_url") {
    const link = v.trim();
    if (link && !webPage(link)) throw new Error(`The link must be a web page's whole address, starting with http:// or https://, with no spaces or sign-in name, and up to ${MAX_PROP_LINK} characters`);
    return link || undefined;
  }
  const line = v.replace(/[\s\p{C}]+/gu, " ").trim();
  if (line.length > MAX_PROP_TEXT) throw new Error(`${CALLED[field]} can be up to ${MAX_PROP_TEXT} characters`);
  return line || undefined;
}

/** The fields a prop has, for showing with its size. One that would be refused, as from a file edited by hand, is left out. */
export function propSource(p: Panel | undefined): Partial<Record<PropField, string>> {
  const out: Partial<Record<PropField, string>> = {};
  if (p?.decor) {
    for (const f of PROP_FIELDS) {
      try {
        const v = propField(f, p[f]);
        if (v) out[f] = v;
      } catch {
        // Left out.
      }
    }
  }
  return out;
}

/** Whether a design file's props are in order, so a file from elsewhere can't bring a bad link or a page of text. */
export function propSourcesHold(d: { parts: Panel[] }): boolean {
  return d.parts.every((p) =>
    PROP_FIELDS.every((f) => {
      if (p?.[f] === undefined) return true;
      try {
        return !!p.decor && propField(f, p[f]) === p[f];
      } catch {
        return false;
      }
    }),
  );
}

/** The design with any bad prop field left out, for handing the whole of it to a model. One in order comes back as it is. */
export function withGoodProps(d: Design): Design {
  if (propSourcesHold(d)) return d;
  return { ...d, parts: d.parts.map(({ maker, model, source_url, ...p }) => ({ ...p, ...propSource({ ...p, maker, model, source_url }) })) };
}
