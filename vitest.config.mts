import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@core': resolve('src/core'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // O renderer e o preload ainda não têm testes; entram aqui quando tiverem.
      include: ['src/core/**', 'src/shared/**', 'src/main/**'],
      // Bootstrap do Electron (janela, ciclo de vida, app.getPath): depende do
      // runtime do Electron e não é exercitado por testes unitários.
      exclude: ['src/main/index.ts', 'src/main/paths.ts'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});
