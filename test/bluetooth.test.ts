import test from "node:test";
import assert from "node:assert/strict";
import { parseController, parseDevices, parseInfo, kindOf, buildDevices, friendlyBtError, MAC_RE } from "../src/core/bluetooth.js";

const SHOW = "Controller 4C:77:CB:11:22:33 (public)\n\tName: skyos\n\tPowered: yes\n\tDiscoverable: no\n";
const INFO_PAD = "Device AA:BB:CC:DD:EE:01 (public)\n\tName: Wireless Controller\n\tAlias: DualSense Wireless Controller\n\tIcon: input-gaming\n\tPaired: yes\n\tTrusted: yes\n\tBlocked: no\n\tConnected: yes\n\tRSSI: 0xffffffc4 (-60)\n";

test("parseController", () => {
  assert.deepEqual(parseController(SHOW), { present: true, powered: true });
  assert.deepEqual(parseController(SHOW.replace("Powered: yes", "Powered: no")), { present: true, powered: false });
  assert.deepEqual(parseController("No default controller available"), { present: false, powered: false });
  assert.deepEqual(parseController(""), { present: false, powered: false });
});

test("parseDevices: nomes com espaço e endereços em minúsculas", () => {
  const out = "Device aa:bb:cc:dd:ee:01 DualSense Wireless Controller\r\nDevice AA:BB:CC:DD:EE:02 Teclado BT\n[NEW] lixo\nDevice AA:BB:CC:DD:EE:03 \n";
  assert.deepEqual(parseDevices(out), [
    { mac: "AA:BB:CC:DD:EE:01", name: "DualSense Wireless Controller" }, { mac: "AA:BB:CC:DD:EE:02", name: "Teclado BT" }, { mac: "AA:BB:CC:DD:EE:03", name: "" },
  ]);
});

test("parseInfo: alias tem prioridade, RSSI nos dois formatos", () => {
  const i = parseInfo(INFO_PAD);
  assert.deepEqual(i, { name: "DualSense Wireless Controller", icon: "input-gaming", paired: true, trusted: true, connected: true, rssi: -60 });
  assert.equal(parseInfo("\tRSSI: -72\n\tPaired: no\n").rssi, -72);
  assert.deepEqual(parseInfo(""), { name: undefined, icon: undefined, paired: false, trusted: false, connected: false, rssi: undefined });
});

test("kindOf: pelo ícone e pelo nome", () => {
  assert.equal(kindOf("input-gaming", "x"), "gamepad"); assert.equal(kindOf("input-keyboard", "x"), "keyboard");
  assert.equal(kindOf("audio-headset", "x"), "audio"); assert.equal(kindOf(undefined, "Xbox Wireless Controller"), "gamepad");
  assert.equal(kindOf(undefined, "Logitech Mouse"), "mouse"); assert.equal(kindOf(undefined, "TV da sala"), "other");
});

test("buildDevices: ordena, esconde sem nome e mantém pareados", () => {
  const list = [
    { mac: "AA:BB:CC:DD:EE:01", name: "" }, { mac: "AA:BB:CC:DD:EE:02", name: "AA-BB-CC-DD-EE-02" }, { mac: "AA:BB:CC:DD:EE:03", name: "Caixa de som" },
    { mac: "AA:BB:CC:DD:EE:04", name: "Teclado" }, { mac: "AA:BB:CC:DD:EE:05", name: "AA-BB-CC-DD-EE-05" },
  ];
  const infos = {
    "AA:BB:CC:DD:EE:01": INFO_PAD, "AA:BB:CC:DD:EE:03": "\tIcon: audio-card\n\tPaired: no\n\tRSSI: -50\n", "AA:BB:CC:DD:EE:04": "\tIcon: input-keyboard\n\tPaired: yes\n\tConnected: no\n",
    "AA:BB:CC:DD:EE:05": "\tPaired: yes\n",
  };
  const r = buildDevices(list, infos);
  assert.deepEqual(r.map((d) => d.mac), ["AA:BB:CC:DD:EE:01", "AA:BB:CC:DD:EE:05", "AA:BB:CC:DD:EE:04", "AA:BB:CC:DD:EE:03"]);
  assert.equal(r[0].connected, true); assert.equal(r[3].paired, false); assert.equal(r[1].name, "AA-BB-CC-DD-EE-05");
});

test("MAC_RE e friendlyBtError", () => {
  assert.ok(MAC_RE.test("aa:bb:cc:dd:ee:ff")); assert.ok(!MAC_RE.test("aa:bb:cc:dd:ee")); assert.ok(!MAC_RE.test("aa:bb:cc:dd:ee:ff; rm -rf"));
  assert.match(friendlyBtError("Failed to pair: org.bluez.Error.AuthenticationFailed"), /recusado/);
  assert.match(friendlyBtError("Device AA:BB not available"), /não encontrado/);
  assert.match(friendlyBtError("Failed to connect: org.bluez.Error.Failed page-timeout"), /conectar|Demorou/);
  assert.match(friendlyBtError("???"), /Não foi possível/);
});
