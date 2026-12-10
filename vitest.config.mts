import { resolve } from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const alias = {
  '@shared': resolve('src/shared'),
  '@core': resolve('src/core'),
  '@renderer': resolve('src/renderer/src'),
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/renderer/**'],
        },
      },
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['tests/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['tests/renderer/setup.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // O restante do renderer (rotas, formulários) e o preload entram aqui
      // conforme ganharem testes.
      include: [
        'src/core/**',
        'src/shared/**',
        'src/main/**',
        'src/renderer/src/lib/**',
        'src/renderer/src/components/Amount.tsx',
        'src/renderer/src/components/BackupNotices.tsx',
        'src/renderer/src/components/BackupSection.tsx',
        'src/renderer/src/components/FolderGate.tsx',
        'src/renderer/src/components/FolderStatus.tsx',
        'src/renderer/src/components/MoneyInput.tsx',
        'src/renderer/src/components/SearchSelect.tsx',
        'src/renderer/src/components/SettingsFields.tsx',
        'src/renderer/src/components/StartupGate.tsx',
        'src/renderer/src/components/ThemeToggle.tsx',
        'src/renderer/src/routes/settings.tsx',
        'src/renderer/src/routes/start.tsx',
        'src/renderer/src/routes/welcome.tsx',
      ],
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
