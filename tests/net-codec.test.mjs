import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rleEncode, rleDecode, gridDelta, applyGridDelta, packTrail, unpackTrail } from "../src/net/codec.js";
import { CHANNEL_PREFIX, roomChannel, onlineChannel, NET } from "../src/net/config.js";

describe("net codec", () => {
  it("round-trips RLE ownership", () => {
    const src = new Uint8Array(72 * 72);
    src[10] = 1;
    src[11] = 1;
    src[12] = 2;
    src.fill(3, 100, 150);
    const rle = rleEncode(src);
    const dest = new Uint8Array(src.length);
    rleDecode(rle, dest);
    assert.deepEqual([...dest], [...src]);
  });

  it("applies sparse deltas", () => {
    const a = new Uint8Array(20);
    const b = new Uint8Array(20);
    b[3] = 5;
    b[9] = 7;
    const d = gridDelta(a, b);
    assert.ok(d);
    applyGridDelta(d, a);
    assert.equal(a[3], 5);
    assert.equal(a[9], 7);
  });

  it("packs trails", () => {
    const cells = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ];
    assert.deepEqual(unpackTrail(packTrail(cells)), cells);
  });
});

describe("channel names", () => {
  it("prefixes turfloop:", () => {
    assert.equal(onlineChannel().startsWith(CHANNEL_PREFIX), true);
    assert.equal(roomChannel("individual", 1), "turfloop:room:individual:1");
    assert.equal(roomChannel("team", 2), "turfloop:room:team:2");
  });
});

describe("shared Supabase rate etiquette", () => {
  it("caps humans and keeps snaps/inputs at or under ~15–20 Hz", () => {
    assert.ok(NET.maxHumans <= 12);
    assert.ok(NET.snapshotMs >= 50, "snapshots must not exceed ~20 Hz");
    assert.ok(NET.inputMs >= 50, "inputs must not exceed ~20 Hz");
    assert.equal(CHANNEL_PREFIX, "turfloop:");
  });
});
