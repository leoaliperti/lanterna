import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // `ws: true`: inoltra anche il WebSocket (/api/ws -> /ws) oltre alle richieste REST e agli /assets.
    proxy: { "/api": { target: "http://127.0.0.1:3000", ws: true, rewrite: (p) => p.replace(/^\/api/, "") } }
  },
  // table.css si legge con ?raw nel test di regressione della barra della nebbia (table/fogbar.css.test.ts):
  // senza `css.include` vitest svuota i file CSS importati.
  test: {
    environment: "jsdom",
    globals: false,
    css: { include: [/table\.css/] },
    // Le worktree dei sub-agent stanno in .claude/: non devono essere raccolte come test.
    exclude: [...configDefaults.exclude, "**/.claude/**"],
  }
});
