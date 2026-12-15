"use strict";

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  read() {
    return new Set(String(this.element.className || "").split(/\s+/).filter(Boolean));
  }

  write(values) {
    this.element.className = Array.from(values).join(" ");
  }

  add(...tokens) {
    const values = this.read();
    tokens.forEach((token) => values.add(token));
    this.write(values);
  }

  remove(...tokens) {
    const values = this.read();
    tokens.forEach((token) => values.delete(token));
    this.write(values);
  }

  toggle(token, force) {
    const values = this.read();
    const active = force === undefined ? !values.has(token) : Boolean(force);
    if (active) values.add(token);
    else values.delete(token);
    this.write(values);
    return active;
  }

  contains(token) {
    return this.read().has(token);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.className = "";
    this.classList = new FakeClassList(this);
    this.textContent = "";
    this.title = "";
    this.value = "";
    this.type = "";
    this.name = "";
    this.disabled = false;
    this.hidden = false;
    this.tabIndex = -1;
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.innerMarkup = "";
    this.queryCache = new Map();
    this.parent = null;
  }

  get innerHTML() {
    return this.innerMarkup;
  }

  set innerHTML(markup) {
    this.innerMarkup = String(markup);
    this.children = [];
  }

  insertAdjacentHTML(position, markup) {
    if (position !== "beforeend" && position !== "afterbegin") {
      throw new Error(`Unsupported insertAdjacentHTML position: ${position}`);
    }
    const holder = new FakeElement("div");
    holder.innerMarkup = String(markup);
    if (position === "afterbegin") {
      this.children.unshift(holder);
      holder.parent = this;
    } else {
      this.appendChild(holder);
    }
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name];
  }

  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }

  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  fire(type, event) {
    (this.listeners[type] || []).forEach((listener) => listener.call(this, event || {}));
  }

  click() {
    this.fire("click", { preventDefault() {}, stopPropagation() {} });
  }

  blur() {}

  querySelector(selector) {
    if (!this.queryCache.has(selector)) {
      this.queryCache.set(selector, new FakeElement("div"));
    }
    return this.queryCache.get(selector);
  }
}

module.exports = { FakeClassList, FakeElement };
