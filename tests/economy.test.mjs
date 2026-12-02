/**
 * Coin awarding + local shop purchase tests for Loopr.
 * Run: node --test tests/economy.test.mjs
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  coinsForRound,
  loadCoins,
  saveCoins,
  addCoins,
  buyItem,
  buyGear,
  buyUpgrade,
  loadOwnedCosmetics,
  loadGearStash,
  loadUpgrades,
  realMoneyPurchaseHook,
  cosmeticColors,
} from "../src/economy.js";
import { GEAR_ITEMS, SHOP_ITEMS, UPGRADE_ITEMS } from "../src/config.js";

function mockStorage() {
  /** @type {Record<string, string>} */
  const store = {};
  globalThis.localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
  };
}

beforeEach(() => {
  mockStorage();
});

describe("coinsForRound", () => {
  it("awards only from play metrics with a clear breakdown", () => {
    const award = coinsForRound({
      peakPct: 20,
      kills: 2,
      secs: 54,
      victory: false,
      place: 2,
    });
    // play 5 + land floor(20*0.4)=8 + cuts 6 + time floor(54/18)=3 + place 8
    assert.equal(award.parts.play, 5);
    assert.equal(award.parts.land, 8);
    assert.equal(award.parts.cuts, 6);
    assert.equal(award.parts.time, 3);
    assert.equal(award.parts.place, 8);
    assert.equal(award.parts.victory, 0);
    assert.equal(award.total, 5 + 8 + 6 + 3 + 8);
  });

  it("adds a victory bonus and first-place payout", () => {
    const award = coinsForRound({
      peakPct: 30,
      kills: 4,
      secs: 90,
      victory: true,
      place: 1,
    });
    assert.equal(award.parts.victory, 18);
    assert.equal(award.parts.place, 12);
    assert.equal(
      award.total,
      award.parts.play +
        award.parts.land +
        award.parts.cuts +
        award.parts.time +
        award.parts.place +
        award.parts.victory
    );
    assert.ok(award.total >= 50);
  });

  it("keeps cheap gear reachable in a few modest rounds", () => {
    const modest = coinsForRound({
      peakPct: 6,
      kills: 0,
      secs: 30,
      victory: false,
      place: 4,
    });
    // ~5 + 2 + 0 + 1 + 2 = 10
    assert.equal(modest.total, 10);
    const wall = GEAR_ITEMS.find((g) => g.id === "wall");
    assert.ok(wall);
    assert.ok(modest.total * 2 >= wall.cost, "two modest rounds should buy a wall");
  });

  it("makes the helicopter a longer-term goal", () => {
    const heli = UPGRADE_ITEMS.find((u) => u.id === "helicopter");
    assert.ok(heli);
    const typical = coinsForRound({
      peakPct: 12,
      kills: 1,
      secs: 45,
      victory: false,
      place: 3,
    });
    // Roughly mid-teens per round → helicopter needs many rounds of play
    assert.ok(typical.total < 40);
    assert.ok(heli.costs[0] >= typical.total * 6);
    assert.equal(heli.costs[0], 180);
  });
});

describe("local coin persistence", () => {
  it("stores coins only in localStorage", () => {
    assert.equal(loadCoins(), 0);
    assert.equal(addCoins(25), 25);
    assert.equal(loadCoins(), 25);
    saveCoins(7);
    assert.equal(loadCoins(), 7);
  });
});

describe("shop purchases", () => {
  it("buys cosmetics when affordable and rejects when broke", () => {
    const paid = SHOP_ITEMS.find((i) => i.cost > 0);
    assert.ok(paid);
    assert.equal(buyItem(paid.id).ok, false);
    assert.equal(buyItem(paid.id).reason, "broke");
    saveCoins(paid.cost);
    const res = buyItem(paid.id);
    assert.equal(res.ok, true);
    assert.equal(loadCoins(), 0);
    assert.equal(loadOwnedCosmetics().has(paid.id), true);
    assert.equal(buyItem(paid.id).reason, "owned");
  });

  it("buys gear into the stash", () => {
    const wall = GEAR_ITEMS.find((g) => g.id === "wall");
    assert.ok(wall);
    saveCoins(wall.cost * 2);
    assert.equal(buyGear(wall.id).ok, true);
    assert.equal(loadGearStash().wall, 1);
    assert.equal(loadCoins(), wall.cost);
    assert.equal(buyGear(wall.id).ok, true);
    assert.equal(loadGearStash().wall, 2);
  });

  it("buys upgrade tiers and refuses when maxed or broke", () => {
    const heli = UPGRADE_ITEMS.find((u) => u.id === "helicopter");
    assert.ok(heli);
    assert.equal(buyUpgrade("helicopter").reason, "broke");
    saveCoins(heli.costs[0]);
    const res = buyUpgrade("helicopter");
    assert.equal(res.ok, true);
    assert.equal(loadUpgrades().helicopter, 1);
    assert.equal(buyUpgrade("helicopter").reason, "max");
  });

  it("keeps the real-money hook disabled", () => {
    const res = realMoneyPurchaseHook("sku_fake");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "disabled");
  });

  it("maps Looks cosmetics to flat head hats", () => {
    assert.equal(cosmeticColors({ head: "head_classic", trail: "trail_classic" }).hat, "none");
    assert.equal(cosmeticColors({ head: "head_gold", trail: "trail_classic" }).hat, "band");
    assert.equal(cosmeticColors({ head: "head_ice", trail: "trail_ember" }).hat, "cap");
  });
});
