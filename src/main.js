import {
  CONFIG,
  TEAM,
  GEAR_ITEMS,
  UPGRADE_ITEMS,
  LOADOUT_POWER_CHOICES,
  prefersReducedMotion,
  shopItemsByKind,
} from "./config.js";
import { Game } from "./game.js";
import { Renderer } from "./render.js";
import { Input, isCoarsePointer } from "./input.js";
import { POWERUP_DEFS } from "./powerups.js";
import { LOBBY_TIP_LINES } from "./tips.js";
import {
  loadCoins,
  saveCoins,
  addCoins,
  coinsForRound,
  loadEquipped,
  cosmeticColors,
  buyItem,
  equipItem,
  loadOwnedCosmetics,
  buyGear,
  buyUpgrade,
  loadGearStash,
  loadUpgrades,
  loadLoadout,
  saveLoadout,
  loadoutSlotCount,
} from "./economy.js";
import { startOnlinePresence, stopOnlinePresence } from "./net/online.js";
import { MultiplayerSession } from "./net/session.js";
import { dirName } from "./net/codec.js";
import {
  canOpenShop,
  normalizeMode,
  normalizeNetwork,
  shouldConnectOnline,
  shouldShowPlayingCount,
  lobbyStatusLabel,
  CONNECT_FAIL_NOTICE,
} from "./menu.js";

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("game"));
const minimap = /** @type {HTMLCanvasElement} */ (document.getElementById("minimap"));
const minimapCtx = minimap?.getContext("2d");
const overlay = document.getElementById("overlay");
const screenTitle = document.getElementById("screen-title");
const screenOver = document.getElementById("screen-over");
const screenShop = document.getElementById("screen-shop");
const hud = document.getElementById("hud");
const leaderboardEl = document.getElementById("leaderboard");
const lbToggle = document.getElementById("lb-toggle");
const hudHint = document.getElementById("hud-hint");
const edgeWarnEl = document.getElementById("edge-warn");
const freezeBanner = document.getElementById("freeze-banner");
const teleportBanner = document.getElementById("teleport-banner");
const placeBanner = document.getElementById("place-banner");
const nickInput = /** @type {HTMLInputElement} */ (document.getElementById("nickname"));
const btnPlay = document.getElementById("btn-play");
const btnAgain = document.getElementById("btn-again");
const btnMenu = document.getElementById("btn-menu");
const btnShop = document.getElementById("btn-shop");
const btnShopBack = document.getElementById("btn-shop-back");
const btnOverShop = document.getElementById("btn-over-shop");
const overTitle = document.getElementById("over-title");
const overSub = document.getElementById("over-sub");
const overStats = document.getElementById("over-stats");
const boostFill = document.getElementById("boost-fill");
const inventoryEl = document.getElementById("inventory");
const gearBarEl = document.getElementById("gear-bar");
const pickupToastEl = document.getElementById("pickup-toast");
const statusPills = document.getElementById("status-pills");
const coinCountEl = document.getElementById("coin-count");
const shopCoinsEl = document.getElementById("shop-coins");
const shopListEl = document.getElementById("shop-list");
const overCoinsEl = document.getElementById("over-coins");
const coinBreakdownEl = document.getElementById("coin-breakdown");
const howtoPanel = document.getElementById("howto-panel");
const btnHowto = document.getElementById("btn-howto");
const btnHowtoClose = document.getElementById("btn-howto-close");
const lobbyTipEl = document.getElementById("lobby-tip");
const netStatusEl = document.getElementById("net-status");
const playingLine = document.getElementById("playing-line");
const connectNoticeEl = document.getElementById("connect-notice");
/** @type {number} */
let onlinePresenceCount = 0;

const game = new Game();
const renderer = new Renderer(canvas);
const fillById = new Map();
/** @type {MultiplayerSession | null} */
let mp = null;
let mpActive = false;

let selectedMode = loadMode();
let selectedNetwork = loadNetwork();
let shopTab = "cosmetics";
/** @type {ReturnType<typeof setTimeout> | 0} */
let connectNoticeTimer = 0;
/** @type {"title" | "over"} */
let shopReturn = "title";
let raf = 0;
let last = 0;
let hintTimer = 0;
let showingOver = false;
/** Prevent double-awarding if showOver is re-entered after visiting shop. */
let overCoinsAwarded = false;
let coinCountRaf = 0;
let lbCollapsed = loadLbCollapsed();
let lobbyTipIndex = 0;
let lobbyTipTimer = 0;
let minimapTimer = 0;
let hudSyncTimer = 0;
/** Lightweight looping demo behind the lobby. */
let lobbyDemo = false;
let lobbyDemoPaused = false;
/** @type {ReturnType<typeof setTimeout> | 0} */
let pickupToastTimer = 0;
let pickupToastHideTimer = 0;
let freshSlot = -1;
let freshSlotUntil = 0;
/** @type {ReturnType<typeof setTimeout> | 0} */
let devEndTimer = 0;
/** @type {number[]} debug frame draw costs (ms) */
const _drawCosts = [];
let _perfSampleLeft = 0;

/**
 * Dev-only URL flags.
 * Supports `?dev=coins`, `?dev=endround`, `?dev=coins,endround`, and
 * `?dev=coins&dev=endround` (getAll + comma-split). Off by default.
 */
function readDevFlags() {
  try {
    const params = new URLSearchParams(location.search);
    const flags = new Set();
    for (const raw of params.getAll("dev")) {
      for (const part of String(raw).toLowerCase().split(/[,+|/\s]+/)) {
        const s = part.trim();
        if (s) flags.add(s);
      }
    }
    return {
      coins: flags.has("coins"),
      endround: flags.has("endround"),
    };
  } catch {
    return { coins: false, endround: false };
  }
}

const DEV = readDevFlags();

function applyDevCoinGrant() {
  if (!DEV.coins) return;
  const cur = loadCoins();
  if (cur < 200) saveCoins(200);
}

