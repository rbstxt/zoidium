"use strict";

const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const MAIN_PATH = path.join(__dirname, "../desktop/main.cjs");
const source = fs.readFileSync(MAIN_PATH, "utf8");

// Ports below 1024 are rejected by main.cjs. Pick a high one per run so
// parallel test processes are unlikely to collide.
function pickPort() {
  return 40000 + Math.floor(Math.random() * 20000);
}

function waitFor(predicate, maxChecks = 2000) {
  let checks = 0;
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) return resolve();
      if (++checks >= maxChecks) return reject(new Error("timed out"));
      setTimeout(check, 10);
    };
    check();
  });
}

// Loads desktop/main.cjs against a fake electron module. The process-level
// listeners that main.cjs installs are removed again afterwards so they do not
// leak into other tests.
function loadMainProcess({ dialogChoice = 1, dialogThrows = false, whenReady = true, deferListen = false, loadReject = false, port = pickPort(), argv = [] } = {}) {
  const logDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "zoidium-unload-"));
  const processEvents = ["uncaughtException", "unhandledRejection", "exit"];
  const before = processEvents.map((name) => process.listeners(name));
  const previousPort = process.env.ZOIDIUM_DESKTOP_PORT;
  process.env.ZOIDIUM_DESKTOP_PORT = String(port);

  const app = new EventEmitter();
  Object.assign(app, {
    commandLine: { appendSwitch() {} },
    quitCalls: 0,
    quit() {
      app.quitCalls += 1;
    },
    getPath() {
      return logDirectory;
    },
    requestSingleInstanceLock() {
      return true;
    },
    whenReady() {
      return whenReady ? Promise.resolve() : new Promise(() => {});
    },
  });

  const windows = [];
  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      // Mirrors the Electron session surface that main.cjs hardens with
      // deny-by-default permission handlers.
      this.session = {
        setPermissionRequestHandler() {},
        setPermissionCheckHandler() {},
        setDevicePermissionHandler() {},
      };
    }
    setWindowOpenHandler() {}
    getURL() {
      return "";
    }
    executeJavaScript() {
      return Promise.resolve();
    }
  }
  class FakeWindow extends EventEmitter {
    static getAllWindows() { return windows; }
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeWebContents();
      this.destroyed = false;
      windows.push(this);
      app.emit("browser-window-created", {}, this);
    }
    loadURL() {
      if (loadReject === "closed") this.destroy();
      return loadReject ? Promise.reject(new Error("load failed")) : Promise.resolve();
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    }
    isMinimized() {
      return false;
    }
    close() { this.closeCalls = (this.closeCalls || 0) + 1; }
    restore() {}
    focus() {}
  }

  const dialogCalls = [];
  const errorBoxes = [];
  const electron = {
    app,
    ipcMain: { handle() {}, on() {} },
    BrowserWindow: FakeWindow,
    Menu: { setApplicationMenu() {}, buildFromTemplate() { return {}; } },
    crashReporter: { start() {} },
    dialog: {
      showErrorBox(title, content) {
        errorBoxes.push({ title, content });
      },
      showMessageBoxSync(parent, options) {
        dialogCalls.push({ parent, options });
        if (dialogThrows) throw new Error("dialog unavailable");
        return dialogChoice;
      },
    },
    shell: {
      openPath() { return Promise.resolve(""); },
      openExternal() { return Promise.resolve(); },
    },
  };
  const pendingListens = [];
  const requireFake = (id) => {
    if (id === "electron") return electron;
    if (id === "node:http" && deferListen) return {
      ...http,
      createServer(...args) {
        const server = http.createServer(...args);
        const listen = server.listen.bind(server);
        server.listen = (...listenArgs) => { pendingListens.push(() => listen(...listenArgs)); return server; };
        return server;
      },
    };
    return require(id);
  };
  const moduleObject = { exports: {} };
  const previousArgv = process.argv;
  process.argv = [...previousArgv, ...argv];
  try {
    new Function("require", "module", "exports", "__dirname", "__filename", source)(
      requireFake,
      moduleObject,
      moduleObject.exports,
      path.dirname(MAIN_PATH),
      MAIN_PATH,
    );
  } finally {
    process.argv = previousArgv;
    if (previousPort === undefined) delete process.env.ZOIDIUM_DESKTOP_PORT;
    else process.env.ZOIDIUM_DESKTOP_PORT = previousPort;
    processEvents.forEach((name, index) => {
      for (const listener of process.listeners(name)) {
        if (!before[index].includes(listener)) process.removeListener(name, listener);
      }
    });
  }

  return {
    app,
    windows,
    dialogCalls,
    errorBoxes,
    port,
    pendingListens,
    cleanup() {
      fs.rmSync(logDirectory, { recursive: true, force: true });
    },
  };
}

