const PREVENT_DEFAULT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * Estado do teclado. Mantém um conjunto de `KeyboardEvent.code` pressionados e
 * expõe leituras de alto nível (eixo de movimento, correr, pulo, giro da câmera).
 * Pulo e dígitos são "edge-triggered": registrados uma única vez por pressionada.
 */
export class Input {
  constructor(target = window) {
    this._target = target;
    this.keys = new Set();
    this._jumpQueued = false;
    this._digit = null;

    this._onKeyDown = (event) => {
      const el = event.target;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(event.code);
      if (event.code === 'Space') this._jumpQueued = true;
      if (/^(Digit|Numpad)[0-9]$/.test(event.code)) this._digit = Number(event.code.slice(-1));
    };
    this._onKeyUp = (event) => this.keys.delete(event.code);
    this._onBlur = () => this.keys.clear();

    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('blur', this._onBlur);
  }

  _any(...codes) {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /**
   * Eixo de movimento no espaço da câmera:
   * x = +direita / -esquerda, z = +frente / -trás. Valores em {-1, 0, 1}.
   */
  get axis() {
    return {
      x: (this._any('KeyD', 'ArrowRight') ? 1 : 0) - (this._any('KeyA', 'ArrowLeft') ? 1 : 0),
      z: (this._any('KeyW', 'ArrowUp') ? 1 : 0) - (this._any('KeyS', 'ArrowDown') ? 1 : 0),
    };
  }

  get run() {
    return this._any('ShiftLeft', 'ShiftRight');
  }

  /** -1 (Q, esquerda), 0 ou +1 (E, direita). */
  get turnAxis() {
    return (this._any('KeyE') ? 1 : 0) - (this._any('KeyQ') ? 1 : 0);
  }

  /** Consome a solicitação de pulo (true uma única vez por pressionada). */
  consumeJump() {
    const queued = this._jumpQueued;
    this._jumpQueued = false;
    return queued;
  }

  /** Consome um dígito 0–9 pressionado, ou null. */
  takeDigit() {
    const d = this._digit;
    this._digit = null;
    return d;
  }

  dispose() {
    this._target.removeEventListener('keydown', this._onKeyDown);
    this._target.removeEventListener('keyup', this._onKeyUp);
    this._target.removeEventListener('blur', this._onBlur);
  }
}
