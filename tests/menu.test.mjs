/**
 * Menu gating tests for Loopr.
 * Run: node --test tests/menu.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canOpenShop } from "../src/menu.js";

describe("canOpenShop", () => {
  it("allows the lobby shop while the idle demo is running", () => {
    assert.equal(canOpenShop({ running: true, lobbyIdle: true }), true);
  });

  it("blocks the shop mid-match", () => {
    assert.equal(canOpenShop({ running: true, lobbyIdle: false }), false);
  });

  it("allows the shop from round-over / title when not running", () => {
    assert.equal(canOpenShop({ running: false, lobbyIdle: false }), true);
  });

  it("rejects a missing game so shop actions stay gated", () => {
    assert.equal(canOpenShop(null), false);
    assert.equal(canOpenShop(undefined), false);
  });
});
