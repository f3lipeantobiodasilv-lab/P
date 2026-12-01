import { defineConfig } from 'vite';

// Carimbo do momento em que o servidor/build subiu. Aparece no HUD para
// deixar óbvio qual versão do código está rodando no navegador.
const BUILD_STAMP = new Date().toISOString().slice(0, 16).replace('T', ' ');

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
    // Sem isso, proxies de preview podem servir módulos JS antigos enquanto o
    // index.html já é novo — a página mistura versões e o jogo quebra de
    // formas confusas ("X is not a function", teclas que não respondem).
    headers: { 'Cache-Control': 'no-store' },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts: true,
    headers: { 'Cache-Control': 'no-store' },
  },
  define: { __BUILD_STAMP__: JSON.stringify(BUILD_STAMP) },
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'es2022',
    // o modelo tem ~21 MB: evita o aviso de chunk grande
    chunkSizeWarningLimit: 4000,
  },
});
