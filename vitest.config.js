// Configuração do Vitest: só os testes unitários em tests/unit.
// tests/rules.test.mjs fica de fora — roda no emulador via `npm run test:rules`.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.js"],
    environment: "node",
  },
});
