"use strict";

// A vm context whose global is a plain object. vm.createContext(sandbox) sends
// every global lookup, such as Math or PZ, through an interceptor, and that
// made code that reads globals in a loop many times slower than in a browser.
const vm = require("node:vm");

function createHostContext(globals) {
  const context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(context, name, { value, configurable: true, enumerable: true, writable: true });
  }
  return context;
}

module.exports = { createHostContext };
