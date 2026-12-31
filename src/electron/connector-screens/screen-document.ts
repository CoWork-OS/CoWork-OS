import { stripResourceHints } from "../answer-surfaces/html-surface-document";

/**
 * Runs before any script of the page.
 *
 * The content policy stops every address the connector did not name, but not WebRTC, whose
 * lookups could reach any of them, so it is taken away. Only a fresh window would bring it back.
 * Frames inside the page have an origin of their own and stay closed to it, and the app window
 * refuses to let the page move itself to a blob: or data: document (its `frame-src`, and
 * `shouldBlockPreviewFrameNavigation`).
 *
 * A frame without an origin has no storage, and pages written for a browser stop at the first
 * touch of `localStorage`. They get one that lasts as long as the page; what should last longer
 * goes through `ui/set-view-state`.
 */
const GUARD_SCRIPT = `(function () {
  "use strict";
  var define = function (target, name, value) {
    try { Object.defineProperty(target, name, { value: value, configurable: false, writable: false }); } catch (e) {}
  };
  ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCIceCandidate", "RTCSessionDescription", "SharedWorker"].forEach(function (name) {
    define(window, name, undefined);
  });
  ["localStorage", "sessionStorage"].forEach(function (name) {
    var kept = new Map();
    define(window, name, {
      get length() { return kept.size; },
      key: function (index) { return Array.from(kept.keys())[index] ?? null; },
      getItem: function (key) { return kept.has(String(key)) ? kept.get(String(key)) : null; },
      setItem: function (key, value) { kept.set(String(key), String(value)); },
      removeItem: function (key) { kept.delete(String(key)); },
      clear: function () { kept.clear(); }
    });
  });
})();`;

export function prepareConnectorScreenDocument(html: string): string {
  const page = stripResourceHints(html);
  const tag = `<script>${GUARD_SCRIPT}</script>`;
  // Right after the doctype, not in <head>: a page can write "<head>" in a comment, and a
  // script placed there would never run.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(page)?.[0] ?? "";
  return `${doctype}${tag}${page.slice(doctype.length)}`;
}
