import { CONFIG } from "./config.js";
import { Game } from "./game.js";
import { Renderer } from "./render.js";
import { Input, isCoarsePointer } from "./input.js";

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("game"));
const overlay = document.getElementById("overlay");
const screenTitle = document.getElementById("screen-title");
const screenOver = document.getElementById("screen-over");
const hud = document.getElementById("hud");
const leaderboardEl = document.getElementById("leaderboard");
const lbToggle = document.getElementById("lb-toggle");
const hudHint = document.getElementById("hud-hint");
const edgeWarnEl = document.getElementById("edge-warn");
const freezeBanner = document.getElementById("freeze-banner");
const nickInput = /** @type {HTMLInputElement} */ (document.getElementById("nickname"));
const btnPlay = document.getElementById("btn-play");
const btnAgain = document.getElementById("btn-again");
const btnMenu = document.getElementById("btn-menu");
const overTitle = document.getElementById("over-title");
const overSub = document.getElementById("over-sub");
const overStats = document.getElementById("over-stats");

const game = new Game();
const renderer = new Renderer(canvas);
const fillById = new Map();

const input = new Input({
  onDir: (dir) => game.setHumanDir(dir),
  isTouchUI: () => isCoarsePointer(),
});

let raf = 0;
let last = 0;
let lbTimer = 0;
let hintTimer = 0;
let showingOver = false;
let lbCollapsed = loadLbCollapsed();

function loadNick() {
  try {
    return localStorage.getItem(CONFIG.nicknameKey) || "";
  } catch {
    return "";
  }
}

function saveNick(n) {
  try {
    localStorage.setItem(CONFIG.nicknameKey, n);
  } catch {
    /* ignore */
  }
}

function loadLbCollapsed() {
  try {
    const v = localStorage.getItem(CONFIG.lbCollapsedKey);
    if (v === null) return true; // default collapsed on small screens
    return v === "1";
  } catch {
    return true;
  }
}

