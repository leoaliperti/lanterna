import { describe, expect, it } from "vitest";
import tableCss from "./table.css?raw";

/**
 * Regressione: la barra degli strumenti della nebbia (`.a-fogbar`) sta sopra la mappa. Se intercetta il puntatore,
 * la selezione a rettangolo e i pennelli che partono sotto la barra non ricevono l'evento. Con la nebbia attiva la barra
 * e' piu' larga (pennelli e modo rivela/copri), quindi il problema si vedeva solo con la nebbia. Il CSS deve far passare
 * il puntatore alla mappa, lasciando i controlli cliccabili.
 */

/** Dichiarazioni (`prop: value`) di ogni regola il cui elenco di selettori contiene `selector` esattamente. */
function declarationsOf(selector: string): string[] {
  const css = tableCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const chunk of css.split("}")) {
    const brace = chunk.indexOf("{");
    if (brace < 0) continue;
    const selectors = chunk.slice(0, brace).split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    found.push(...chunk.slice(brace + 1).split(";").map((d) => d.trim()).filter(Boolean));
  }
  return found;
}

describe("barra della nebbia: il puntatore passa alla mappa", () => {
  it.each([".a-fogbar", ".a-fogbar__row", ".a-fogbar__sub", ".a-fogbar__help"])("%s non riceve il puntatore", (selector) => {
    expect(declarationsOf(selector)).toContain("pointer-events: none");
  });

  it.each([".a-fogbar button", ".a-fogbar input", ".a-fogbar label"])("%s resta cliccabile", (selector) => {
    expect(declarationsOf(selector)).toContain("pointer-events: auto");
  });
});
