import test from "node:test";
import assert from "node:assert/strict";
import { profileFromIdToken, initialsOf } from "../src/core/profile.js";

const jwt = (claims: object) => `xx.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("profileFromIdToken lê nome, e-mail e foto https", () => {
  const p = profileFromIdToken(jwt({ sub: "abc", name: "Maria Souza", email: "maria@exemplo.com", picture: "https://x.com/a.png" }));
  assert.deepEqual(p, { name: "Maria Souza", email: "maria@exemplo.com", picture: "https://x.com/a.png", sub: "abc" });
});

test("profileFromIdToken: alternativas de nome e itens inválidos são ignorados", () => {
  assert.equal(profileFromIdToken(jwt({ given_name: "João", family_name: "Lima" }))?.name, "João Lima");
  assert.equal(profileFromIdToken(jwt({ preferred_username: "jlima" }))?.name, "jlima");
  const p = profileFromIdToken(jwt({ name: "Ana", email: "não é email", picture: "http://inseguro/x.png" }));
  assert.deepEqual(p, { name: "Ana" });
  assert.deepEqual(profileFromIdToken(jwt({ aud: "x" })), {});
});

test("profileFromIdToken: UTF-8 e token quebrado", () => {
  assert.equal(profileFromIdToken(jwt({ name: "José Ângelo" }))?.name, "José Ângelo");
  assert.equal(profileFromIdToken(undefined), null);
  assert.equal(profileFromIdToken("lixo"), null);
  assert.equal(profileFromIdToken("a.@@@.c"), null);
  assert.equal(profileFromIdToken(`a.${Buffer.from("[1,2]").toString("base64url")}.c`), null);
});

test("initialsOf", () => {
  assert.equal(initialsOf("maria souza"), "MS");
  assert.equal(initialsOf("  Zé  "), "Z");
  assert.equal(initialsOf("ana maria de lima"), "AL");
  assert.equal(initialsOf(""), "?");
});
