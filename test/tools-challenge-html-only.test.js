"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { fetchBytes, isHtmlResponse } = require("../tools/runtime-resources-fetch");

const url = "https://panzoid.com/legacy/gen3/ui-1.0.72.js";
const respond = (body, init) => async () => Object.defineProperty(new Response(body, init), "url", { value: url });

test("a script that mentions Just a moment is fetched as an ordinary resource", async () => {
  const body = 'PZ.ui.loading = "Just a moment...";';
  const result = await fetchBytes(url, {
    fetchImpl: respond(body, { headers: { "content-type": "application/javascript" } }),
    timeoutMs: 1000,
  });
  assert.equal(result.bytes.toString("utf8"), body);
});

test("a stylesheet without a content type is not mistaken for a browser check", async () => {
  const body = '.loading::after { content: "Just a moment"; }';
  const result = await fetchBytes(url, {
    fetchImpl: async () => Object.defineProperty(new Response(new TextEncoder().encode(body)), "url", { value: url }),
    timeoutMs: 1000,
  });
  assert.equal(result.bytes.toString("utf8"), body);
});

test("an HTML challenge page is still reported as a browser check", async () => {
  for (const init of [{ headers: { "content-type": "text/html; charset=utf-8" } }, {}]) {
    await assert.rejects(
      fetchBytes(url, { fetchImpl: respond("<!doctype html><title>Just a moment...</title>", init), timeoutMs: 1000 }),
      /browser check/
    );
  }
});

test("HTML is recognised by content type or by a leading tag", () => {
  const response = (type) => ({ headers: { get: (name) => (name === "content-type" ? type : null) } });
  assert.equal(isHtmlResponse(response("text/html"), Buffer.from("x")), true);
  assert.equal(isHtmlResponse(response("text/plain"), Buffer.from("  <html>")), true);
  assert.equal(isHtmlResponse(response("application/javascript"), Buffer.from("var a = 1;")), false);
  assert.equal(isHtmlResponse(response(null), Buffer.from("body { color: red }")), false);
});
