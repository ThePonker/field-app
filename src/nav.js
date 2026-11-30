// A tiny router so screens can send the user to other screens without importing each other.
const views = {};
export const state = { update: null };      // set by main.js when a new app version is waiting
export function register(name, fn) { views[name] = fn; }
export function go(name, params = {}) { return views[name](params); }
