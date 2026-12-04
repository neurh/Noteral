(function () {
  "use strict";
  var config = window.__noteralFrame || {};
  var parent = window.parent;
  if (!parent || parent === window) return;
  var base = config.url || "";
  var scheme = config.scheme === "dark" || config.scheme === "light" ? config.scheme : "";
  var appBase = location.protocol + "//" + location.host;
  var resourcePath = "/__browse/r/";

  function send(message) {
    message.source = "noteral-browse";
    try {
      parent.postMessage(message, "*");
    } catch (error) {}
  }
  // The frame's own marker parameter (web.MirrorParam): the page lives at
  // the site's path on the app's origin, with this added to its query.
  var mirrorParam = "__noteral";
  var mirrorPair = (function () {
    var pairs = location.search.slice(1).split("&");
    for (var i = 0; i < pairs.length; i++) if (pairs[i].indexOf(mirrorParam + "=") === 0) return pairs[i];
    return "";
  })();
  function withoutMirror(search) {
    var kept = String(search || "").replace(/^\?/, "").split("&").filter(function (pair) {
      return pair && pair.indexOf(mirrorParam + "=") !== 0;
    });
    return kept.length ? "?" + kept.join("&") : "";
  }
  function withMirror(search) {
    if (!mirrorPair) return search;
    var clean = withoutMirror(search);
    return (clean ? clean + "&" : "?") + mirrorPair;
  }
  // The document lives at the app's address, so addresses scripts build from
  // location point at the app; those were meant for the site.
  function toSite(u) {
    if (u.protocol + "//" + u.host !== appBase) return u;
    if (u.pathname.indexOf("/__browse") === 0 && !mirrorPair) {
      var site = unproxy(u.href);
      return site ? new URL(site) : u;
    }
    if (u.pathname.indexOf(resourcePath) === 0) {
      var resource = unproxy(u.href);
      if (resource) return new URL(resource);
    }
    return new URL(u.pathname + withoutMirror(u.search) + u.hash, base);
  }
  function absolute(href) {
    try {
      var u = toSite(new URL(href, base || document.baseURI));
      // Relative addresses resolve against the site, so one a script built
      // from location.search still carries the frame's marker.
      if (mirrorPair && u.search.indexOf(mirrorParam + "=") >= 0) u.search = withoutMirror(u.search);
      return u.href;
    } catch (error) {
      return "";
    }
  }
  // The site address behind a resource-proxy address, or "".
  function unproxy(href) {
    var at = String(href || "").indexOf(appBase + resourcePath);
    if (at !== 0) return "";
    var rest = String(href).slice(appBase.length + resourcePath.length);
    if (rest.charAt(0) === "~") rest = rest.slice(rest.indexOf("/") + 1);
    var cut = rest.indexOf("/");
    if (cut < 0) return "";
    var proto = rest.slice(0, cut);
    if (proto !== "http" && proto !== "https") return "";
    return proto + "://" + rest.slice(cut + 1);
  }
  function samePage(target) {
    try {
      var a = new URL(target);
      var b = new URL(base);
      return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search && !!a.hash;
    } catch (error) {
      return false;
    }
  }

  var nativeFetch = window.fetch;

  // The page runs in an opaque origin, where touching storage or cookies
  // throws. Give it in-memory stand-ins so ordinary sites keep working.
  function memoryStorage() {
    var data = {};
    return {
      get length() { return Object.keys(data).length; },
      key: function (i) { return Object.keys(data)[i] || null; },
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); },
      removeItem: function (k) { delete data[k]; },
      clear: function () { data = {}; },
    };
  }
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try {
      window[name].length;
    } catch (error) {
      try {
        Object.defineProperty(window, name, { value: memoryStorage(), configurable: true });
      } catch (ignored) {}
    }
  });
  // document.cookie starts with the cookies the site set for scripts, and
  // cookies scripts set go to the app's jar too, so the site's own requests
  // (which the proxy makes) carry them.
  var cookieWrites = Promise.resolve();
  try {
    document.cookie;
  } catch (error) {
    var jar = {};
    String(config.cookies || "").split(/;\s*/).forEach(function (pair) {
      var at = pair.indexOf("=");
      if (at > 0) jar[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
    });
    try {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: function () {
          return Object.keys(jar).map(function (k) { return k + "=" + jar[k]; }).join("; ");
        },
        set: function (value) {
          var text = String(value);
          var pair = text.split(";")[0];
          var at = pair.indexOf("=");
          if (at <= 0) return;
          var name = pair.slice(0, at).trim();
          var expired = /;\s*max-age\s*=\s*(0|-\d+)\s*(;|$)/i.test(text) || (function () {
            var match = /;\s*expires\s*=\s*([^;]+)/i.exec(text);
            var when = match ? Date.parse(match[1]) : NaN;
            return !isNaN(when) && when <= Date.now();
          })();
          if (expired) delete jar[name];
          else jar[name] = pair.slice(at + 1).trim();
          if (typeof nativeFetch === "function" && /^https?:/i.test(base)) {
            var write = nativeFetch(appBase + resourcePath + "~cookie", {
              method: "POST",
              mode: "no-cors",
              credentials: "omit",
              keepalive: true,
              body: JSON.stringify({ url: base, cookie: text }),
            }).then(function () {}, function () {});
            cookieWrites = Promise.all([cookieWrites, write]).then(function () {});
          }
        },
      });
    } catch (ignored) {}
  }

  // Storage the opaque origin refuses outright: answer with empty stand-ins
  // instead of the SecurityError that stops some sites from rendering.
  function guard(target, name, value) {
    try {
      target[name];
    } catch (error) {
      try {
        Object.defineProperty(target, name, { value: value, configurable: true });
      } catch (ignored) {}
    }
  }
  function memoryCache() {
    var entries = [];
    function find(request) {
      var url = typeof request === "string" ? absolute(request) : request && request.url;
      for (var i = 0; i < entries.length; i++) if (entries[i].url === url) return i;
      return -1;
    }
    return {
      match: function (request) {
        var at = find(request);
        return Promise.resolve(at < 0 ? undefined : entries[at].response.clone());
      },
      matchAll: function () { return Promise.resolve(entries.map(function (e) { return e.response.clone(); })); },
      put: function (request, response) {
        var at = find(request);
        var entry = { url: typeof request === "string" ? absolute(request) : request.url, response: response };
        if (at < 0) entries.push(entry);
        else entries[at] = entry;
        return Promise.resolve();
      },
      add: function () { return Promise.resolve(); },
      addAll: function () { return Promise.resolve(); },
      delete: function (request) {
        var at = find(request);
        if (at >= 0) entries.splice(at, 1);
        return Promise.resolve(at >= 0);
      },
      keys: function () { return Promise.resolve(entries.map(function (e) { return new Request(e.url); })); },
    };
  }
  var cacheStore = {};
  guard(window, "caches", {
    open: function (name) {
      if (!cacheStore[name]) cacheStore[name] = memoryCache();
      return Promise.resolve(cacheStore[name]);
    },
    has: function (name) { return Promise.resolve(!!cacheStore[name]); },
    delete: function (name) {
      var had = !!cacheStore[name];
      delete cacheStore[name];
      return Promise.resolve(had);
    },
    keys: function () { return Promise.resolve(Object.keys(cacheStore)); },
    match: function () { return Promise.resolve(undefined); },
  });
  guard(navigator, "serviceWorker", undefined);

  // fetch, XMLHttpRequest, beacons and event streams are CORS requests, and
  // sites don't accept the page's opaque origin. Send them through the app's
  // resource proxy, which makes the same request with the page's cookies and
  // lets the page read the answer.
  function proxied(target, sheetScheme) {
    var u;
    try {
      u = new URL(String(target), base || document.baseURI);
    } catch (error) {
      return "";
    }
    if (u.protocol + "//" + u.host === appBase) {
      // Scripts that build addresses from location get the app's own
      // origin back; anything outside the proxy was meant for the site.
      if (u.pathname.indexOf(resourcePath) === 0) return u.href;
      if (u.pathname.indexOf("/__browse") === 0) return "";
      try {
        u = new URL(u.pathname + u.search, base);
      } catch (error) {
        return "";
      }
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return appBase + resourcePath + (sheetScheme ? "~" + sheetScheme + "/" : "") + u.protocol.slice(0, -1) + "/" + u.host + u.pathname + u.search;
  }
  function unsafe(method) {
    return !/^(get|head)$/i.test(method || "GET");
  }
  if (typeof nativeFetch === "function") {
    window.fetch = function (input, init) {
      var isRequest = typeof Request !== "undefined" && input instanceof Request;
      var url = isRequest ? input.url : input instanceof URL ? input.href : String(input);
      var to = proxied(url);
      if (!to) return nativeFetch.apply(this, arguments);
      var options = {};
      var key;
      if (isRequest) {
        options = { method: input.method, headers: new Headers(input.headers), credentials: input.credentials, cache: input.cache, redirect: input.redirect, signal: input.signal, referrerPolicy: input.referrerPolicy };
      }
      if (init) for (key in init) options[key] = init[key];
      var headers = new Headers(options.headers || undefined);
      if (unsafe(options.method)) headers.set("X-Noteral-Page", base);
      options.headers = headers;
      if (options.mode === "navigate" || options.mode === "same-origin") delete options.mode;
      if (isRequest && unsafe(options.method) && !(init && "body" in init)) {
        return Promise.all([input.clone().arrayBuffer(), cookieWrites]).then(function (done) {
          options.body = done[0];
          return nativeFetch(to, options);
        });
      }
      return cookieWrites.then(function () {
        return nativeFetch(to, options);
      });
    };
  }

  // Answers name the proxy as their address; scripts that check where a
  // request ended up (redirect handling, Turbo, htmx) want the site's.
  function siteAddress(raw, final) {
    if (final) return final;
    return unproxy(raw) || raw;
  }
  function patchGetter(proto, name, wrap) {
    var desc = proto && Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || !desc.get) return;
    try {
      Object.defineProperty(proto, name, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return wrap.call(this, desc.get.call(this)); },
      });
    } catch (ignored) {}
  }
  if (typeof Response !== "undefined") {
    patchGetter(Response.prototype, "url", function (raw) {
      var final = "";
      try { final = unproxy(raw) ? this.headers.get("X-Noteral-Url") || "" : ""; } catch (error) {}
      return siteAddress(raw, final);
    });
  }
  if (typeof XMLHttpRequest !== "undefined") {
    patchGetter(XMLHttpRequest.prototype, "responseURL", function (raw) {
      var final = "";
      try { final = unproxy(raw) && this.readyState >= 2 ? this.getResponseHeader("X-Noteral-Url") || "" : ""; } catch (error) {}
      return siteAddress(raw, final);
    });
  }
  if (typeof XMLHttpRequest !== "undefined") {
    var xhrOpen = XMLHttpRequest.prototype.open;
    var xhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      var to = proxied(url);
      this.__noteralPage = false;
      if (to) {
        args[1] = to;
        this.__noteralPage = unsafe(method);
      }
      return xhrOpen.apply(this, args);
    };
    XMLHttpRequest.prototype.send = function () {
      if (this.__noteralPage) {
        try {
          this.setRequestHeader("X-Noteral-Page", base);
        } catch (error) {}
      }
      return xhrSend.apply(this, arguments);
    };
  }
  if (navigator.sendBeacon) {
    var beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      return beacon(proxied(url) || url, data);
    };
  }
  if (typeof EventSource !== "undefined") {
    var NativeEventSource = EventSource;
    window.EventSource = function (url, options) {
      return new NativeEventSource(proxied(url) || url, options);
    };
    window.EventSource.prototype = NativeEventSource.prototype;
  }

  // Scripts and stylesheets a page adds itself get the same treatment the
  // proxy gives the ones in its markup: module scripts and stylesheets load
  // through the proxy (they need CORS, and stylesheets follow the app's
  // theme), and other scripts drop crossorigin/integrity so they load
  // without CORS, which every site allows.
  function prepare(node) {
    if (!node || node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === "SCRIPT") {
      var src = node.getAttribute("src");
      if (!src) return;
      if (/^\s*module\s*$/i.test(node.getAttribute("type") || "")) {
        var to = unproxy(node.src) ? "" : proxied(src);
        if (to) node.setAttribute("src", to);
      } else {
        node.removeAttribute("crossorigin");
      }
      node.removeAttribute("integrity");
    } else if (tag === "LINK") {
      var href = node.getAttribute("href");
      if (!href) return;
      var rel = " " + String(node.getAttribute("rel") || "").toLowerCase() + " ";
      var as = String(node.getAttribute("as") || "").toLowerCase();
      var sheet = rel.indexOf(" stylesheet ") >= 0 || (rel.indexOf(" preload ") >= 0 && as === "style");
      var cors = sheet || rel.indexOf(" modulepreload ") >= 0 || (rel.indexOf(" preload ") >= 0 && (as === "font" || as === "fetch" || as === "script"));
      if (cors && !unproxy(node.href)) {
        var next = proxied(href, sheet ? scheme : "");
        if (next) node.setAttribute("href", next);
      }
      node.removeAttribute("integrity");
    } else if (tag === "STYLE" && scheme) {
      themeStyle(node);
    }
  }
  function prepareTree(node) {
    if (!node) return;
    if (node.nodeType === 11) {
      for (var child = node.firstChild; child; child = child.nextSibling) prepareTree(child);
      return;
    }
    if (node.nodeType !== 1) return;
    prepare(node);
    if (node.querySelectorAll && node.firstElementChild) {
      var inner = node.querySelectorAll("script[src], link[href], style");
      for (var i = 0; i < inner.length; i++) prepare(inner[i]);
    }
  }
  function patchInsert(proto, name, nodesAt) {
    var original = proto && proto[name];
    if (typeof original !== "function") return;
    proto[name] = function () {
      for (var i = nodesAt; i < arguments.length; i++) {
        if (arguments[i] && typeof arguments[i] === "object") prepareTree(arguments[i]);
      }
      return original.apply(this, arguments);
    };
  }
  patchInsert(Node.prototype, "appendChild", 0);
  patchInsert(Node.prototype, "insertBefore", 0);
  patchInsert(Node.prototype, "replaceChild", 0);
  patchInsert(Element.prototype, "append", 0);
  patchInsert(Element.prototype, "prepend", 0);
  patchInsert(Element.prototype, "before", 0);
  patchInsert(Element.prototype, "after", 0);
  patchInsert(Element.prototype, "replaceWith", 0);
  patchInsert(Element.prototype, "insertAdjacentElement", 1);

  // The app's theme. The proxy already rewrote the page's own stylesheets;
  // media queries scripts ask about, and styles they add, follow it here.
  var colorSchemeQuery = /\(\s*prefers-color-scheme\s*:\s*(dark|light|no-preference)\s*\)/gi;
  var colorSchemeBoth = /(color-scheme\s*:\s*)(light\s+dark|dark\s+light)\b/gi;
  function themeCss(css) {
    if (!scheme || !css || String(css).indexOf("color-scheme") < 0) return css;
    return String(css)
      .replace(colorSchemeQuery, function (match, want) {
        return want.toLowerCase() === scheme ? "(min-width:0px)" : "(min-width:100000px)";
      })
      .replace(colorSchemeBoth, "$1" + scheme);
  }
  // Styles scripts build (web components' constructed sheets) name images
  // relative to the site. Mask images and fonts always load with CORS, which
  // an opaque origin fails against the site, so send them through the proxy.
  var cssUrl = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  function sheetCss(css) {
    if (css == null) return css;
    var text = String(css);
    if (text.indexOf("url(") >= 0) {
      text = text.replace(cssUrl, function (match, quote, ref) {
        if (/^(data|blob|about):|^#/i.test(ref)) return match;
        var next = proxied(ref, "");
        return next ? "url(" + quote + next + quote + ")" : match;
      });
    }
    return themeCss(text);
  }
  function themeStyle(node) {
    var text = node.textContent;
    var next = sheetCss(text);
    if (next !== text) node.textContent = next;
  }
  if (typeof CSSStyleSheet !== "undefined") {
    var sheetProto = CSSStyleSheet.prototype;
    ["insertRule", "replace", "replaceSync"].forEach(function (name) {
      var original = sheetProto[name];
      if (typeof original !== "function") return;
      sheetProto[name] = function (text) {
        var args = Array.prototype.slice.call(arguments);
        args[0] = sheetCss(text);
        return original.apply(this, args);
      };
    });
  }
  if (scheme) {
    var nativeMatchMedia = window.matchMedia;
    if (typeof nativeMatchMedia === "function") {
      window.matchMedia = function (query) {
        return nativeMatchMedia.call(window, themeCss(String(query)));
      };
    }
  }
  // Style text that scripts write (CSS-in-JS libraries, web components'
  // shadow roots): only <style> elements are watched for text changes, not
  // the whole page. Rewriting is idempotent, so a rewrite never loops.
  var styleText = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var node = records[i].target;
      while (node && node.tagName !== "STYLE") node = node.parentNode;
      if (node) themeStyle(node);
    }
  });
  function watchStyle(node) {
    if (node.__noteralWatched) return;
    node.__noteralWatched = true;
    themeStyle(node);
    styleText.observe(node, { subtree: true, childList: true, characterData: true });
  }
  var styleAdded = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var added = records[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        var node = added[j];
        if (node.nodeType !== 1 && node.nodeType !== 11) continue;
        if (node.tagName === "STYLE") watchStyle(node);
        else if (node.querySelectorAll) {
          var inner = node.querySelectorAll("style");
          for (var k = 0; k < inner.length; k++) watchStyle(inner[k]);
        }
      }
    }
  });
  styleAdded.observe(document, { subtree: true, childList: true });
  var nativeAttachShadow = Element.prototype.attachShadow;
  if (typeof nativeAttachShadow === "function") {
    Element.prototype.attachShadow = function () {
      var root = nativeAttachShadow.apply(this, arguments);
      try {
        styleAdded.observe(root, { subtree: true, childList: true });
      } catch (error) {}
      return root;
    };
  }

  // The page's scrollbar track (frame.go, frameScrollbars) takes the page's
  // own background, so a dark page never gets a white strip beside it.
  function pageBackground() {
    var nodes = [document.body, document.documentElement];
    for (var i = 0; i < nodes.length; i++) {
      if (!nodes[i]) continue;
      var color = getComputedStyle(nodes[i]).backgroundColor;
      if (color && !/^(transparent|rgba\([^)]*,\s*0\))$/.test(color)) return color;
    }
    return "";
  }
  // Written into the bridge's own <style>, never onto <html>, so pages that
  // hydrate their root element see the markup they rendered.
  var pageBg = null;
  var scrollStyle = null;
  var scrollCss = "";
  function syncPageBackground() {
    if (!scrollStyle) {
      scrollStyle = document.querySelector("style[data-noteral]");
      if (!scrollStyle) return;
      scrollCss = scrollStyle.textContent;
    }
    var color = pageBackground();
    if (color === pageBg) return;
    pageBg = color;
    scrollStyle.textContent = scrollCss + (color ? ":root{--noteral-page-bg:" + color + "}" : "");
  }
  var pageBgQueued = false;
  function queuePageBackground() {
    if (pageBgQueued) return;
    pageBgQueued = true;
    setTimeout(function () {
      pageBgQueued = false;
      syncPageBackground();
    }, 50);
  }
  document.addEventListener("DOMContentLoaded", function () {
    syncPageBackground();
    // Sites switch themes by changing a class or attribute on <html> or <body>.
    var themeWatch = new MutationObserver(queuePageBackground);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "data-color-mode", "theme", "dark"] });
    if (document.body) themeWatch.observe(document.body, { attributes: true, attributeFilter: ["class", "data-theme"] });
  });
  window.addEventListener("load", function () {
    syncPageBackground();
    setTimeout(syncPageBackground, 1000);
  });

  // Single-page sites change the address with the History API. The page
  // lives at the site's path on the app's origin, so the frame's real
  // address moves along (location.pathname, .search and .hash stay right
  // for the site's router); the app is told the site address either way.
  var siteOrigin = "";
  try {
    siteOrigin = new URL(base).origin;
  } catch (error) {}
  ["pushState", "replaceState"].forEach(function (name) {
    var original = history[name];
    if (typeof original !== "function") return;
    history[name] = function (state, title, url) {
      var moved = false;
      if (url != null && url !== "" && mirrorPair) {
        try {
          var target = new URL(absolute(String(url)));
          if (target.origin === siteOrigin) {
            // Absolute: a relative address would resolve against the
            // site's <base>, which the frame's own URL may not change to.
            original.call(history, state, title, appBase + target.pathname + withMirror(target.search) + target.hash);
            moved = true;
          }
        } catch (error) {}
      }
      if (!moved) {
        try {
          original.call(history, state, title);
        } catch (error) {}
      }
      if (url != null && url !== "") {
        var next = absolute(String(url));
        if (/^https?:/i.test(next)) {
          base = next;
          // Relative addresses resolve against the new address, as they
          // would on the site.
          var baseTag = document.querySelector("base[data-noteral]");
          if (baseTag) baseTag.setAttribute("href", next);
          send({ type: "location", url: next, soft: name === "pushState" ? "push" : "replace" });
        }
      }
    };
  });

  window.open = function (url) {
    var target = absolute(url == null ? "" : String(url));
    if (/^https?:/i.test(target)) send({ type: "navigate", url: target, newTab: true });
    return null;
  };

  function linkFrom(event) {
    var node = event.target;
    while (node && node.nodeType !== 1) node = node.parentNode;
    return node && node.closest ? node.closest("a[href], area[href]") : null;
  }
  // Links are handled after the page's own handlers, so single-page sites
  // route in place (and load their data) the way they do in a browser. Only
  // a click the page left alone becomes an app navigation.
  function onClick(event) {
    if (event.defaultPrevented || event.button > 1 || event.__noteralDone) return;
    var link = linkFrom(event);
    if (!link || link.hasAttribute("download")) return;
    var href = link.getAttribute("href") || "";
    if (!href || /^\s*javascript:/i.test(href)) return;
    if (href.charAt(0) === "#") return;
    var target = absolute(href);
    if (!/^https?:/i.test(target)) return;
    if (samePage(target)) return;
    event.__noteralDone = true;
    event.preventDefault();
    var newTab = event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1 || (link.target && link.target !== "_self" && link.target !== "_top" && link.target !== "_parent");
    send({ type: "navigate", url: target, newTab: !!newTab, background: !!(event.ctrlKey || event.metaKey || event.button === 1) });
  }
  // A page that stops the click on its way up still gets its default
  // navigation, which would leave the proxy: catch it right after that
  // handler has run.
  function watchStop(event) {
    ["stopPropagation", "stopImmediatePropagation"].forEach(function (name) {
      var original = event[name];
      event[name] = function () {
        if (!event.__noteralWatched) {
          event.__noteralWatched = true;
          Promise.resolve().then(function () { onClick(event); });
        }
        return original.apply(event, arguments);
      };
    });
  }
  window.addEventListener("click", watchStop, true);
  window.addEventListener("auxclick", watchStop, true);
  window.addEventListener("click", onClick);
  window.addEventListener("auxclick", function (event) {
    if (event.button === 1) onClick(event);
  });

  // Form submissions. Pages load through a GET-only proxy, so the browser's
  // own submission would leave it (and hit the site's frame block, a blank
  // page). The page's handlers run first: sites that search with script
  // (they cancel the event and load results themselves) keep doing so, and
  // only a submission the page left alone becomes an app navigation.
  function formNavigation(form, submitter) {
    var attr = function (name, formName) {
      if (submitter && submitter.hasAttribute && submitter.hasAttribute(formName)) return submitter.getAttribute(formName) || "";
      return form.getAttribute(name) || "";
    };
    var method = attr("method", "formmethod").toLowerCase() || "get";
    if (method === "dialog") return null;
    var actionAttr = attr("action", "formaction");
    var action = absolute(actionAttr || base);
    if (!/^https?:/i.test(action)) return null;
    // Search boxes that POST (DuckDuckGo's HTML page does) work just as well
    // as GET; sign-in and upload forms don't, so those go to the site itself.
    if (method !== "get" && form.querySelector("input[type=password], input[type=file]")) {
      return { url: action, external: true };
    }
    var url = new URL(action);
    var data;
    try {
      data = new FormData(form, submitter || undefined);
    } catch (error) {
      data = new FormData(form);
    }
    var params = new URLSearchParams();
    data.forEach(function (value, key) {
      if (typeof value === "string") params.append(key, value);
    });
    url.search = params.toString();
    var target = attr("target", "formtarget");
    return { url: url.href, newTab: !!target && target !== "_self" && target !== "_top" && target !== "_parent" };
  }
  function sendForm(form, submitter) {
    var next = formNavigation(form, submitter);
    if (!next) return false;
    if (next.external) send({ type: "navigate", url: next.url, external: true });
    else send({ type: "navigate", url: next.url, newTab: next.newTab });
    return true;
  }
  function onSubmit(event) {
    if (event.defaultPrevented || event.__noteralDone) return;
    var form = event.target;
    if (!form || form.tagName !== "FORM") return;
    event.__noteralDone = true;
    if (!formNavigation(form, event.submitter)) return;
    event.preventDefault();
    sendForm(form, event.submitter);
  }
  // A page that stops the submit on its way up still gets the browser's
  // submission: decide right after that handler has run.
  window.addEventListener("submit", function (event) {
    ["stopPropagation", "stopImmediatePropagation"].forEach(function (name) {
      var original = event[name];
      event[name] = function () {
        if (!event.__noteralWatched) {
          event.__noteralWatched = true;
          Promise.resolve().then(function () { onSubmit(event); });
        }
        return original.apply(event, arguments);
      };
    });
  }, true);
  window.addEventListener("submit", onSubmit);
  // form.submit() fires no submit event, and requestSubmit() from a script
  // submits before a microtask could look: route both here. (Without the
  // Navigation API, WebKit included, nothing else would catch them.)
  try {
    var nativeSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      if (sendForm(this, null)) return;
      return nativeSubmit.apply(this, arguments);
    };
    if (typeof HTMLFormElement.prototype.requestSubmit === "function") {
      // A submit event sent from here has no default action, so the page's
      // handlers decide and onSubmit (above) navigates when they don't.
      HTMLFormElement.prototype.requestSubmit = function (submitter) {
        if (!this.noValidate && !(submitter && submitter.formNoValidate) && typeof this.reportValidity === "function" && !this.reportValidity()) return;
        var event;
        try {
          event = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: submitter || null });
        } catch (error) {
          event = new Event("submit", { bubbles: true, cancelable: true });
        }
        this.dispatchEvent(event);
      };
    }
  } catch (error) {}

  // Scripts that move the page on their own (location.href = …, meta refresh)
  // would leave the proxy and hit the site's frame block. Where the browser
  // has the Navigation API, catch those and hand them to the app too.
  if (window.navigation && typeof window.navigation.addEventListener === "function") {
    window.navigation.addEventListener("navigate", function (event) {
      if (!event.cancelable || event.hashChange || event.downloadRequest || event.navigationType === "traverse") return;
      var target = event.destination && event.destination.url;
      if (!target || !/^https?:/i.test(target)) return;
      if (event.formData) {
        // A POST the submit handlers never saw: the proxy only GETs, so
        // send the fields as a query, or, with a file, open the site itself.
        var hasFile = false;
        var fields = new URLSearchParams();
        event.formData.forEach(function (value, key) {
          if (typeof value === "string") fields.append(key, value);
          else hasFile = true;
        });
        try {
          var posted = new URL(absolute(target));
          if (hasFile) {
            event.preventDefault();
            send({ type: "navigate", url: posted.href, external: true });
            return;
          }
          posted.search = fields.toString();
          target = posted.href;
        } catch (error) {
          return;
        }
      }
      try {
        var dest = new URL(target);
        // Reloads and moves within the proxy load fine on their own.
        if (dest.protocol + "//" + dest.host === appBase && dest.pathname.indexOf("/__browse") === 0) return;
        if (dest.origin === location.origin) return;
        if (dest.protocol + "//" + dest.host === appBase) target = new URL(dest.pathname + dest.search + dest.hash, base).href;
      } catch (error) {
        return;
      }
      event.preventDefault();
      send({ type: "navigate", url: target, newTab: false, replace: event.navigationType === "replace" || event.navigationType === "reload" });
    });
  }

  // Browser shortcuts keep working while the page has focus.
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

  // Right-click: the app draws the menu, with what was under the pointer.
  // Pages that draw their own menu (they cancel the event) keep it.
  var menuTarget = null;
  function editableFrom(node) {
    while (node && node.nodeType !== 1) node = node.parentNode;
    if (!node) return null;
    if (node.tagName === "TEXTAREA") return node.disabled ? null : node;
    if (node.tagName === "INPUT") {
      var type = (node.getAttribute("type") || "text").toLowerCase();
      if (!/^(text|search|url|email|tel|password|number)$/.test(type) || node.disabled) return null;
      return node;
    }
    if (node.isContentEditable) {
      while (node.parentNode && node.parentNode.isContentEditable) node = node.parentNode;
      return node;
    }
    return null;
  }
  function selectedText(editable) {
    if (editable && (editable.tagName === "INPUT" || editable.tagName === "TEXTAREA")) {
      try {
        if (editable.selectionStart != null && editable.selectionEnd > editable.selectionStart) return editable.value.slice(editable.selectionStart, editable.selectionEnd);
      } catch (error) {}
      return "";
    }
    var selection = window.getSelection();
    return selection ? String(selection) : "";
  }
  window.addEventListener("contextmenu", function (event) {
    if (event.defaultPrevented) return;
    // The element really clicked, inside web components' shadow roots too
    // (event.target stops at their host).
    var path = typeof event.composedPath === "function" ? event.composedPath() : [];
    var node = path.length ? path[0] : event.target;
    while (node && node.nodeType !== 1) node = node.parentNode;
    if (!node) return;
    event.preventDefault();
    var link = null;
    var media = null;
    var editable = null;
    var chain = path.length ? path : [node];
    for (var i = 0; i < chain.length; i++) {
      var el = chain[i];
      if (!el || el.nodeType !== 1) continue;
      if (!link && (el.tagName === "A" || el.tagName === "AREA") && el.hasAttribute("href")) link = el;
      if (!media && /^(IMG|VIDEO|AUDIO)$/.test(el.tagName)) media = el;
      if (!editable) editable = editableFrom(el);
    }
    menuTarget = { editable: editable };
    var info = { type: "contextmenu", x: event.clientX, y: event.clientY, selection: selectedText(editable).slice(0, 20000) };
    if (link) {
      var href = absolute(link.getAttribute("href") || "");
      if (/^https?:/i.test(href)) info.link = { url: href, text: String(link.textContent || "").trim().slice(0, 300) };
    }
    if (media) {
      var src = absolute(media.currentSrc || media.getAttribute("src") || "");
      if (/^https?:/i.test(src)) info.media = { kind: media.tagName.toLowerCase(), url: src, alt: String(media.getAttribute("alt") || "").slice(0, 300) };
    }
    if (editable) {
      var password = editable.tagName === "INPUT" && /^password$/i.test(editable.getAttribute("type") || "");
      info.editable = { password: password, empty: editable.isContentEditable ? !String(editable.textContent || "").trim() : !editable.value };
      if (password) info.selection = "";
    }
    send(info);
  });
  function runCommand(data) {
    var editable = (menuTarget && menuTarget.editable) || editableFrom(document.activeElement);
    if (editable && editable.focus) editable.focus();
    switch (data.command) {
      case "paste":
        if (!editable) return;
        if (!document.execCommand("insertText", false, String(data.text || "")) && (editable.tagName === "INPUT" || editable.tagName === "TEXTAREA")) {
          var start = editable.selectionStart || 0;
          var end = editable.selectionEnd || 0;
          editable.setRangeText(String(data.text || ""), start, end, "end");
          editable.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      case "cut":
        if (editable) document.execCommand("delete");
        return;
      case "undo":
      case "redo":
        document.execCommand(data.command);
        return;
      case "selectAll":
        if (editable && editable.select) editable.select();
        else if (editable) {
          var range = document.createRange();
          range.selectNodeContents(editable);
          var selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        } else document.execCommand("selectAll");
        return;
    }
  }

  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var data = event.data || {};
    if (data.type === "noteral-command") {
      runCommand(data);
      return;
    }
    if (data.type === "noteral-selection") {
      var selection = window.getSelection();
      var html = "";
      if (selection && selection.rangeCount) {
        var holder = document.createElement("div");
        for (var i = 0; i < selection.rangeCount; i++) holder.appendChild(selection.getRangeAt(i).cloneContents());
        html = holder.innerHTML;
      }
      send({ type: "selection", id: data.id, text: selection ? String(selection) : "", html: html });
    }
  });

  function icon() {
    var link = document.querySelector("link[rel~='icon'][href], link[rel='apple-touch-icon'][href]");
    return link ? absolute(link.getAttribute("href")) : "";
  }
  function ready() {
    send({ type: "page", url: base, status: config.status || 0, error: config.error || "", title: document.title || "", icon: icon() });
  }
  send({ type: "location", url: base, status: config.status || 0, error: config.error || "" });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
  var lastTitle = null;
  function watchTitle() {
    var head = document.head || document.documentElement;
    lastTitle = document.title || "";
    new MutationObserver(function () {
      var title = document.title || "";
      if (title === lastTitle) return;
      lastTitle = title;
      send({ type: "title", title: title });
    }).observe(head, { subtree: true, childList: true, characterData: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchTitle);
  else watchTitle();
})();
