import { describe, expect, it } from "vitest";
import { formPdfUrl } from "./formApi";

describe("indirizzi del PDF", () => {
  it("il PDF della campagna sta sotto /form", () => {
    expect(formPdfUrl("c1")).toMatch(/\/campaigns\/c1\/form\/pdf$/);
  });

  it("il PDF di una scheda sta sotto la scheda", () => {
    expect(formPdfUrl("c1", "s1")).toMatch(/\/campaigns\/c1\/sheets\/s1\/form\/pdf$/);
  });
});
