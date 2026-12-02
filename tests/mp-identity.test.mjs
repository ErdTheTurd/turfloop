/**
 * Joiner identity + bot fill from host snapshots (no Realtime required).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Game } from "../src/game.js";
import { NET } from "../src/net/config.js";
import { buildSnapshot, applySnapshot } from "../src/net/codec.js";

describe("multiplayer joiner identity", () => {
  it("maps the joiner to their own human seat with correct name/color, not a bot", () => {
    const host = new Game();
    host.multiplayer = true;
    host.start("HostA", { seed: 42, botCount: NET.targetPopulation - 1, freezeTicks: 0, skipStructures: true });
    host.human.netPeerId = "peer-host";

    // Shrink bots then add joiner (mirrors host reconcile)
    while (host.players.filter((p) => p.isBot).length > NET.targetPopulation - 2) {
      const b = host.players.find((p) => p.isBot);
      host._netRemovePlayer(b);
    }
    const remote = host._netAddRemoteHuman("peer-join", "Test", "individual");
    assert.ok(remote);
    assert.equal(remote.isBot, false);
    assert.equal(remote.controller, "remote");
    assert.notEqual(remote.skin.fill, "#888");

    const bots = host.players.filter((p) => p.isBot);
    assert.equal(host.players.filter((p) => !p.isBot).length, 2);
    assert.equal(bots.length, NET.targetPopulation - 2);

    const snap = buildSnapshot(host, { fullGrid: true, localPeerId: "peer-host" });
    snap.self = {
      "peer-host": { x: host.human.x, y: host.human.y, dir: "RIGHT", inv: [], invisT: 0, cloak: null },
      "peer-join": { x: remote.x, y: remote.y, dir: remote.dir.name, inv: [], invisT: 0, cloak: null },
    };

    const client = new Game();
    client.multiplayer = true;
    applySnapshot(client, snap, "peer-join", {});

    assert.ok(client.human, "joiner must have a local human");
    assert.equal(client.human.netPeerId, "peer-join");
    assert.equal(client.human.isHuman, true);
    assert.equal(client.human.isBot, false);
    assert.equal(client.human.controller, "human");
    assert.equal(client.human.baseName, "Test");
    assert.equal(client.human.name, "Test");
    assert.ok(!client.human.name.includes("[BOT]"));
    assert.equal(client.human.skin.fill, remote.skin.fill);
    assert.equal(client.human.x, remote.x);
    assert.equal(client.human.y, remote.y);

    const lb = client.leaderboard();
    const you = lb.find((r) => r.you);
    assert.ok(you, "YOU row must exist");
    assert.equal(you.name, "Test");
    assert.equal(you.color, remote.skin.fill);

    const hostRow = lb.find((r) => r.name === "HostA" || r.name.startsWith("HostA"));
    assert.ok(hostRow, "must see the host player");

    const clientBots = client.players.filter((p) => p.isBot);
    assert.equal(clientBots.length, bots.length, "bots must sync to joiner");
    assert.ok(clientBots.every((b) => b.name.includes("[BOT]")));
  });

  it("promotes a former bot entity to the local human when peer binds", () => {
    const host = new Game();
    host.multiplayer = true;
    host.start("HostA", { seed: 7, botCount: 1, freezeTicks: 0, skipStructures: true });
    host.human.netPeerId = "peer-host";
    const adopted = host._netAdoptBotAsRemote("peer-join", "Test");
    assert.ok(adopted);
    assert.equal(adopted.isBot, false);
    assert.equal(adopted.controller, "remote");

    const snap = buildSnapshot(host, { fullGrid: true, localPeerId: "peer-host" });
    const client = new Game();
    // Pretend client previously drew this eid as a bot
    const ghost = client._netSpawnFromWire(
      { eid: adopted.entityId, sid: adopted.id, peer: null, name: "Brick", ctrl: "bot", fill: "#888", trailC: "#aaa", head: "#666", alive: true, owned: 0, kills: 0, boost: 100, x: 1, y: 1, dir: "RIGHT", out: false, tr: [], tc: [], flying: false, shield: false, grace: 0, invis: false },
      "peer-join"
    );
    assert.equal(ghost.isBot, true);

    applySnapshot(client, snap, "peer-join", {});
    assert.equal(client.human.isBot, false);
    assert.equal(client.human.isHuman, true);
    assert.equal(client.human.name, "Test");
    assert.equal(client.human.netPeerId, "peer-join");
  });
});

describe("multiplayer bot fill", () => {
  it("fills to target population with [BOT] names", () => {
    const g = new Game();
    g.multiplayer = true;
    g.start("HostA", { seed: 3, botCount: 0, freezeTicks: 0, skipStructures: true });
    g.human.netPeerId = "h";
    while (g.players.filter((p) => p.isBot).length < NET.targetPopulation - 1) {
      assert.ok(g._netAddBot("individual"));
    }
    assert.equal(g.players.length, NET.targetPopulation);
    assert.ok(g.players.filter((p) => p.isBot).every((b) => /\[BOT\]$/.test(b.name)));
  });
});
