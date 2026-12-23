import test from "node:test";
import assert from "node:assert/strict";
import { parseNowPlaying } from "../src/core/media.js";

test("media: música atual do playerctl", () => {
  assert.deepEqual(parseNowPlaying("Playing|||Daft Punk|||Get Lucky\n"), { status: "Playing", artist: "Daft Punk", title: "Get Lucky" });
  assert.equal(parseNowPlaying("Paused|||Banda|||Faixa")?.status, "Paused");
  assert.equal(parseNowPlaying("Stopped||||||"), null);
  assert.equal(parseNowPlaying(""), null);
  assert.equal(parseNowPlaying("Playing|||A|||Titulo ||| com separador")!.title, "Titulo ||| com separador");
});
