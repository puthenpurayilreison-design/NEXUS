import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The background remover's worker loads ONNX Runtime with dynamic imports: ES modules.
  worker: { format: 'es' },
  base: './',
  build: {
    outDir: 'web-bundle',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // Big libraries in their own files, so the first screen loads only what it needs.
        codeSplitting: {
          groups: [
            { name: 'pdf-engine', test: /node_modules[\\/]pdfjs-dist/ },
            { name: 'motion-ui', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils|lucide-react)/ },
          ],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4173',
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
