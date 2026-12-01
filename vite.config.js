import { defineConfig } from 'vite';

/**
 * Configuração do Vite.
 * - host 0.0.0.0 / allowedHosts: necessário para rodar dentro de containers
 *   e previews remotos (o domínio do preview não é localhost).
 * - assetsInclude: garante que o .glb seja tratado como asset (import ?url).
 */
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    cors: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts: true,
  },
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'es2022',
    // o modelo tem ~21 MB: evita o aviso de chunk grande
    chunkSizeWarningLimit: 4000,
  },
});
