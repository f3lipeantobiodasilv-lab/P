/**
 * ============================================================
 *  Entrada (teclado + mouse)
 * ============================================================
 *
 * - WASD / setas para mover, Shift para correr, Espaço para pular.
 * - Mouse: clique no canvas trava o cursor (pointer lock) e orbita a câmera;
 *   arrastar também funciona como alternativa se o pointer lock for negado.
 * - Scroll: zoom da câmera.
 */

const MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
]);

export class Input {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.justPressed = new Set();
    this.mouseDelta = { x: 0, y: 0 };
    this.wheelDelta = 0;

    this.pointerLocked = false;
    this.dragging = false;

    this._bind();
  }

  _bind() {
    const { canvas } = this;

    this._onKeyDown = (event) => {
      if (MOVE_KEYS.has(event.code)) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(event.code);
      this.justPressed.add(event.code);
    };

    this._onKeyUp = (event) => {
      this.keys.delete(event.code);
    };

    // evita "tecla presa" quando a janela perde o foco
    this._onBlur = () => {
      this.keys.clear();
      this.justPressed.clear();
    };

    this._onPointerDown = (event) => {
      if (event.button !== 0) return;
      this.dragging = true;
      if (!this.pointerLocked && canvas.requestPointerLock) {
        const result = canvas.requestPointerLock();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      }
    };

    this._onPointerUp = () => {
      this.dragging = false;
    };

    this._onMouseMove = (event) => {
      // com pointer lock sempre recebemos movementX/Y; sem lock, só ao arrastar
      if (!this.pointerLocked && !this.dragging) return;
      this.mouseDelta.x += event.movementX || 0;
      this.mouseDelta.y += event.movementY || 0;
    };

    this._onWheel = (event) => {
      event.preventDefault();
      this.wheelDelta += Math.sign(event.deltaY);
    };

    this._onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
      if (!this.pointerLocked) this.dragging = false;
    };

    // clique também "acorda" o canvas para receber foco de teclado
    this._onContextMenu = (event) => event.preventDefault();

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('mousemove', this._onMouseMove);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
  }

  /** Tecla está pressionada agora. */
  isDown(code) {
    return this.keys.has(code);
  }

  /** Tecla foi pressionada neste frame (borda de subida). */
  wasPressed(code) {
    return this.justPressed.has(code);
  }

  /** Eixo de movimento bruto: x = direita, y = frente. */
  getMoveAxis() {
    let x = 0;
    let y = 0;
    if (this.isDown('KeyW') || this.isDown('ArrowUp')) y += 1;
    if (this.isDown('KeyS') || this.isDown('ArrowDown')) y -= 1;
    if (this.isDown('KeyD') || this.isDown('ArrowRight')) x += 1;
    if (this.isDown('KeyA') || this.isDown('ArrowLeft')) x -= 1;

    // normaliza para não andar mais rápido na diagonal
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    return { x, y };
  }

  /** Está correndo (Shift). */
  get isRunning() {
    return this.isDown('ShiftLeft') || this.isDown('ShiftRight');
  }

  /** Consome o delta acumulado do mouse desde o último frame. */
  takeMouseDelta() {
    const delta = { x: this.mouseDelta.x, y: this.mouseDelta.y };
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    return delta;
  }

  /** Consome o acumulado do scroll. */
  takeWheelDelta() {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  /** Limpa as bordas de subida (chamar no fim de cada frame). */
  endFrame() {
    this.justPressed.clear();
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
  }
}