function clearDevEndTimer() {
  if (devEndTimer) {
    clearTimeout(devEndTimer);
    devEndTimer = 0;
  }
}

function armDevEndRound() {
  clearDevEndTimer();
  if (!DEV.endround) return;
  devEndTimer = setTimeout(() => {
    devEndTimer = 0;
    if (!game.running || game.over) return;
    game.endRound("timeup", "Dev endround (10s).");
  }, 10_000);
}

function netSend(partial) {
  if (mpActive && mp && !mp.isHost) {
    mp.sendInput(partial);
    return true;
  }
  return false;
}

const input = new Input({
  onDir: (dir) => {
    game.setHumanDir(dir);
    netSend({ dir: dirName(dir), boost: !!game.human?.wantBoost });
  },
  onBoost: (on) => {
    game.setHumanBoost(on);
    netSend({ dir: dirName(game.human?.dir), boost: !!on });
  },
  onInventory: (slot) => {
    if (netSend({ slot, dir: dirName(game.human?.dir), boost: !!game.human?.wantBoost })) {
      /* host applies via broadcast; client waits for snap */
    } else {
      game.activateInventorySlot(slot);
    }
    syncInventory();
  },
  onHeli: () => {
    if (!netSend({ heli: true, dir: dirName(game.human?.dir) })) {
      game.toggleHelicopter();
    }
    syncMeters();
  },
  onAimClick: (cx, cy) => {
    if (cx < 0) {
      game.cancelTeleport();
      game.cancelPlace();
      return;
    }
    const cell = renderer.screenToCell(cx, cy);
    if (game.teleportPicker) {
      if (!netSend({ tp: [cell.x, cell.y] })) game.confirmTeleport(cell.x, cell.y);
    } else if (game.placeMode) {
      const kind = game.placeMode.kind;
      if (!netSend({ place: kind, placeAt: [cell.x, cell.y] })) {
        game.confirmPlace(cell.x, cell.y);
      }
      syncGearBar();
    }
  },
  isTouchUI: () => isCoarsePointer(),
  isAiming: () => !!(game.teleportPicker || game.placeMode),
});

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
    if (v === null) return true;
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
function loadMode() {
  try {
    return normalizeMode(localStorage.getItem(CONFIG.modeKey));
  } catch {
    return "individual";
  }
}
function saveMode(m) {
  try {
    localStorage.setItem(CONFIG.modeKey, normalizeMode(m));
  } catch {
    /* ignore */
  }
}
function loadNetwork() {
  try {
    return normalizeNetwork(localStorage.getItem(CONFIG.networkKey));
  } catch {
    return "online";
  }
}
function saveNetwork(n) {
  try {
    localStorage.setItem(CONFIG.networkKey, normalizeNetwork(n));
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

function syncModeUI() {
  document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
    const on = btn.getAttribute("data-mode") === selectedMode;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function syncPlayingLine() {
  if (!playingLine) return;
  const offline = !shouldShowPlayingCount(selectedNetwork);
  playingLine.classList.toggle("is-offline", offline);
  playingLine.classList.remove("hidden");
  playingLine.textContent = lobbyStatusLabel(selectedNetwork, onlinePresenceCount);
}

function syncNetworkUI() {
  document.querySelectorAll(".mode-btn[data-network]").forEach((btn) => {
    const on = btn.getAttribute("data-network") === selectedNetwork;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  syncPlayingLine();
}

function applyPresenceForLobby() {
  if (shouldConnectOnline(selectedNetwork) && !document.hidden) {
    startOnlinePresence((n) => {
      onlinePresenceCount = Number(n) || 0;
      syncPlayingLine();
      if (!mpActive && !game.running) updateNetStatus();
    });
  } else {
    stopOnlinePresence();
    onlinePresenceCount = 0;
    syncPlayingLine();
  }
  updateNetStatus();
}

function showConnectNotice(text) {
  if (!connectNoticeEl) return;
  connectNoticeEl.textContent = text;
  connectNoticeEl.classList.remove("hidden");
  clearTimeout(connectNoticeTimer);
  connectNoticeTimer = setTimeout(() => {
    connectNoticeTimer = 0;
    connectNoticeEl.classList.add("hidden");
    connectNoticeEl.textContent = "";
  }, 3200);
}

function hideConnectNotice() {
  clearTimeout(connectNoticeTimer);
  connectNoticeTimer = 0;
  connectNoticeEl?.classList.add("hidden");
  if (connectNoticeEl) connectNoticeEl.textContent = "";
}

function refreshCoinsUI() {
  const c = loadCoins();
  if (coinCountEl) coinCountEl.textContent = String(c);
  if (shopCoinsEl) shopCoinsEl.textContent = String(c);
}

function applyCosmetics(skin) {
  const cols = cosmeticColors(loadEquipped());
  skin.head = cols.head;
  skin.trail = cols.trail;
  return skin;
}

function applyHumanHat(player) {
  if (!player) return;
  const cols = cosmeticColors(loadEquipped());
  player.hat = cols.hat || "none";
}

function stopLobbyDemoFlags() {
  lobbyDemo = false;
  lobbyDemoPaused = false;
  game.lobbyIdle = false;
  screenTitle?.classList.remove("is-ready");
}

/** Tear down the idle demo before starting a real match. Safe to call when already stopped. */
function stopLobbyDemo() {
  const wasDemo = lobbyDemo || game.lobbyIdle;
  stopLobbyDemoFlags();
  if (!wasDemo) return;
  // Only wipe when we were actually in the lobby demo — never after a real start.
  game.running = false;
  game.over = false;
  game.players.length = 0;
  game.human = null;
}

function startLobbyDemo() {
  if (mpActive) return;
  const reduced = prefersReducedMotion();
  game.multiplayer = false;
  game.lobbyIdle = true;
  game.start("Demo", {
    seed: (Math.random() * 1e9) | 0,
    botCount: 5,
    freezeTicks: 0,
    skipStructures: true,
    skipLoadout: true,
    keepLobbyIdle: true,
  });
  // Park the local seat so bots own the show — clear its starter blot so it
  // doesn't sit as a huge static territory behind the lobby stack.
  if (game.human) {
    game.human.alive = false;
    game.human.respawnAt = 0;
    if (game.human.territoryId) {
      game.grid.clearOwner(game.human.territoryId);
      game.human.cellsOwned = 0;
    }
  }
  lobbyDemo = true;
  lobbyDemoPaused = reduced || document.hidden;
  renderer.resize();
  // Slightly wider lobby view so multiple territories read as motion, not one blot.
  renderer.cell = Math.max(9, renderer.cell * 0.82);
  renderer.ensureTerrain();
  renderer.terrainDirty = true;
  refreshPalette();
  followLobbyDemoCamera(true);
  if (lobbyDemoPaused) {
    // Nudge bots a bit so a static frame still shows trails/claims.
    for (let i = 0; i < 80 && !reduced; i++) game.step();
    game.advanceVisuals(0);
  } else {
    for (let i = 0; i < 48; i++) game.step();
  }
  requestAnimationFrame(() => screenTitle?.classList.add("is-ready"));
}

function followLobbyDemoCamera(snap = false) {
  const bots = game.players.filter((p) => p.alive && p.isBot);
  if (!bots.length) return;
  let x = 0;
  let y = 0;
  for (const b of bots) {
    x += b.drawX ?? b.x;
    y += b.drawY ?? b.y;
  }
  x /= bots.length;
  y /= bots.length;
  renderer.follow(x, y, snap);
}

function showTitle() {
  showingOver = false;
  overCoinsAwarded = false;
  cancelCoinCountUp();
  clearDevEndTimer();
  overlay?.classList.remove("hidden");
  screenTitle?.classList.remove("hidden");
  screenOver?.classList.add("hidden");
  screenShop?.classList.add("hidden");
  hud?.classList.add("hidden");
  input.setEnabled(false);
  closeHowto();
  if (mp) {
    mp.leave();
    mp = null;
  }
  mpActive = false;
  game.multiplayer = false;
  refreshCoinsUI();
  hideConnectNotice();
  syncNetworkUI();
  applyPresenceForLobby();
  showLobbyTip(true);
  startLobbyDemo();
}

function openHowto() {
  howtoPanel?.classList.remove("hidden");
  btnHowto?.setAttribute("aria-expanded", "true");
  btnHowtoClose?.focus();
}

function closeHowto() {
  const hadFocus = !!howtoPanel && howtoPanel.contains(document.activeElement);
  howtoPanel?.classList.add("hidden");
  btnHowto?.setAttribute("aria-expanded", "false");
  if (hadFocus) btnHowto?.focus();
}

function reopenOverScreen() {
  overlay?.classList.remove("hidden");
  screenTitle?.classList.add("hidden");
  screenShop?.classList.add("hidden");
  screenOver?.classList.remove("hidden");
  showingOver = true;
}

function cancelCoinCountUp() {
  if (coinCountRaf) {
    cancelAnimationFrame(coinCountRaf);
    coinCountRaf = 0;
  }
}

/**
 * Satisfying count-up for the end-of-round total. Snaps instantly when reduced motion is on.
 * @param {HTMLElement | null} el
 * @param {number} target
 */
function animateCoinCountUp(el, target) {
  cancelCoinCountUp();
  if (!el) return;
  const goal = Math.max(0, target | 0);
  if (prefersReducedMotion() || goal === 0) {
    el.textContent = `+${goal}`;
    return;
  }
  const start = performance.now();
  const dur = Math.min(1100, 420 + goal * 16);
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = `+${Math.round(goal * eased)}`;
    if (t < 1) coinCountRaf = requestAnimationFrame(step);
    else {
      el.textContent = `+${goal}`;
      coinCountRaf = 0;
    }
  };
  coinCountRaf = requestAnimationFrame(step);
}

function humanPlacement() {
  const rows = game.leaderboard();
  const idx = rows.findIndex((r) => r.you);
  return idx >= 0 ? idx + 1 : 0;
}

function renderCoinBreakdown(parts) {
  if (!coinBreakdownEl) return;
  /** @type {[string, number][]} */
  const rows = [
    ["Played", parts.play],
    ["Land claimed", parts.land],
    ["Knockouts", parts.cuts],
    ["Time survived", parts.time],
    ["Placement", parts.place],
  ];
  if (parts.victory) rows.push(["Victory", parts.victory]);
  coinBreakdownEl.innerHTML = rows
    .filter(([, n]) => n > 0)
    .map(
      ([label, n]) =>
        `<li><span>${escapeHtml(label)}</span><span>+${n}</span></li>`
    )
    .join("");
}

function setNetStatus(text) {
  if (netStatusEl) netStatusEl.textContent = text;
}

function updateNetStatus() {
  if (!netStatusEl) return;
  if (mpActive && mp?.isHost) netStatusEl.textContent = "Live · you are host";
  else if (mpActive) netStatusEl.textContent = "Live · synced";
  else if (game.running && !lobbyDemo) netStatusEl.textContent = "Offline · solo bots";
  else if (shouldConnectOnline(selectedNetwork)) netStatusEl.textContent = "Online matchmaking ready";
  else netStatusEl.textContent = "Offline · solo bots";
}

let _paletteTick = 0;
function refreshPaletteSparse() {
  if ((++_paletteTick & 7) !== 0) return;
  for (const p of game.players) {
    if (!fillById.has(p.territoryId)) {
      fillById.set(p.territoryId, p.skin.fill);
      renderer.setPalette(fillById, game.players);
      renderer.terrainDirty = true;
    }
  }
}

/**
 * Shop is menu-only — never mid-match. Lobby idle demo still has running=true.
 * @param {"title" | "over"} [from]
 */
function showShop(from = "title") {
  if (!canOpenShop(game)) return;
  shopReturn = from === "over" ? "over" : "title";
  cancelCoinCountUp();
  overlay?.classList.remove("hidden");
  screenTitle?.classList.add("hidden");
  screenOver?.classList.add("hidden");
  screenShop?.classList.remove("hidden");
  hud?.classList.add("hidden");
  input.setEnabled(false);
  renderShop();
  refreshCoinsUI();
  btnShopBack?.focus();
}

// Expose for browser QA / regression checks.
window.__TURFLOOP_CAN_OPEN_SHOP__ = () => canOpenShop(game);
window.__TURFLOOP_SHOW_SHOP__ = (from = "title") => showShop(from);

function closeShop() {
  if (shopReturn === "over" && showingOver) reopenOverScreen();
  else showTitle();
}

function renderShop() {
  if (!shopListEl) return;
  const coins = loadCoins();
  document.querySelectorAll(".shop-tab").forEach((t) => {
    const on = t.getAttribute("data-tab") === shopTab;
    t.classList.toggle("is-active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
  });
  const gearIcons = { sentry: "⬡", turret: "◎", wall: "▬", mine: "✦", scout: "⌁" };
  const upgradeIcons = { mine_detector: "⌁", helicopter: "✈", rally_flag: "⚑", loadout_slots: "▣" };
  if (shopTab === "cosmetics") {
    const owned = loadOwnedCosmetics();
    const eq = loadEquipped();
    /** @param {{ id: string, name: string, cost: number, preview: string, desc?: string }} item */
    const cosmeticCard = (item) => {
      const have = owned.has(item.id);
      const equipped = eq.head === item.id || eq.trail === item.id;
      const canBuy = have || item.cost <= coins;
      const status = equipped ? "Equipped" : have ? "Owned" : "";
      const action = equipped ? "Equipped" : have ? "Equip" : "Buy";
      const locked = !have && item.cost > coins;
      const price = have
        ? ""
        : `<span class="shop-price">${item.cost ? `${item.cost} coins` : "Free"}</span>`;
      return `<div class="shop-item${have ? " is-owned" : ""}${equipped ? " is-equipped" : ""}${locked ? " is-locked" : ""}" data-item="${item.id}" role="listitem">
        <span class="shop-swatch" style="background:${item.preview}" title="${escapeHtml(item.name)}"></span>
        <div class="shop-meta">
          <strong>${escapeHtml(item.name)}</strong>
          <div class="shop-meta-row">
            ${price}
            ${status ? `<span class="shop-status">${escapeHtml(status)}</span>` : ""}
          </div>
          <span class="shop-desc">${escapeHtml(item.desc || "")}</span>
        </div>
        <button type="button" class="btn btn-ghost shop-action" data-kind="cosmetic" data-id="${item.id}" data-have="${have ? 1 : 0}" ${equipped ? "disabled" : ""} ${locked ? 'disabled aria-disabled="true"' : ""} ${!canBuy && !have ? "disabled" : ""}>
          ${action}
        </button>
      </div>`;
    };
    shopListEl.innerHTML =
      `<div class="shop-section-label">Heads</div>` +
      shopItemsByKind("head").map(cosmeticCard).join("") +
      `<div class="shop-section-label">Trails</div>` +
      shopItemsByKind("trail").map(cosmeticCard).join("");
  } else if (shopTab === "gear") {
    const stash = loadGearStash();
    shopListEl.innerHTML = GEAR_ITEMS.map((item) => {
      const owned = stash[item.id] || 0;
      const locked = item.cost > coins;
      return `<div class="shop-item${owned ? " is-owned" : ""}${locked ? " is-locked" : ""}" data-item="${item.id}" role="listitem">
        <span class="shop-swatch shop-icon" title="${escapeHtml(item.name)}">${gearIcons[item.id] || "?"}</span>
        <div class="shop-meta">
          <strong>${escapeHtml(item.name)}</strong>
          <div class="shop-meta-row">
            <span class="shop-price">${item.cost} coins</span>
            <span class="shop-status">Owned ×${owned}</span>
          </div>
          <span class="shop-desc">${escapeHtml(item.desc)}</span>
        </div>
        <button type="button" class="btn btn-ghost shop-action" data-kind="gear" data-id="${item.id}" ${locked ? 'disabled aria-disabled="true"' : ""}>Buy</button>
      </div>`;
    }).join("");
  } else if (shopTab === "upgrades") {
    const ups = loadUpgrades();
    shopListEl.innerHTML = UPGRADE_ITEMS.map((item) => {
      const tier = ups[/** @type {keyof typeof ups} */ (item.id)] || 0;
      const maxed = tier >= item.maxTier;
      const cost = maxed ? 0 : item.costs[tier];
      const locked = !maxed && cost > coins;
      return `<div class="shop-item${tier ? " is-owned" : ""}${maxed ? " is-equipped" : ""}${locked ? " is-locked" : ""}" data-item="${item.id}" role="listitem">
        <span class="shop-swatch shop-icon" title="${escapeHtml(item.name)}">${upgradeIcons[item.id] || "▲"}</span>
        <div class="shop-meta">
          <strong>${escapeHtml(item.name)}</strong>
          <div class="shop-meta-row">
            <span class="shop-price">${maxed ? "Maxed" : `${cost} coins`}</span>
            <span class="shop-status">Level ${tier}/${item.maxTier}</span>
          </div>
          <span class="shop-desc">${escapeHtml(item.desc)}</span>
        </div>
        <button type="button" class="btn btn-ghost shop-action" data-kind="upgrade" data-id="${item.id}" ${maxed || locked ? 'disabled aria-disabled="true"' : ""}>
          ${maxed ? "Max" : "Upgrade"}
        </button>
      </div>`;
    }).join("");
  } else {
    const slots = loadoutSlotCount();
    const loadout = loadLoadout();
    if (slots <= 0) {
      shopListEl.innerHTML = `<p class="tagline">Buy Loadout slots under Upgrades to pre-equip power-ups.</p>`;
      return;
    }
    shopListEl.innerHTML =
      `<p class="tagline">Pick up to ${slots} starter power-up(s).</p>` +
      LOADOUT_POWER_CHOICES.map((id) => {
        const def = POWERUP_DEFS[id];
        const on = loadout.includes(id);
        return `<div class="shop-item${on ? " is-equipped" : ""}" data-item="${id}" role="listitem">
          <span class="shop-swatch shop-icon" style="background:${def?.color || "#444"}" title="${escapeHtml(def?.label || id)}">${def?.icon || "?"}</span>
          <div class="shop-meta">
            <strong>${escapeHtml(def?.label || id)}</strong>
            <div class="shop-meta-row">
              <span class="shop-price">Loadout</span>
              <span class="shop-status">${on ? "Selected" : "Available"}</span>
            </div>
            <span class="shop-desc">${escapeHtml(def?.desc || "")}</span>
          </div>
          <button type="button" class="btn btn-ghost shop-action" data-kind="loadout" data-id="${id}" data-on="${on ? 1 : 0}">
            ${on ? "Selected" : "Select"}
          </button>
        </div>`;
      }).join("");
  }
}

function flashShopPurchase(id) {
  const card = shopListEl?.querySelector(`[data-item="${CSS.escape(id)}"]`);
  if (!(card instanceof HTMLElement)) return;
  card.classList.remove("is-purchased");
  // Force reflow so the animation can replay.
  void card.offsetWidth;
  card.classList.add("is-purchased");
}

function refreshPalette(opts = {}) {
  fillById.clear();
  for (const p of game.players) {
    // Cosmetics only when requested (solo / first host spawn) — never on every
    // host-migration refresh, or mid-match skin/trail colors get wiped.
    if (opts.applyCosmetics && p.isHuman && p === game.human) {
      applyCosmetics(p.skin);
      applyHumanHat(p);
    }
    if (game.mode === "team" && p.team) {
      const t = TEAM[p.team];
      p.skin.fill = t.fill;
      p.skin.trail = t.trail;
      p.skin.head = t.head;
      p.skin.lip = t.lip;
      fillById.set(p.territoryId, t.fill);
    } else {
      fillById.set(p.territoryId, p.skin.fill);
    }
  }
  renderer.setPalette(fillById, game.players);
}

function enterArena() {
  // Flags only — Play already wiped the demo before bootstrapping the match.
  stopLobbyDemoFlags();
  closeHowto();
  overlay?.classList.add("hidden");
  screenOver?.classList.add("hidden");
  screenShop?.classList.add("hidden");
  hud?.classList.remove("hidden");
  input.setEnabled(true);
  showingOver = false;
  overCoinsAwarded = false;
  cancelCoinCountUp();
  armDevEndRound();

  renderer.resize();
  renderer.terrainDirty = true;
  if (game.human) {
    applyHumanHat(game.human);
    renderer.follow(game.human.x, game.human.y, true);
  }

  if (hudHint) {
    hudHint.textContent = isCoarsePointer()
      ? "Drag to steer · hold BOOST"
      : "WASD · Space boost · H heli · 1–5 powers";
    hudHint.classList.add("show");
  }
  hintTimer = 4200;
  syncLbCollapsedUI();
  updateLeaderboard();
  syncInventory();
  syncGearBar();
  const ups = loadUpgrades();
  input.setHeliVisible(ups.helicopter > 0);
  updateNetStatus();
  if (_perfSampleLeft <= 0) _perfSampleLeft = 5000;
}

async function play() {
  const nick = (nickInput?.value || "You").trim().slice(0, 12) || "You";
  saveNick(nick);
  if (nickInput) nickInput.value = nick;
  saveMode(selectedMode);
  saveNetwork(selectedNetwork);
  stopLobbyDemo();
  closeHowto();
  hideConnectNotice();

  const wantOnline = shouldConnectOnline(selectedNetwork);
  if (btnPlay) {
    btnPlay.disabled = true;
    btnPlay.textContent = wantOnline ? "Connecting…" : "Starting…";
  }

  if (mp) {
    await mp.leave();
    mp = null;
  }
  mpActive = false;
  game.multiplayer = false;

  // Offline: solo bots only — never open Supabase Realtime.
  if (!wantOnline) {
    stopOnlinePresence();
    setNetStatus("Offline · solo bots");
    game.start(nick, { mode: selectedMode });
    refreshPalette({ applyCosmetics: true });
    enterArena();
    if (btnPlay) {
      btnPlay.disabled = false;
      btnPlay.textContent = "Play";
    }
    return;
  }

  setNetStatus("Connecting…");
  mp = new MultiplayerSession(game, {
    onStatus: (s) => {
      if (s === "host") setNetStatus("Live · you are host");
      else if (s === "client") setNetStatus("Live · synced");
      else if (s === "connecting") setNetStatus("Connecting…");
      else if (s === "offline") setNetStatus("Offline · solo bots");
      else updateNetStatus();
    },
    onHostChange: () => {
      refreshPalette();
      renderer.terrainDirty = true;
    },
  });

  let joined = false;
  try {
    joined = await mp.join({ nick, mode: selectedMode });
  } catch (err) {
    console.warn("[turfloop] join failed", err);
    joined = false;
  }

  let fellBackOffline = false;
  if (joined) {
    mpActive = true;
    game.multiplayer = true;
    if (mp.isHost) {
      // Host already bootstrapped inside join
    } else if (!game.players.length) {
      // Should have snapshot; if empty, solo fallback
      await mp.leave();
      mp = null;
      mpActive = false;
      game.multiplayer = false;
      game.start(nick, { mode: selectedMode });
      setNetStatus("Offline · solo bots");
      fellBackOffline = true;
    }
    // Ask host for a fresh snap
    mp?.channel?.send({
      type: "broadcast",
      event: "hello",
      payload: { peerId: mp.peerId, nick },
    });
  } else {
    await mp.leave();
    mp = null;
    mpActive = false;
    game.multiplayer = false;
    game.start(nick, { mode: selectedMode });
    setNetStatus("Offline · solo bots");
    fellBackOffline = true;
  }

  refreshPalette({ applyCosmetics: !mpActive || !!mp?.isHost });
  enterArena();
  if (fellBackOffline) showConnectNotice(CONNECT_FAIL_NOTICE);
  if (btnPlay) {
    btnPlay.disabled = false;
    btnPlay.textContent = "Play";
  }
  if (btnAgain) {
    btnAgain.disabled = false;
    btnAgain.textContent = "Play again";
  }
}

function showOver() {
  if (showingOver) return;
  showingOver = true;
  clearDevEndTimer();
  input.setEnabled(false);
  hud?.classList.add("hidden");
  overlay?.classList.remove("hidden");
  screenTitle?.classList.add("hidden");
  screenShop?.classList.add("hidden");
  screenOver?.classList.remove("hidden");

  const victory = game.overKind === "victory";
  const timeup = game.overKind === "timeup";
  const spectating = game.localOut && !game.over;
  if (overTitle) {
    overTitle.textContent = victory
      ? "Grid claimed"
      : timeup
        ? "Time's up"
        : spectating
          ? "Eliminated"
          : "Knocked out";
  }
  if (overSub) {
    const detail = game.overReason || "";
    overSub.textContent = spectating
      ? `${detail}${detail ? " — " : ""}Spectating until the round ends.`
      : detail;
  }

  const pct = game.human ? ((game.human.cellsOwned / game.totalCells) * 100).toFixed(1) : "0.0";
  const peak = game.humanPeakPct.toFixed(1);
  const kills = game.human?.kills ?? 0;
  const secs = Math.round(game.elapsedMs() / 1000);
  const place = humanPlacement();

  if (!overCoinsAwarded) {
    const award = coinsForRound({
      peakPct: game.humanPeakPct,
      kills,
      secs,
      victory,
      place,
    });
    addCoins(award.total);
    game.coinsEarned = award.total;
    overCoinsAwarded = true;
    renderCoinBreakdown(award.parts);
    animateCoinCountUp(overCoinsEl, award.total);
  } else if (overCoinsEl) {
    overCoinsEl.textContent = `+${game.coinsEarned | 0}`;
  }
  refreshCoinsUI();

  if (overStats) {
    overStats.innerHTML = `
      <div class="stat"><span class="label">Owned</span><span class="value">${pct}%</span></div>
      <div class="stat"><span class="label">Peak</span><span class="value">${peak}%</span></div>
      <div class="stat"><span class="label">Cuts</span><span class="value">${kills}</span></div>
      <div class="stat"><span class="label">Place</span><span class="value">${place || "—"}</span></div>
      <div class="stat"><span class="label">Time</span><span class="value">${secs}s</span></div>
    `;
  }
}

function updateLeaderboard() {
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
}

function syncInventory(flashSlot = -1) {
  if (!inventoryEl || !game.human) return;
  if (flashSlot >= 0) {
    freshSlot = flashSlot;
    freshSlotUntil = performance.now() + 1500;
  }
  const inv = game.human.inventory;
  const now = performance.now();
  const slots = [];
  for (let i = 0; i < CONFIG.inventoryMax; i++) {
    const type = inv[i];
    const def = type ? POWERUP_DEFS[type] : null;
    const title = def ? `${def.label}: ${def.desc}` : `Empty slot ${i + 1}`;
    const fresh = now < freshSlotUntil && i === freshSlot ? " is-fresh" : "";
    slots.push(
      `<button type="button" class="inv-slot${def ? "" : " is-empty"}${fresh}" data-slot="${i}" title="${escapeHtml(title)}" ${def ? "" : "disabled"}>
        <span class="inv-key">${i + 1}</span>
        <span class="inv-icon" style="color:${def?.color || "#666"}">${def?.icon || "·"}</span>
      </button>`
    );
  }
  inventoryEl.innerHTML = slots.join("");
}

function hidePickupToast() {
  if (pickupToastTimer) {
    clearTimeout(pickupToastTimer);
    pickupToastTimer = 0;
  }
  clearTimeout(pickupToastHideTimer);
  pickupToastHideTimer = 0;
  if (!pickupToastEl) return;
  pickupToastEl.classList.add("is-out");
  pickupToastEl.classList.remove("is-in");
  const finish = () => {
    pickupToastHideTimer = 0;
    pickupToastEl.classList.add("hidden");
    pickupToastEl.classList.remove("is-out");
    pickupToastEl.innerHTML = "";
  };
  if (prefersReducedMotion()) finish();
  else pickupToastHideTimer = setTimeout(finish, 180);
}

/**
 * Flat pickup notice. Replaces any active toast so fast pickups stay tidy.
 * @param {{ kind: "got"|"full", type?: string, slot?: number }} notice
 */
function showPickupToast(notice) {
  if (!pickupToastEl) return;
  if (pickupToastTimer) {
    clearTimeout(pickupToastTimer);
    pickupToastTimer = 0;
  }
  clearTimeout(pickupToastHideTimer);
  pickupToastHideTimer = 0;
  let html = "";
  if (notice.kind === "full") {
    html = `<span class="pickup-toast-icon" aria-hidden="true">▣</span>
      <span class="pickup-toast-copy"><strong>Slots full</strong><span>Use a power first</span></span>`;
  } else {
    const def = notice.type ? POWERUP_DEFS[/** @type {keyof typeof POWERUP_DEFS} */ (notice.type)] : null;
    if (!def) return;
    html = `<span class="pickup-toast-icon" style="color:${def.color}" aria-hidden="true">${def.icon}</span>
      <span class="pickup-toast-copy"><strong>${escapeHtml(def.label)}</strong><span>${escapeHtml(def.blurb)}</span></span>`;
  }
  pickupToastEl.innerHTML = html;
  pickupToastEl.classList.remove("hidden", "is-out", "is-in");
  // Force reflow so replace + replay stays crisp.
  void pickupToastEl.offsetWidth;
  pickupToastEl.classList.add("is-in");
  if (typeof notice.slot === "number") syncInventory(notice.slot);
  pickupToastTimer = setTimeout(() => {
    pickupToastTimer = 0;
    hidePickupToast();
  }, 1500);
}

function drainPickupNotices() {
  const q = game.pickupNotices;
  if (!q.length) return;
  // Show the newest notice; earlier ones in the same tick are superseded.
  const last = q[q.length - 1];
  q.length = 0;
  showPickupToast(last);
}

function syncGearBar() {
  if (!gearBarEl) return;
  const stash = loadGearStash();
  const icons = { sentry: "⬡", turret: "◎", wall: "▬", mine: "✦", scout: "⌁" };
  gearBarEl.innerHTML = GEAR_ITEMS.filter((g) => (stash[g.id] || 0) > 0)
    .map(
      (g) => `<button type="button" class="gear-slot" data-gear="${g.id}" title="${escapeHtml(`${g.name}: ${g.desc}`)}">
        <span class="gear-icon">${icons[g.id] || "?"}</span>
        <span class="gear-count">${stash[g.id]}</span>
      </button>`
    )
    .join("");
}

function showLobbyTip(reset = false) {
  if (!lobbyTipEl) return;
  if (reset) lobbyTipIndex = 0;
  const line = LOBBY_TIP_LINES[lobbyTipIndex % LOBBY_TIP_LINES.length];
  lobbyTipEl.textContent = line;
  lobbyTipTimer = 5200;
}

function syncMeters() {
  if (!game.human) return;
  if (boostFill) boostFill.style.width = `${Math.round(game.human.boostMeter * 100)}%`;
  if (statusPills) {
    const pills = [];
    if (game.human.flying) {
      pills.push(`<span class="pill pill-speed">Fly ${Math.ceil(game.human.heliFuel / 10)}</span>`);
    } else if (game.human.heliCooldown > 0 && loadUpgrades().helicopter > 0) {
      pills.push('<span class="pill">Heli CD</span>');
    }
    if (game.human.landVulnTicks > 0) pills.push('<span class="pill pill-freeze">Landing</span>');
    if (game.human.shieldTicks > 0) pills.push('<span class="pill">Shield</span>');
    if (game.human.invisible) pills.push('<span class="pill pill-invis">Cloak</span>');
    if (game.human.speedTicks > 0) pills.push('<span class="pill pill-speed">Swift</span>');
    if (game.human.magnetReady) pills.push('<span class="pill">Magnet</span>');
    if (game.human.frozen) pills.push('<span class="pill pill-freeze">Frozen</span>');
    else if (game.human.slowTicks > 0) pills.push('<span class="pill pill-freeze">Slowed</span>');
    statusPills.innerHTML = pills.join("");
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Reused buffer — avoid allocating a new pickup view array every frame. */
const _pickupView = [];
function pickupView() {
  const src = game.pickups;
  while (_pickupView.length < src.length) _pickupView.push({});
  _pickupView.length = src.length;
  for (let i = 0; i < src.length; i++) {
    const p = src[i];
    const row = _pickupView[i];
    row.x = p.x;
    row.y = p.y;
    row.id = p.id;
    row.type = p.type;
    row.color = POWERUP_DEFS[p.type]?.color;
    row.icon = POWERUP_DEFS[p.type]?.icon;
  }
  return _pickupView;
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  if (!last) last = ts;
  const dt = Math.min(50, ts - last);
  last = ts;

  if (mpActive && mp) mp.update(dt);

  if (lobbyDemo) {
    if (!lobbyDemoPaused && !document.hidden) {
      // Cheap idle loop: full step, but no structures and a parked human.
      game.update(dt);
      if (game.over) startLobbyDemo();
    } else {
      game.effects.update(dt / 1000);
      game.advanceVisuals(0);
    }
  } else if (mpActive && mp && !mp.isHost) {
    // Client: host drives sim; animate effects + head glide locally
    game.effects.update(dt / 1000);
    game.advanceVisuals(dt);
    // Incremental owner sync — never force full terrain rebuild every snap
    if (game.players.length) refreshPaletteSparse();
  } else if (game.running || (!game.over && game.players.length)) {
    game.update(dt);
  } else if (game.players.length) {
    game.effects.update(dt / 1000);
    game.advanceVisuals(dt);
  }

  if (!overlay?.classList.contains("hidden") && !screenTitle?.classList.contains("hidden")) {
    lobbyTipTimer -= dt;
    if (lobbyTipTimer <= 0) {
      lobbyTipIndex += 1;
      showLobbyTip();
    }
  }

  if (!lobbyDemo) drainPickupNotices();
  if (!lobbyDemo && (game.over || game.localOut) && !showingOver) showOver();
  if (lobbyDemo) {
    followLobbyDemoCamera(false);
  } else if (game.human) {
    renderer.follow(game.human.drawX, game.human.drawY, false);
  }

  const edgeDist = game.humanEdgeDistance();
  const t0 = _perfSampleLeft > 0 ? performance.now() : 0;
  renderer.draw({
    grid: game.grid,
    players: game.players,
    fillById,
    effects: game.effects,
    focus: game.human,
    edgeDist,
    pickups: pickupView(),
    teleportAim: !!game.teleportPicker,
    mode: game.mode,
    structures: game.structures,
    detectorRange: game.detectorRange,
  });
  if (_perfSampleLeft > 0) {
    _drawCosts.push(performance.now() - t0);
    _perfSampleLeft -= dt;
    if (_perfSampleLeft <= 0 && _drawCosts.length) {
      const sorted = _drawCosts.slice().sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, (sorted.length * p) | 0)];
      const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
      const report = {
        n: sorted.length,
        meanMs: +mean.toFixed(2),
        p50: +pct(0.5).toFixed(2),
        p95: +pct(0.95).toFixed(2),
        p99: +pct(0.99).toFixed(2),
        over8ms: +((sorted.filter((x) => x > 8).length / sorted.length) * 100).toFixed(1),
      };
      console.info("[turfloop] draw cost", report);
      window.__TURFLOOP_PERF__ = report;
      _drawCosts.length = 0;
    }
  }

  minimapTimer -= dt;
  if (minimapCtx && minimapTimer <= 0 && game.players.length) {
    minimapTimer = 100; // ~10 Hz — minimap is HUD chrome, not gameplay-critical
    renderer.drawMinimap(minimapCtx, {
      grid: game.grid,
      players: game.players,
      fillById,
      focus: game.human,
      pickups: game.pickups,
    });
  }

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

  teleportBanner?.classList.toggle("hidden", !game.teleportPicker);
  if (placeBanner) {
    const placing = !!game.placeMode;
    placeBanner.classList.toggle("hidden", !placing);
    if (placing) placeBanner.textContent = `Place ${game.placeMode.kind} · tap map`;
  }

  hudSyncTimer -= dt;
  if (hudSyncTimer <= 0 && game.players.length) {
    hudSyncTimer = 200;
    updateLeaderboard();
    syncInventory();
    syncMeters();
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

inventoryEl?.addEventListener("click", (e) => {
  const btn = e.target instanceof HTMLElement ? e.target.closest(".inv-slot") : null;
  if (!btn) return;
  const slot = parseInt(btn.getAttribute("data-slot") || "-1", 10);
  if (!netSend({ slot, dir: dirName(game.human?.dir), boost: !!game.human?.wantBoost })) {
    game.activateInventorySlot(slot);
  }
  syncInventory();
});

shopListEl?.addEventListener("click", (e) => {
  // Lobby idle demo keeps running=true; allow buys whenever the shop may open.
  if (!canOpenShop(game)) return;
  const btn = e.target instanceof HTMLElement ? e.target.closest(".shop-action") : null;
  if (!btn || btn.hasAttribute("disabled") || btn.getAttribute("aria-disabled") === "true") return;
  const id = btn.getAttribute("data-id");
  const kind = btn.getAttribute("data-kind");
  if (!id) return;
  let purchased = false;
  if (kind === "cosmetic") {
    const have = btn.getAttribute("data-have") === "1";
    if (have) equipItem(id);
    else {
      const res = buyItem(id);
      purchased = !!res.ok;
      if (res.ok) equipItem(id);
    }
  } else if (kind === "gear") {
    purchased = !!buyGear(id).ok;
  } else if (kind === "upgrade") {
    purchased = !!buyUpgrade(id).ok;
  } else if (kind === "loadout") {
    const slots = loadoutSlotCount();
    let loadout = loadLoadout();
    if (loadout.includes(id)) loadout = loadout.filter((x) => x !== id);
    else if (loadout.length < slots) loadout = [...loadout, id];
    saveLoadout(loadout);
  }
  renderShop();
  refreshCoinsUI();
  if (purchased) flashShopPurchase(id);
});

document.querySelectorAll(".shop-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    shopTab = btn.getAttribute("data-tab") || "cosmetics";
    renderShop();
  });
});

gearBarEl?.addEventListener("click", (e) => {
  const btn = e.target instanceof HTMLElement ? e.target.closest(".gear-slot") : null;
  if (!btn) return;
  const kind = btn.getAttribute("data-gear");
  if (!kind) return;
  game.beginPlace(kind);
  syncGearBar();
});

document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedMode = normalizeMode(btn.getAttribute("data-mode"));
    saveMode(selectedMode);
    syncModeUI();
  });
});

