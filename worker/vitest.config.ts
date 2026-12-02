import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime against a real D1 database seeded from
// migrations, so SQL, constraints and idempotency behave as they do in
// production rather than against a mock.
export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.resolve(process.cwd(), "migrations"));

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations },
          // The local workerd shipped with the test plugin is older than the
          // production compatibility date. Pinning it here keeps tests running
          // without changing what the deployed Worker asks for.
          compatibilityDate: "2026-08-22",
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
    },
  };
});
