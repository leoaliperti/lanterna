import { describe, expect, it } from "vitest";
import { AreaCastSchema, SavePromptSchema } from "./area";
import { ServerMessageSchema, ClientMessageSchema } from "./messages";

const base = {
  type: "area.cast" as const,
  requestId: "r1",
  sceneId: "s1",
  shape: { kind: "circle", x: 100, y: 100, radius: 50 },
  spell: "Palla di fuoco",
  ability: "dex",
  dc: 15,
};

describe("area.cast e save.prompt", () => {
  it("accetta un'area valida e la inserisce nei messaggi del client", () => {
    expect(AreaCastSchema.safeParse(base).success).toBe(true);
    expect(ClientMessageSchema.safeParse(base).success).toBe(true);
  });

  it("rifiuta forme che non sono aree (ping, ruler) e CD fuori limite", () => {
    expect(AreaCastSchema.safeParse({ ...base, shape: { kind: "ping", x: 1, y: 1 } }).success).toBe(false);
    expect(AreaCastSchema.safeParse({ ...base, shape: { kind: "ruler", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] } }).success).toBe(false);
    expect(AreaCastSchema.safeParse({ ...base, dc: 0 }).success).toBe(false);
    expect(AreaCastSchema.safeParse({ ...base, ability: "luck" }).success).toBe(false);
  });

  it("rifiuta nomi con markup o caratteri di controllo", () => {
    expect(AreaCastSchema.safeParse({ ...base, spell: "<b>x</b>" }).success).toBe(false);
    expect(AreaCastSchema.safeParse({ ...base, spell: "a" + String.fromCharCode(7) + "b" }).success).toBe(false);
  });

  it("il promemoria per il tiro salvezza ha la forma minima (nessuna area)", () => {
    const prompt = { type: "save.prompt", id: "p1", sceneId: "s1", tokenId: "t1", sheetId: null, spell: "Palla", ability: "dex", dc: 14 };
    expect(SavePromptSchema.safeParse(prompt).success).toBe(true);
    expect(ServerMessageSchema.safeParse(prompt).success).toBe(true);
    expect(SavePromptSchema.safeParse({ ...prompt, shape: base.shape }).success).toBe(false);
  });
});
