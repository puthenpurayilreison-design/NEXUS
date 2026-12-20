import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The background remover's worker loads ONNX Runtime with dynamic imports: ES modules.
  worker: { format: 'es' },
  base: './',
  build: {
    outDir: 'web-bundle',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-engine': ['pdfjs-dist'],
          'motion-ui': ['framer-motion', 'lucide-react'],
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
