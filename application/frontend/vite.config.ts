import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';

/**
 * Our stylesheets go into Tailwind's `utilities` layer. With Tailwind 4 its classes live in
 * cascade layers, and any rule outside a layer would beat every class whatever its
 * specificity (a `position: relative` of a surface beat `absolute`, and the theme menu went
 * off the screen). In the same layer, specificity and order decide again, as with Tailwind 3.
 * Each sheet first says the order of the layers, so `utilities` is never put below `base`.
 * `@property` stays outside: it does not belong in a layer.
 */
const nexusLayer = (): Plugin => ({
  name: 'nexus-css-layer',
  enforce: 'pre',
  transform(code, id) {
    const file = id.split('?')[0].replace(/\\/g, '/');
    if (!file.endsWith('.css') || !file.includes('/src/') || file.endsWith('/src/index.css') || file.endsWith('/font.css') || file.endsWith('/imgworkshop/fonts.css')) return null;
    const props: string[] = [];
    const body = code.replace(/@property\s+[^{]+\{[^}]*\}/g, (m) => {
      props.push(m);
      return '';
    });
    return { code: `@layer theme, base, components, utilities;\n${props.join('\n')}\n@layer utilities {\n${body}\n}\n`, map: null };
  },
});

export default defineConfig({
  plugins: [nexusLayer(), react(), tailwindcss()],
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
