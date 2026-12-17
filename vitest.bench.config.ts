import { defineConfig } from "vitest/config";

/** The connection-score benchmark (npm run bench; src/bench): not part of npm test, it needs the real graph. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/bench/*.run.ts"],
    testTimeout: 600_000,
    reporters: ["verbose"],
  },
});
