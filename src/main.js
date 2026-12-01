/**
 * ============================================================
 *  Ponto de entrada
 * ============================================================
 */

import './styles.css';
import { Game } from './core/Game.js';
import { HUD } from './ui/HUD.js';

const canvas = document.getElementById('viewport');
const hud = new HUD();
const game = new Game(canvas, hud);

// expõe para depuração no console do navegador
window.__GAME__ = game;

// erros de runtime aparecem na tela de carregamento em vez de só no console
window.addEventListener('error', (event) => {
  console.error(event.error || event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  console.error(event.reason);
});

game
  .init()
  .then(() => {
    hud.loaded();
    game.start();
  })
  .catch((error) => {
    console.error(error);
    hud.error(
      'Não foi possível iniciar o jogo',
      `${error.message}\n\nSe o erro citar uma função que deveria existir, a página está com módulos ` +
      `antigos: recarregue com Ctrl+Shift+R.\n` +
      `Verifique também se o modelo public/models/astronaut.glb e a pasta public/draco estão disponíveis ` +
        '(rode `npm install` para copiar o decoder).',
    );
  });
