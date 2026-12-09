// Noteral: the in-app browser's helper for sites it loads directly.
//
// Google and Bing load straight into the browser's page frame (see
// DIRECT_SITES in frontend/src/browser/model.ts), not through the app's
// proxy, so the proxy's bridge (internal/web/frame_bridge.js) isn't in them.
// The webview runs this in every frame instead; it only acts in a page frame
// of the browser: an http(s) document whose parent is the app itself.
//
// It reports the address and title of each page the frame shows, so the
// address bar, history and clips follow, and hands clicks on links that
// leave the site back to the app, which opens them through the proxy like
// any other page.
(function () {
  "use strict";
  // In a native page view (WebKitGTK; internal/desktop/pageview.go) the site
  // is the top window, marked by the view, and the app listens on a script
  // message handler.
  var handlers = window.webkit && window.webkit.messageHandlers;
  var host = window.__noteralPageView === true && window === window.top && handlers && handlers.noteral;
  try {
    if (!host && (window === window.top || window.parent !== window.top)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    // Pages through the app's proxy, and plugins, run sandboxed in an opaque
    // origin and have the bridge; a directly framed site keeps its own.
    if (self.origin === "null") return;
  } catch (error) {
    return;
  }
  try {
    // The app's own pages (the top window can read them; a site can't).
    if (!host && window.top.location.host === location.host) return;
  } catch (error) {
    // Cross-origin, as a directly framed site is.
  }

  // The search sites themselves (www. or not), not their other services,
  // which refuse to be framed. Keep in step with DIRECT_SITES in
  // frontend/src/browser/model.ts.
  var SITES = ["google.com", "bing.com"];
  function onSite(host) {
    return SITES.indexOf(String(host || "").toLowerCase().replace(/^www\./, "")) >= 0;
  }

  function send(message) {
    message.source = "noteral-browse";
    try {
      if (host) host.postMessage(JSON.stringify(message));
      else window.parent.postMessage(message, "*");
    } catch (error) {
      // The app went away.
    }
  }

  // The page on screen: reported once when it loads, again when its script
  // moves the address (soft: "push" or "replace") or changes the title.
  var reported = "";
  var reportedTitle = "";
  function report(soft) {
    if (!soft && location.href === reported) return;
    reported = location.href;
    reportedTitle = document.title || "";
    send({ type: "direct", url: reported, title: reportedTitle, soft: soft });
  }
  function reportTitle() {
    if ((document.title || "") !== reportedTitle) report("title");
  }
  function reportMove(soft) {
    if (location.href !== reported) report(soft);
  }

  ["pushState", "replaceState"].forEach(function (name) {
    var original = history[name];
    if (typeof original !== "function") return;
    history[name] = function () {
      var result = original.apply(this, arguments);
      reportMove(name === "pushState" ? "push" : "replace");
      return result;
    };
  });
  window.addEventListener("popstate", function () { reportMove("replace"); });
  window.addEventListener("hashchange", function () { reportMove("replace"); });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { report(); });
  else report();
  window.addEventListener("load", reportTitle);
  // Titles set by script after load.
  var titleTimer = 0;
  new MutationObserver(function () {
    clearTimeout(titleTimer);
    titleTimer = setTimeout(reportTitle, 150);
  }).observe(document, { subtree: true, childList: true, characterData: true });

  // Right-click: the app's menu, as on every other page.
  /* @page-menu */
  var receive = pageMenu(send, function (href) {
    try {
      return new URL(href, location.href).href;
    } catch (error) {
      return "";
    }
  });
  if (host) {
    try {
      Object.defineProperty(window, "__noteralHost", { value: receive });
    } catch (error) {}
  } else {
    window.addEventListener("message", function (event) {
      if (event.source === window.parent) receive(event.data);
    });
  }

  // Only the direct site's own pages hand links back; any other page that
  // ends up in the frame is reported above and the app reloads it through
  // the proxy.
  if (!onSite(location.hostname)) return;

  // Search engines' own redirect links: the app goes to the result itself.
  function isRedirect(url) {
    if (!onSite(url.hostname)) return false;
    if (url.pathname === "/url") return url.searchParams.has("q") || url.searchParams.has("url");
    if (url.pathname === "/goto") return url.searchParams.has("url");
    if (url.pathname === "/ck/a") return url.searchParams.has("u");
    return false;
  }

  function linkFrom(event) {
    var path = event.composedPath ? event.composedPath() : [];
    for (var i = 0; i < path.length; i++) {
      var node = path[i];
      if (node && node.nodeType === 1 && (node.tagName === "A" || node.tagName === "AREA") && node.hasAttribute("href")) return node;
    }
    var target = event.target;
    while (target && target.nodeType !== 1) target = target.parentNode;
    return target && target.closest ? target.closest("a[href], area[href]") : null;
  }

  // Capture phase, before the site's own handlers, which would otherwise
  // send the click on in the frame.
  function onClick(event) {
    if (event.button > 1 || event.defaultPrevented) return;
    var link = linkFrom(event);
    if (!link || link.hasAttribute("download")) return;
    var url;
    try {
      url = new URL(link.href, location.href);
    } catch (error) {
      return;
    }
    if (!/^https?:$/.test(url.protocol)) return;
    if (onSite(url.hostname) && !isRedirect(url)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var target = link.getAttribute("target") || "";
    var newTab = event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1 || (target && target !== "_self" && target !== "_top" && target !== "_parent");
    send({ type: "navigate", url: url.href, newTab: !!newTab, background: !!(event.ctrlKey || event.metaKey || event.button === 1) });
  }
  window.addEventListener("click", onClick, true);
  window.addEventListener("auxclick", function (event) {
    if (event.button === 1) onClick(event);
  }, true);

  // Browser shortcuts keep working while the page has focus (as in the bridge).
  document.addEventListener("keydown", function (event) {
    var key = event.key;
    var mod = event.ctrlKey || event.metaKey;
    var wanted =
      key === "F5" || key === "F6" ||
      (event.altKey && (key === "ArrowLeft" || key === "ArrowRight")) ||
      (mod && /^[lrtwkpj\[\]]$/i.test(key)) ||
      (mod && event.shiftKey && /^o$/i.test(key));
    if (!wanted) return;
    event.preventDefault();
    send({ type: "key", key: key, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey });
  }, true);
})();
