/**
 * ============================================================
 *  HUD / tela de carregamento
 * ============================================================
 */

export class HUD {
  constructor() {
    const $ = (id) => document.getElementById(id);

    this.loader = $('loader');
    this.loaderText = $('loader-text');
    this.loaderBar = $('loader-bar');
    this.loaderHint = $('loader-hint');
    this.hud = $('hud');
    this.debugPanel = $('debug-panel');
    this.crosshair = $('crosshair');

    this.fields = {
      fps: $('dbg-fps'),
      state: $('dbg-state'),
      clips: $('dbg-clips'),
      speed: $('dbg-speed'),
      altitude: $('dbg-altitude'),
      grounded: $('dbg-grounded'),
      planet: $('dbg-planet'),
      model: $('dbg-model'),
      build: $('dbg-build'),
    };

    this.debugVisible = true;

    // Carimbo do build, injetado pelo Vite (vite.config.js). Se a data aqui for
    // ANTIGA, a aba está rodando um bundle em cache: recarregue com
    // Ctrl+Shift+R. Serve para diagnosticar "o código novo não aparece".
    const stamp = typeof __BUILD_STAMP__ !== 'undefined' ? __BUILD_STAMP__ : 'dev';
    if (this.fields.build) this.fields.build.textContent = stamp;
  }

  /** Atualiza a barra de progresso (0 → 1). */
  setProgress(fraction, text) {
    const pct = Math.max(0, Math.min(1, fraction)) * 100;
    this.loaderBar.style.width = `${pct.toFixed(1)}%`;
    if (text) this.loaderText.textContent = text;
  }

  /** Troca a dica da tela de carregamento. */
  setHint(text) {
    this.loaderHint.textContent = text;
  }

  /** Esconde o loader e mostra o HUD. */
  loaded() {
    this.loader.classList.add('done');
    this.hud.classList.remove('hidden');
  }

  /** Mostra uma mensagem de erro legível na tela. */
  error(title, detail = '') {
    this.loader.classList.remove('done');
    this.loader.classList.add('error');
    this.loaderText.textContent = title;
    this.loaderHint.textContent = detail;
    this.loaderBar.style.width = '100%';
  }

  /** Mostra/esconde a mira (só faz sentido na 1ª pessoa). */
  setCrosshairVisible(visible) {
    if (!this.crosshair) return;
    this.crosshair.classList.toggle('is-hidden', !visible);
  }

  toggleDebug() {
    this.debugVisible = !this.debugVisible;
    this.debugPanel.classList.toggle('is-hidden', !this.debugVisible);
  }

  /**
   * @param {object} stats
   * @param {number} stats.fps
   * @param {string} stats.state
   * @param {string} stats.clips
   * @param {number} stats.speed
   * @param {number} stats.altitude
   * @param {boolean} stats.grounded
   * @param {string} stats.planet
   * @param {string} stats.model
   */
  updateStats({ fps, state, clips, speed, altitude, grounded, planet, model }) {
    const f = this.fields;
    f.fps.textContent = fps.toFixed(0);
    f.state.textContent = state;
    f.clips.textContent = clips;
    f.speed.textContent = `${speed.toFixed(2)} m/s`;
    f.altitude.textContent = `${altitude.toFixed(1)} m`;
    f.grounded.textContent = grounded ? 'sim' : 'não';
    if (f.planet) f.planet.textContent = planet;
    f.model.textContent = model;
  }
}
