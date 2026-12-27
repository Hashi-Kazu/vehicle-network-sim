import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // どのURLの下に置いても動くように、相対パスで読み込む
  base: './',
  plugins: [react()],
  test: { include: ['tests/**/*.test.ts'] },
});
