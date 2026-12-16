"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../desktop/main.cjs"), "utf8");
const origin = "http://127.0.0.1:17823";

// Installs the real handlers on a fake session, as createWindowOnce does.
function handlers() {
  const start = source.indexOf("const ALLOWED_PERMISSIONS");
  const end = source.indexOf("\n}\n", source.indexOf("function installPermissionHandlers(")) + 3;
  const install = vm.runInNewContext(`${source.slice(start, end)}\ninstallPermissionHandlers`, {
    URL, serverOrigin: origin, logMain() {},
  });
  const installed = {};
  install({
    setPermissionRequestHandler(handler) { installed.request = handler; },
    setPermissionCheckHandler(handler) { installed.check = handler; },
    setDevicePermissionHandler(handler) { installed.device = handler; },
  });
  return installed;
}

// The shape Electron sends for a file handle: no webContents, and a trailing slash.
function checkFile(url, details = {}) {
  return handlers().check(null, "fileSystem", url, {
    fileAccessType: "writable", filePath: "/projects/My Project.pz", isDirectory: false, isMainFrame: false, ...details,
  });
}

test("the editor may read and write a project file that the user picked", () => {
  assert.equal(checkFile(`${origin}/`), true);
  assert.equal(checkFile(`${origin}/`, { fileAccessType: "readable" }), true);
  let granted = null;
  handlers().request({ getURL: () => `${origin}/` }, "fileSystem", (value) => { granted = value; }, {
    requestingUrl: `${origin}/`, filePath: "/projects/My Project.pz", fileAccessType: "writable", isDirectory: false,
  });
  assert.equal(granted, true);
});

test("file access stays denied for other origins and for folders", () => {
  for (const url of ["https://example.com/", "http://127.0.0.1:8123/", "http://localhost:17823/", "about:blank", "", undefined]) {
    assert.equal(checkFile(url), false, String(url));
  }
  assert.equal(checkFile(`${origin}/`, { isDirectory: true }), false);
  assert.equal(handlers().check(null, "fileSystem", `${origin}/`, undefined), false);
});

test("the editor origin gets no other permission through the file rule", () => {
  const installed = handlers();
  for (const permission of ["media", "geolocation", "notifications", "fullscreen", "hid", "usb", "local-fonts"]) {
    assert.equal(installed.check(null, permission, `${origin}/`, { isDirectory: false }), false, permission);
  }
  assert.equal(installed.check(null, "clipboard-read", `${origin}/`, {}), true);
  assert.equal(installed.device(), false);
});
