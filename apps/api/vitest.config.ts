import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Tests that need PostgreSQL share one database, so run files one after another.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    env: { TZ: "Asia/Kolkata" },
  },
});
