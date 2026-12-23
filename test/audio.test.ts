import test from "node:test";
import assert from "node:assert/strict";
import { parseVolume, parseMuted, parseSinks } from "../src/core/audio.js";

test("audio: volume e mudo do pactl", () => {
  assert.equal(parseVolume("Volume: front-left: 27525 /  42% / -22.14 dB,   front-right: 27525 /  42% / -22.14 dB"), 42);
  assert.equal(parseVolume("Volume: mono: 70000 / 107% / 1.0 dB"), 100);
  assert.equal(parseVolume("sem número"), null);
  assert.equal(parseMuted("Mute: yes"), true);
  assert.equal(parseMuted("Mute: no"), false);
});
test("audio: lista de saídas (json e formato curto)", () => {
  const json = JSON.stringify([{ name: "alsa_output.a", description: "Alto-falantes" }, { name: "bluez_output.b", description: "Fone BT" }]);
  const a = parseSinks(json, "", "bluez_output.b\n");
  assert.deepEqual(a.map((s) => [s.label, s.current]), [["Alto-falantes", false], ["Fone BT", true]]);
  const b = parseSinks("", "0\talsa_output.a\tmodule\ts16le\tRUNNING\n1\tbluez_output.b\tmodule\ts16le\tIDLE", "alsa_output.a");
  assert.deepEqual(b.map((s) => [s.name, s.current]), [["alsa_output.a", true], ["bluez_output.b", false]]);
});
