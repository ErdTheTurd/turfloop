import { DIRS } from "./config.js";

/**
 * Keyboard + virtual stick / swipe / boost / inventory / heli / place / teleport.
 */
export class Input {
  /**
   * @param {{
   *   onDir: (dir: any) => void,
   *   onBoost?: (on: boolean) => void,
   *   onInventory?: (slot: number) => void,
   *   onHeli?: () => void,
   *   onAimClick?: (clientX: number, clientY: number) => void,
   *   isTouchUI: () => boolean,
   *   isAiming?: () => boolean,
   * }} opts
   */
  constructor(opts) {
    this.onDir = opts.onDir;
    this.onBoost = opts.onBoost || (() => {});
    this.onInventory = opts.onInventory || (() => {});
    this.onHeli = opts.onHeli || (() => {});
    this.onAimClick = opts.onAimClick || (() => {});
    this.isTouchUI = opts.isTouchUI;
    this.isAiming = opts.isAiming || (() => false);
    this.enabled = false;

    this._stickBase = document.getElementById("stick-base");
    this._stickKnob = document.getElementById("stick-knob");
    this._touchZone = document.getElementById("touch-zone");
    this._boostBtn = document.getElementById("btn-boost");
    this._heliBtn = document.getElementById("btn-heli");

    this._pointerId = null;
    this._originX = 0;
    this._originY = 0;
    this._swiping = false;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    window.addEventListener("keydown", this._onKeyDown, { passive: false });
    window.addEventListener("keyup", this._onKeyUp, { passive: false });
    window.addEventListener("pointerdown", this._onPointerDown, { passive: false });
    window.addEventListener("pointermove", this._onPointerMove, { passive: false });
    window.addEventListener("pointerup", this._onPointerUp, { passive: false });
    window.addEventListener("pointercancel", this._onPointerUp, { passive: false });

    this._boostBtn?.addEventListener("pointerdown", (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      this.onBoost(true);
      this._boostBtn?.classList.add("is-active");
    });
    this._boostBtn?.addEventListener("pointerup", () => {
      this.onBoost(false);
      this._boostBtn?.classList.remove("is-active");
    });
    this._boostBtn?.addEventListener("pointerleave", () => {
      this.onBoost(false);
      this._boostBtn?.classList.remove("is-active");
    });

    this._heliBtn?.addEventListener("pointerdown", (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      this.onHeli();
    });
  }

  setEnabled(on) {
    this.enabled = on;
    this._syncTouchVis();
    if (!on) this.onBoost(false);
  }

  setHeliVisible(on) {
    if (!this._heliBtn) return;
    if (on && this.enabled && this.isTouchUI()) this._heliBtn.classList.remove("hidden");
    else if (!this.isTouchUI()) this._heliBtn.classList.add("hidden");
    else if (!on) this._heliBtn.classList.add("hidden");
    this._heliAvailable = on;
  }

  _syncTouchVis() {
    const touch = this.isTouchUI();
    if (this._touchZone) {
      if (this.enabled && touch) this._touchZone.classList.remove("hidden");
      else this._touchZone.classList.add("hidden");
    }
    if (this._boostBtn) {
      if (this.enabled && touch) this._boostBtn.classList.remove("hidden");
      else this._boostBtn.classList.add("hidden");
    }
    if (this._heliBtn) {
      if (this.enabled && touch && this._heliAvailable) this._heliBtn.classList.remove("hidden");
      else this._heliBtn.classList.add("hidden");
    }
    this._resetStick();
  }

  onResize() {
    this._syncTouchVis();
  }

  _onKeyDown(e) {
    if (!this.enabled) return;
    if (this.isAiming()) {
      if (e.key === "Escape") {
        e.preventDefault();
        this.onAimClick(-1, -1); // cancel signal via out-of-bounds handled by caller
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === " " || k === "shift") {
      e.preventDefault();
      this.onBoost(true);
      return;
    }
    if (k === "h") {
      e.preventDefault();
      this.onHeli();
      return;
    }
    if (k >= "1" && k <= "5") {
      e.preventDefault();
      this.onInventory(parseInt(k, 10) - 1);
      return;
    }
    let dir = null;
    if (k === "arrowup" || k === "w") dir = DIRS.UP;
    else if (k === "arrowdown" || k === "s") dir = DIRS.DOWN;
    else if (k === "arrowleft" || k === "a") dir = DIRS.LEFT;
    else if (k === "arrowright" || k === "d") dir = DIRS.RIGHT;
    if (!dir) return;
    e.preventDefault();
    this.onDir(dir);
  }

  _onKeyUp(e) {
    if (!this.enabled) return;
    const k = e.key.toLowerCase();
    if (k === " " || k === "shift") {
      e.preventDefault();
      this.onBoost(false);
    }
  }

  _onPointerDown(e) {
    if (!this.enabled) return;
    if (e.target instanceof HTMLElement) {
      // Only block intentional UI controls — empty inventory slots use pointer-events:none
      const block = e.target.closest(
        "button:not(:disabled), input, label, .panel, .gear-slot, #minimap, .lb-toggle"
      );
      if (block) return;
    }
    if (this.isAiming()) {
      this.onAimClick(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }
    this._pointerId = e.pointerId;
    this._originX = e.clientX;
    this._originY = e.clientY;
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
    if (this.isAiming()) return;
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
      const dir =
        Math.abs(dx) > Math.abs(dy)
          ? dx > 0
            ? DIRS.RIGHT
            : DIRS.LEFT
          : dy > 0
            ? DIRS.DOWN
            : DIRS.UP;
      this.onDir(dir);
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
    // Keep stick clear of inventory / boost / heli on the right and bottom center
    const maxRight = window.innerWidth - size - 90;
    const maxBottom = window.innerHeight - size - 120;
    const left = Math.max(8, Math.min(maxRight, x - size / 2));
    const top = Math.max(8, Math.min(maxBottom, y - size / 2));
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
