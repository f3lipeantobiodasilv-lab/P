import { defineConfig } from 'vite';

// `base: './'` permite servir a cena a partir de qualquer sub-caminho.
// `allowedHosts: true` aceita o host do proxy de preview; HMR desligado para
// não tentar abrir um websocket através do proxy.
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    hmr: false,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