async function waitUntilServing(port) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    if ((await requestStatus(port)) === 200) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function createEvent() {
  return {
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
}

function requestStatus(port) {
  return new Promise((resolve) => {
    const request = http.get({ host: "127.0.0.1", port, path: "/" }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("error", () => resolve(null));
  });
}

test("closing a window with unsaved changes asks the user and allows Leave", async () => {
  const main = loadMainProcess({ dialogChoice: 0 });
  try {
    await waitFor(() => main.windows.length === 1);
    const event = createEvent();
    main.windows[0].webContents.emit("will-prevent-unload", event);

    assert.equal(main.dialogCalls.length, 1);
    assert.equal(main.dialogCalls[0].parent, main.windows[0]);
    assert.deepEqual(main.dialogCalls[0].options.buttons, ["Leave", "Stay"]);
    assert.equal(main.dialogCalls[0].options.defaultId, 1);
    assert.equal(main.dialogCalls[0].options.cancelId, 1);
    assert.match(main.dialogCalls[0].options.message, /unsaved changes/i);
    assert.equal(event.defaultPrevented, true, "Leave lets the page unload");
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    main.cleanup();
  }
});

test("choosing Stay keeps the window open", async () => {
  const main = loadMainProcess({ dialogChoice: 1 });
  try {
    await waitFor(() => main.windows.length === 1);
    const event = createEvent();
    main.windows[0].webContents.emit("will-prevent-unload", event);

    assert.equal(main.dialogCalls.length, 1);
    assert.equal(event.defaultPrevented, false, "Stay leaves the cancelled unload in place");
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    main.cleanup();
  }
});

test("a failing unsaved-changes prompt does not trap the user", async () => {
  const main = loadMainProcess({ dialogThrows: true });
  try {
    await waitFor(() => main.windows.length === 1);
    const event = createEvent();
    main.windows[0].webContents.emit("will-prevent-unload", event);
    assert.equal(event.defaultPrevented, true);
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    main.cleanup();
  }
});

test("quit closes the local server once and then lets the application exit", async () => {
  const main = loadMainProcess({ dialogChoice: 1 });
  try {
    await waitFor(() => main.windows.length === 1);
    await waitFor(() => main.app.listenerCount("will-quit") === 1);
    await waitUntilServing(main.port);
    assert.equal(await requestStatus(main.port), 200, "the server answers before quit");

    const first = createEvent();
    main.app.emit("will-quit", first);
    assert.equal(first.defaultPrevented, true, "quit waits for the server to close");
    await waitFor(() => main.app.quitCalls === 1);
    assert.equal(await requestStatus(main.port), null, "the server no longer listens");

    const second = createEvent();
    main.app.emit("will-quit", second);
    assert.equal(second.defaultPrevented, false, "the second pass lets the quit finish");
  } finally {
    main.cleanup();
  }
});

test("quit proceeds immediately when the server never started", async () => {
  const main = loadMainProcess({ whenReady: false });
  try {
    const event = createEvent();
    main.app.emit("will-quit", event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(main.app.quitCalls, 0);
  } finally {
    main.cleanup();
  }
});

test("a file-open event during startup does not start a second window", async () => {
  const main = loadMainProcess({ deferListen: true });
  const filename = path.join(os.tmpdir(), `zoidium-start-${process.pid}.pz`);
  fs.writeFileSync(filename, "project");
  try {
    await Promise.resolve();
    main.app.emit("open-file", { preventDefault() {} }, filename);
    await new Promise(resolve => setImmediate(resolve));
    const attempts = main.pendingListens.length;
    main.pendingListens.shift()();
    await waitFor(() => main.windows.length > 0 || main.app.quitCalls > 0);
    assert.equal(attempts, 1);
    assert.equal(main.app.quitCalls, 0);
    assert.equal(main.windows.length, 1);
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    fs.rmSync(filename, { force: true });
    main.cleanup();
  }
});

test("before-quit keeps the server available while windows confirm closing", async () => {
  const main = loadMainProcess();
  try {
    await waitFor(() => main.windows.length === 1);
    await waitUntilServing(main.port);
    const before = createEvent();
    main.app.emit("before-quit", before);
    assert.equal(before.defaultPrevented, true, "native quit is cancelled before close can hang");
    assert.equal(main.windows[0].closeCalls, 1);
    assert.equal(await requestStatus(main.port), 200, "resources stay available if the user chooses Stay");
    assert.equal(main.app.quitCalls, 0);
    const confirmed = createEvent();
    main.app.emit("will-quit", confirmed);
    assert.equal(confirmed.defaultPrevented, true);
    await waitFor(() => main.app.quitCalls === 1);
    assert.equal(await requestStatus(main.port), null);
  } finally {
    main.cleanup();
  }
});

test("an explicit quit resumes after Electron closes the last dirty window", async () => {
  const main = loadMainProcess({ dialogChoice: 0 });
  try {
    await waitFor(() => main.windows.length === 1);
    main.app.emit("before-quit", createEvent());
    const window = main.windows[0];
    window.webContents.emit("will-prevent-unload", createEvent());
    window.emit("closed");
    main.windows.splice(0);
    await waitFor(() => main.app.quitCalls === 1);
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 2);
    main.cleanup();
  }
});

test("a failed initial page load destroys the partial window", async () => {
  const main = loadMainProcess({ loadReject: true });
  try {
    await waitFor(() => main.windows.length === 1 && main.windows[0].destroyed);
    assert.equal(main.windows[0].destroyed, true);
    await waitFor(() => main.app.quitCalls >= 1);
    assert.equal(main.errorBoxes.length, 1, "the user learns why the app closes");
    assert.match(main.errorBoxes[0].content, /load failed/);
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 2).catch(() => {});
    main.cleanup();
  }
});

test("closing the window while the editor loads is not reported as a failure", async () => {
  const main = loadMainProcess({ loadReject: "closed" });
  try {
    await waitFor(() => main.windows.length === 1 && main.windows[0].destroyed);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(main.errorBoxes, []);
    assert.equal(main.app.quitCalls, 0);
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    main.cleanup();
  }
});

test("a port that another program uses is reported before the app quits", async () => {
  const blocker = http.createServer((_request, response) => response.end());
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const main = loadMainProcess({ port: blocker.address().port });
  try {
    await waitFor(() => main.app.quitCalls >= 1);
    assert.equal(main.windows.length, 0);
    assert.equal(main.errorBoxes.length, 1);
    assert.equal(main.errorBoxes[0].title, "Zoidium could not start");
    assert.match(main.errorBoxes[0].content, new RegExp(`port ${main.port}\\b`));
  } finally {
    blocker.closeAllConnections();
    await new Promise((resolve) => blocker.close(resolve));
    main.cleanup();
  }
});

test("popups close when the editor process ends", async () => {
  const main = loadMainProcess();
  try {
    await waitFor(() => main.windows.length === 1);
    const window = main.windows[0];
    const popup = new window.constructor();
    await waitFor(() => window.webContents.listenerCount("did-create-window") > 0);
    window.webContents.emit("did-create-window", popup);
    // A clean exit opens no recovery dialog, so only the popup handling runs.
    window.webContents.emit("render-process-gone", {}, { reason: "clean-exit" });
    assert.equal(popup.destroyed, true);
    assert.equal(window.destroyed, false, "the editor window stays for the recovery dialog");
  } finally {
    main.app.emit("will-quit", createEvent());
    await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
    main.cleanup();
  }
});

test("both safe mode options reach the editor window", async () => {
  for (const [argv, expected] of [
    [["--community-safe-mode"], true],
    [["--zoidium-safe-mode"], true],
    [[], false],
  ]) {
    const main = loadMainProcess({ argv });
    try {
      await waitFor(() => main.windows.length === 1);
      const passed = main.windows[0].options.webPreferences.additionalArguments;
      assert.equal(passed.includes("--zoidium-community-safe-mode"), expected, argv.join() || "no option");
    } finally {
      main.app.emit("will-quit", createEvent());
      await waitFor(() => main.app.quitCalls >= 1).catch(() => {});
      main.cleanup();
    }
  }
});
