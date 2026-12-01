import { STATES, STATE_ORDER } from './animator.js';

const $ = (id) => document.getElementById(id);

const keyLabel = (index) => (index < 9 ? String(index + 1) : '0');

/**
 * Camada de interface (DOM): tela de carregamento, painel com informações do
 * modelo e mapeamento de animações, estatísticas e avisos.
 */
export class Hud {
  constructor() {
    this.el = {
      loading: $('loading'),
      loadingText: $('loading-text'),
      loadingBar: $('loading-bar'),
      panel: $('panel'),
      stats: $('stats'),
      toast: $('toast'),
      file: $('model-file'),
      format: $('model-format'),
      clipsCount: $('model-clips-count'),
      note: $('model-note'),
      mapping: $('mapping'),
      clips: $('clips'),
      state: $('state'),
      speed: $('speed'),
      pos: $('pos'),
      fps: $('fps'),
    };
    this._frames = 0;
    this._fpsTime = 0;
    this._fps = 0;
    this._lastState = null;
    this._frameCounter = 0;
  }

  /** @param {number|null} progress 0..1 (null = indeterminado) @param {string|null} text */
  setLoading(progress, text) {
    if (text) this.el.loadingText.textContent = text;
    if (progress != null) this.el.loadingBar.style.width = `${Math.round(progress * 100)}%`;
  }

  hideLoading() {
    this.el.loading.classList.add('done');
    this.el.panel.classList.remove('hidden');
    this.el.stats.classList.remove('hidden');
  }

  showError(message) {
    this.el.loadingText.textContent = message;
    this.el.loading.querySelector('.bar')?.classList.add('error');
  }

  /**
   * Preenche o painel com as informações do modelo carregado (ou do substituto).
   * @param {{placeholder:boolean, file?:string|null, format?:string|null, clips:string[], mapping:Record<string,string|null>, reason?:string}} info
   */
  setModelInfo(info) {
    const usedClips = new Set(Object.values(info.mapping ?? {}).filter(Boolean));

    if (info.placeholder) {
      this.el.file.textContent = 'personagem substituto (procedural)';
      this.el.format.textContent = '—';
      this.el.clipsCount.textContent = '0 (modelo real indisponível)';
      this.el.note.className = 'note warn';
      this.el.note.textContent = info.reason ?? '';
      this.toast(
        `<strong>Modelo real não carregado</strong>${escapeHtml(info.reason ?? '')}<br>Na raiz do repositório: <code>git lfs install &amp;&amp; git lfs pull</code>, depois reinicie (<code>npm run dev</code>).`,
      );
    } else {
      this.el.file.textContent = (info.file ?? '').split('/').pop() || '—';
      this.el.file.title = info.file ?? '';
      this.el.format.textContent = String(info.format ?? '').toUpperCase();
      this.el.clipsCount.textContent = String(info.clips.length);
      this.el.note.className = 'note';
      this.el.note.textContent =
        info.clips.length === 0
          ? 'O modelo não possui clipes de animação — apenas a pose estática será exibida.'
          : `${usedClips.size} de ${info.clips.length} clipes usados pelos estados de movimento.`;
    }

    // mapeamento estado → clipe
    this.el.mapping.innerHTML = '';
    for (const state of STATE_ORDER) {
      const clip = info.mapping?.[state];
      const row = document.createElement('div');
      row.className = 'kv';
      const label = document.createElement('span');
      label.textContent = `${STATES[state].label} (${state})`;
      const value = document.createElement('span');
      value.textContent = clip || '—';
      if (!clip) value.className = 'empty';
      row.append(label, value);
      this.el.mapping.append(row);
    }

    // lista de clipes (com a tecla de pré-visualização)
    this.el.clips.innerHTML = '';
    if (info.clips.length === 0) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = info.placeholder ? 'animação procedural (sem clipes)' : 'nenhum clipe';
      this.el.clips.append(chip);
    } else {
      info.clips.forEach((name, index) => {
        const chip = document.createElement('span');
        chip.className = `chip${usedClips.has(name) ? ' used' : ''}`;
        const key = document.createElement('b');
        key.textContent = keyLabel(index);
        chip.append(key, document.createTextNode(name));
        chip.title = name;
        this.el.clips.append(chip);
      });
    }
  }

  toast(html) {
    this.el.toast.innerHTML = html;
    this.el.toast.classList.remove('hidden');
  }

  /** Estatísticas no rodapé (limitadas a ~15 Hz para não custar DOM). */
  setStats(state, speed, position, dt) {
    this._frames++;
    this._fpsTime += dt;
    if (this._fpsTime >= 0.5) {
      this._fps = Math.round(this._frames / this._fpsTime);
      this._frames = 0;
      this._fpsTime = 0;
      this.el.fps.textContent = String(this._fps);
    }
    if (state !== this._lastState) {
      this._lastState = state;
      this.el.state.textContent = state;
    }
    if (++this._frameCounter % 4 === 0) {
      this.el.speed.textContent = speed.toFixed(1);
      this.el.pos.textContent = `${position.x.toFixed(0)}, ${position.y.toFixed(1)}, ${position.z.toFixed(0)}`;
    }
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
