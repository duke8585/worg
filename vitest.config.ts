import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so unit tests do not boot workerd through the Cloudflare plugin.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