function saveLbCollapsed(v) {
  try {
    localStorage.setItem(CONFIG.lbCollapsedKey, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function syncLbCollapsedUI() {
  if (!leaderboardEl || !lbToggle) return;
  leaderboardEl.classList.toggle("is-collapsed", lbCollapsed);
  lbToggle.setAttribute("aria-expanded", lbCollapsed ? "false" : "true");
  const label = lbToggle.querySelector(".lb-toggle-label");
  if (label) label.textContent = lbCollapsed ? "You" : "Standings";
}

function showTitle() {
  // Keep results acknowledged so the frame loop does not re-open game-over
  showingOver = true;
  overlay?.classList.remove("hidden");
  screenTitle?.classList.remove("hidden");
  screenOver?.classList.add("hidden");
  hud?.classList.add("hidden");
  input.setEnabled(false);
  game.running = false;
}

function play() {
  const nick = (nickInput?.value || "You").trim().slice(0, 12) || "You";
  saveNick(nick);
  if (nickInput) nickInput.value = nick;

  fillById.clear();
  game.start(nick);
  for (const p of game.players) fillById.set(p.id, p.skin.fill);
  renderer.setPalette(fillById, game.players);

  overlay?.classList.add("hidden");
  screenOver?.classList.add("hidden");
  hud?.classList.remove("hidden");
  input.setEnabled(true);
  showingOver = false;

  renderer.resize();
  renderer.terrainDirty = true;
  if (game.human) renderer.follow(game.human.x, game.human.y, true);

  if (hudHint) {
    hudHint.textContent = isCoarsePointer()
      ? "Drag to steer — close a loop to claim"
      : "Arrows / WASD — close a loop to claim";
    hudHint.classList.add("show");
  }
  hintTimer = 3800;
  syncLbCollapsedUI();
  updateLeaderboard(true);
}

function showOver() {
  if (showingOver) return;
  showingOver = true;
  input.setEnabled(false);
  overlay?.classList.remove("hidden");
  screenTitle?.classList.add("hidden");
  screenOver?.classList.remove("hidden");

  const victory = game.overKind === "victory";
  if (overTitle) overTitle.textContent = victory ? "Grid claimed" : "Knocked out";
  if (overSub) overSub.textContent = game.overReason || "";

  const pct = game.human ? ((game.human.cellsOwned / game.totalCells) * 100).toFixed(1) : "0.0";
  const peak = game.humanPeakPct.toFixed(1);
  const kills = game.human?.kills ?? 0;
  const secs = Math.round(game.elapsedMs() / 1000);

  if (overStats) {
    overStats.innerHTML = `
      <div class="stat"><span class="label">Owned</span><span class="value">${pct}%</span></div>
      <div class="stat"><span class="label">Peak</span><span class="value">${peak}%</span></div>
      <div class="stat"><span class="label">Cuts</span><span class="value">${kills}</span></div>
      <div class="stat"><span class="label">Time</span><span class="value">${secs}s</span></div>
    `;
  }
}

function updateLeaderboard(force = false) {
  if (!leaderboardEl) return;
  const rows = game.leaderboard().slice(0, 6);
  leaderboardEl.innerHTML = rows
    .map(
      (r) => `
      <div class="lb-row${r.you ? " you" : ""}">
        <span class="lb-swatch" style="background:${r.color}"></span>
        <span class="lb-name">${escapeHtml(r.name)}</span>
        <span class="lb-score">${r.pct.toFixed(1)}%</span>
      </div>`
    )
    .join("");
  void force;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  if (!last) last = ts;
  const dt = Math.min(50, ts - last);
  last = ts;

  if (game.running || (!game.over && game.players.length)) {
    game.update(dt);
  } else if (game.players.length) {
    game.effects.update(dt / 1000);
  }

  if (game.over && !showingOver) showOver();

  if (game.human) renderer.follow(game.human.x, game.human.y, false);

  const edgeDist = game.humanEdgeDistance();
  renderer.draw({
    grid: game.grid,
    players: game.players,
    fillById,
    effects: game.effects,
    focus: game.human,
    edgeDist,
  });

  if (edgeWarnEl) {
    const show =
      game.running &&
      !game.over &&
      game.freezeTicks <= 0 &&
      game.human?.alive &&
      edgeDist <= CONFIG.edgeWarnCells;
    edgeWarnEl.classList.toggle("hidden", !show);
    edgeWarnEl.classList.toggle("is-urgent", show && edgeDist <= 2);
  }

  lbTimer -= dt;
  if (lbTimer <= 0 && game.players.length) {
    lbTimer = 200;
    updateLeaderboard();
  }

  if (hintTimer > 0) {
    hintTimer -= dt;
    if (hintTimer <= 0) hudHint?.classList.remove("show");
  }

  if (freezeBanner) {
    if (game.running && game.freezeTicks > 0) {
      freezeBanner.classList.remove("hidden");
      freezeBanner.textContent = game.freezeTicks > 6 ? "Get ready" : "Go!";
    } else {
      freezeBanner.classList.add("hidden");
    }
  }
}

function onResize() {
  renderer.resize();
  input.onResize();
  if (game.human) renderer.follow(game.human.x, game.human.y, true);
}

lbToggle?.addEventListener("click", () => {
  lbCollapsed = !lbCollapsed;
  saveLbCollapsed(lbCollapsed);
  syncLbCollapsedUI();
});

btnPlay?.addEventListener("click", () => play());
btnAgain?.addEventListener("click", () => play());
btnMenu?.addEventListener("click", () => showTitle());
nickInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") play();
});

window.addEventListener("resize", onResize);

/** Test / debug hook for headless playtests — not required for play. */
window.__TURFLOOP_GAME__ = game;

nickInput.value = loadNick();
syncLbCollapsedUI();
onResize();
showTitle();
raf = requestAnimationFrame(frame);

game.grid.clear();
renderer.rebuildTerrain(game.grid, fillById);
renderer.draw({
  grid: game.grid,
  players: [],
  fillById,
  effects: game.effects,
  focus: null,
  edgeDist: 99,
});
