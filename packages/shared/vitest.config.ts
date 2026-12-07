import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Le worktree dei sub-agent stanno in .claude/: non devono essere raccolte come test.
    exclude: [...configDefaults.exclude, "**/.claude/**"],
  },
});