document.querySelectorAll(".mode-btn[data-network]").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedNetwork = normalizeNetwork(btn.getAttribute("data-network"));
    saveNetwork(selectedNetwork);
    syncNetworkUI();
    applyPresenceForLobby();
  });
});

btnPlay?.addEventListener("click", () => play());
btnAgain?.addEventListener("click", () => play());
btnMenu?.addEventListener("click", () => showTitle());
btnShop?.addEventListener("click", () => showShop("title"));
btnOverShop?.addEventListener("click", () => {
  showingOver = true;
  showShop("over");
});
btnShopBack?.addEventListener("click", () => closeShop());
nickInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") play();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (howtoPanel && !howtoPanel.classList.contains("hidden")) {
    e.preventDefault();
    closeHowto();
    return;
  }
  if (!screenShop || screenShop.classList.contains("hidden")) return;
  e.preventDefault();
  closeShop();
});

window.addEventListener("resize", onResize);
window.__TURFLOOP_GAME__ = game;

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    // Shared Supabase quota: drop room + presence while the tab is backgrounded
    if (mp) {
      mp.leave();
      mp = null;
    }
    mpActive = false;
    game.multiplayer = false;
    stopOnlinePresence();
    if (lobbyDemo) {
      lobbyDemoPaused = true;
    } else if (game.running) {
      game.running = false;
      showTitle();
      setNetStatus("Paused · tab hidden");
    }
  } else {
    if (lobbyDemo) {
      lobbyDemoPaused = prefersReducedMotion();
    }
    applyPresenceForLobby();
  }
});

btnHowto?.addEventListener("click", () => {
  if (howtoPanel?.classList.contains("hidden")) openHowto();
  else closeHowto();
});
btnHowtoClose?.addEventListener("click", () => closeHowto());

nickInput.value = loadNick();
syncLbCollapsedUI();
syncModeUI();
syncNetworkUI();
applyDevCoinGrant();
refreshCoinsUI();
onResize();
showTitle();
raf = requestAnimationFrame(frame);
