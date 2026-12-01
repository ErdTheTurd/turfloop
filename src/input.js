import { DIRS } from "./config.js";

/**
 * Keyboard + virtual stick / swipe. Emits direction intents only.
 */
export class Input {
  /**
   * @param {{ onDir: (dir: typeof DIRS[keyof typeof DIRS]) => void, isTouchUI: () => boolean }} opts
   */
  constructor(opts) {
    this.onDir = opts.onDir;
    this.isTouchUI = opts.isTouchUI;
    this.enabled = false;

    this._stickBase = document.getElementById("stick-base");
    this._stickKnob = document.getElementById("stick-knob");
    this._touchZone = document.getElementById("touch-zone");

    this._pointerId = null;
    this._originX = 0;
    this._originY = 0;
    this._swipeX = 0;
    this._swipeY = 0;
    this._swiping = false;

    this._onKey = this._onKey.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    window.addEventListener("keydown", this._onKey, { passive: false });
    window.addEventListener("pointerdown", this._onPointerDown, { passive: false });
    window.addEventListener("pointermove", this._onPointerMove, { passive: false });
    window.addEventListener("pointerup", this._onPointerUp, { passive: false });
    window.addEventListener("pointercancel", this._onPointerUp, { passive: false });
  }

  setEnabled(on) {
    this.enabled = on;
    this._syncTouchVis();
  }

  _syncTouchVis() {
    const touch = this.isTouchUI();
    if (!this._touchZone) return;
    if (this.enabled && touch) this._touchZone.classList.remove("hidden");
    else this._touchZone.classList.add("hidden");
    this._resetStick();
  }

  onResize() {
    this._syncTouchVis();
  }

  _onKey(e) {
    if (!this.enabled) return;
    const k = e.key.toLowerCase();
    let dir = null;
    if (k === "arrowup" || k === "w") dir = DIRS.UP;
    else if (k === "arrowdown" || k === "s") dir = DIRS.DOWN;
    else if (k === "arrowleft" || k === "a") dir = DIRS.LEFT;
    else if (k === "arrowright" || k === "d") dir = DIRS.RIGHT;
    if (!dir) return;
    e.preventDefault();
    this.onDir(dir);
  }

  _onPointerDown(e) {
    if (!this.enabled) return;
    if (e.target instanceof HTMLElement) {
      if (e.target.closest("button, input, label, .panel")) return;
    }
    // Prefer stick area on touch UIs; allow swipe anywhere
    this._pointerId = e.pointerId;
    this._originX = e.clientX;
    this._originY = e.clientY;
    this._swipeX = e.clientX;
    this._swipeY = e.clientY;
    this._swiping = true;
    if (this.isTouchUI()) {
      this._placeStick(e.clientX, e.clientY);
      this._moveKnob(0, 0);
    }
    try {
      e.target.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    e.preventDefault();
  }

  _onPointerMove(e) {
    if (!this.enabled || !this._swiping || e.pointerId !== this._pointerId) return;
    const dx = e.clientX - this._originX;
    const dy = e.clientY - this._originY;
    const dist = Math.hypot(dx, dy);
    const dead = 18;
    if (this.isTouchUI()) {
      const max = 40;
      const scale = dist > max ? max / dist : 1;
      this._moveKnob(dx * scale, dy * scale);
    }
    if (dist >= dead) {
      const dir = Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? DIRS.RIGHT
          : DIRS.LEFT
        : dy > 0
          ? DIRS.DOWN
          : DIRS.UP;
      this.onDir(dir);
      // Sliding origin keeps stick responsive for continuous turns
      if (dist > 48) {
        this._originX = e.clientX - dx * 0.35;
        this._originY = e.clientY - dy * 0.35;
      }
    }
    e.preventDefault();
  }

  _onPointerUp(e) {
    if (e.pointerId !== this._pointerId) return;
    this._pointerId = null;
    this._swiping = false;
    this._resetStick();
  }

  _placeStick(x, y) {
    if (!this._touchZone) return;
    const size = 128;
    const left = Math.max(8, Math.min(window.innerWidth - size - 8, x - size / 2));
    const top = Math.max(8, Math.min(window.innerHeight - size - 8, y - size / 2));
    this._touchZone.style.left = `${left}px`;
    this._touchZone.style.bottom = "auto";
    this._touchZone.style.top = `${top}px`;
    this._touchZone.classList.remove("hidden");
  }

  _moveKnob(dx, dy) {
    if (!this._stickKnob) return;
    this._stickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  _resetStick() {
    if (!this._stickKnob) return;
    this._stickKnob.style.transform = "translate(-50%, -50%)";
    if (this._touchZone && this.isTouchUI() && this.enabled) {
      this._touchZone.style.left = "";
      this._touchZone.style.top = "";
      this._touchZone.style.bottom = "";
    }
  }
}

export function isCoarsePointer() {
  return (
    (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) ||
    ("ontouchstart" in window && navigator.maxTouchPoints > 0)
  );
}
