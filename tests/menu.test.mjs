/**
 * Menu gating tests for Loopr.
 * Run: node --test tests/menu.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canOpenShop,
  normalizeMode,
  normalizeNetwork,
  shouldConnectOnline,
  shouldShowPlayingCount,
  CONNECT_FAIL_NOTICE,
} from "../src/menu.js";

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

describe("lobby network preference", () => {
  it("normalizes unknown values to online", () => {
    assert.equal(normalizeNetwork(null), "online");
    assert.equal(normalizeNetwork(""), "online");
    assert.equal(normalizeNetwork("online"), "online");
    assert.equal(normalizeNetwork("offline"), "offline");
  });

  it("normalizes mode values", () => {
    assert.equal(normalizeMode("team"), "team");
    assert.equal(normalizeMode("individual"), "individual");
    assert.equal(normalizeMode("other"), "individual");
  });

  it("only connects and shows playing count in Online mode", () => {
    assert.equal(shouldConnectOnline("online"), true);
    assert.equal(shouldConnectOnline("offline"), false);
    assert.equal(shouldShowPlayingCount("online"), true);
    assert.equal(shouldShowPlayingCount("offline"), false);
  });

  it("exposes a plain connect-fail notice for Online fallback", () => {
    assert.match(CONNECT_FAIL_NOTICE, /Couldn't connect/i);
    assert.match(CONNECT_FAIL_NOTICE, /Playing offline/i);
  });
});
