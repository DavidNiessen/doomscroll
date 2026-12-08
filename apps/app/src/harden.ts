/**
 * Hardens the app's own window against prototype pollution.
 *
 * Tauri's `freezePrototype` option would do this, but it applies to every
 * webview the app creates, including the hidden provider pages of the page
 * bridge, whose scripts stop working with a frozen `Object.prototype`. So
 * the app freezes its own prototype here instead. `main.tsx` imports this
 * module first, so it runs before any other code of the app.
 */
Object.freeze(Object.prototype);
