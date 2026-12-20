import { renameSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function renameIndexToApp() {
  return {
    name: 'rename-index-to-app',
    closeBundle() {
      const distDir = resolve(__dirname, 'dist');
      const indexHtml = resolve(distDir, 'index.html');
      const appHtml = resolve(distDir, 'app.html');
      if (existsSync(indexHtml)) {
        renameSync(indexHtml, appHtml);
      }
    },
  };
}

export default defineConfig({
  root: resolve(__dirname, 'src/ui'),
  plugins: [viteSingleFile(), renameIndexToApp()],
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
  },
});
