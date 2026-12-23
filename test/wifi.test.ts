import test from "node:test";
import assert from "node:assert/strict";
import { splitNmcli, parseNetworks, parseState, signalBars, friendlyWifiError } from "../src/core/wifi.js";

test("splitNmcli respeita \\: e \\\\", () => {
  assert.deepEqual(splitNmcli("*:Casa\\: 5G:80:WPA2"), ["*", "Casa: 5G", "80", "WPA2"]);
  assert.deepEqual(splitNmcli("a\\\\b:c"), ["a\\b", "c"]);
  assert.deepEqual(splitNmcli(":x::"), ["", "x", "", ""]);
});

test("parseNetworks: sem duplicatas, sem ocultas, conectada primeiro, mais forte antes", () => {
  const out = [
    ":Vizinho:40:WPA2", ":Casa:55:WPA2", "*:Casa:50:WPA2", ":Casa:90:WPA2", ":Aberta:70:--", ":  :99:WPA2", "", ":Cafe\\: Wi-Fi:65:WPA1 WPA2",
  ].join("\n");
  const nets = parseNetworks(out);
  assert.deepEqual(nets.map((n) => n.ssid), ["Casa", "Aberta", "Cafe: Wi-Fi", "Vizinho"]);
  assert.equal(nets[0].inUse, true);
  assert.equal(nets[0].signal, 50, "a entrada em uso vence a mais forte");
  assert.equal(nets[1].secured, false); assert.equal(nets[1].security, "");
  assert.equal(nets[2].security, "WPA1 WPA2");
});

test("parseState: Wi-Fi conectado, cabo e rádio desligado", () => {
  const s = parseState("wlan0:wifi:connected:MinhaRede\nenp1s0:ethernet:unavailable:--\nlo:loopback:unmanaged:--", "enabled\n");
  assert.deepEqual(s, { hasWifi: true, radioOn: true, ssid: "MinhaRede", ethernetUp: false, online: true });
  const cabo = parseState("enp1s0:ethernet:connected:Wired connection 1\nwlan0:wifi:disconnected:--", "enabled");
  assert.equal(cabo.online, true); assert.equal(cabo.ssid, null); assert.equal(cabo.ethernetUp, true);
  const off = parseState("wlan0:wifi:unavailable:--", "disabled");
  assert.deepEqual(off, { hasWifi: true, radioOn: false, ssid: null, ethernetUp: false, online: false });
  assert.equal(parseState("wlan0:wifi:connecting (getting IP configuration):Casa", "enabled").online, false);
  assert.equal(parseState("", "").hasWifi, false);
});

test("signalBars", () => {
  assert.deepEqual([0, 10, 30, 50, 75, 100].map(signalBars), [0, 1, 2, 3, 4, 4]);
});

test("friendlyWifiError", () => {
  assert.match(friendlyWifiError("Error: Connection activation failed: (7) Secrets were required, but not provided."), /Senha incorreta/);
  assert.match(friendlyWifiError("Error: No network with SSID 'X' found."), /não encontrada/);
  assert.match(friendlyWifiError("Error: Timeout expired (40 seconds)"), /demorou/);
  assert.match(friendlyWifiError("Error: Failed to add/activate: Not authorized to control networking."), /permissão/);
  assert.match(friendlyWifiError("???"), /Não foi possível/);
});
