  // Right-click in a browser page (internal/web/frame_menu.js, shared by the
  // proxy's bridge and the direct-site helper): the app draws the menu, with
  // what was under the pointer, and runs its edit commands in the page.
  //
  // The listener runs first (capture, on the window) and always keeps the
  // webview's own menu away, so sites that stop the event on its way, or
  // handle it themselves without drawing anything, still get the app's menu.
  // Pages that draw a menu of their own cancel the event: those keep theirs.
  function pageMenu(send, absolute) {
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
    function describe(event) {
      // The element really clicked, inside web components' shadow roots too
      // (event.target stops at their host).
      var path = typeof event.composedPath === "function" ? event.composedPath() : [];
      var node = path.length ? path[0] : event.target;
      while (node && node.nodeType !== 1) node = node.parentNode;
      if (!node) return null;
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
      return info;
    }
    window.addEventListener("contextmenu", function (event) {
      // Read what is under the pointer now: the page's handlers may change
      // the selection or the element as the event goes on.
      var info = describe(event);
      // Did the page cancel it (it draws its own menu)? The webview's menu
      // is cancelled either way, but to the page the event looks untouched
      // until it cancels it itself.
      var cancelled = event.defaultPrevented;
      var prevent = event.preventDefault;
      try {
        Object.defineProperty(event, "preventDefault", {
          configurable: true,
          value: function () {
            cancelled = true;
          },
        });
        Object.defineProperty(event, "defaultPrevented", {
          configurable: true,
          get: function () {
            return cancelled;
          },
        });
        Object.defineProperty(event, "returnValue", {
          configurable: true,
          get: function () {
            return !cancelled;
          },
          set: function (value) {
            if (value === false) cancelled = true;
          },
        });
      } catch (error) {}
      prevent.call(event);
      // Once every handler has had the event.
      setTimeout(function () {
        if (!cancelled && info) send(info);
      }, 0);
    }, true);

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

    // Messages from the app: an edit command, or a request for the selection.
    return function receive(data) {
      data = data || {};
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
    };
  }
