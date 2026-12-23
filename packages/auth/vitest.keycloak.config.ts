import { defineConfig } from "vitest/config";

// The REAL-provider round trip for Sign in with AfrikaBurn (Spec 08), against
// a LOCAL Keycloak (docker-compose.local.yml, profile `afrikaburn`). Not part
// of `test`: it needs that container. Run it with
//
//   docker compose -f docker-compose.local.yml --profile afrikaburn up -d keycloak
//   pnpm --filter @quagga/auth test:keycloak
//
// It skips itself (and says so) when the Keycloak is not reachable.
export default defineConfig({
  test: {
    environment: "node",
    include: ["integration/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
