"use strict";
(() => {
  // src/shared/messages.ts
  function isRecord(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  var SCOPE_KINDS = ["current-page", "selection"];
  function parseUiToPluginMessage(raw) {
    if (!isRecord(raw) || typeof raw.type !== "string") return null;
    switch (raw.type) {
      case "resize-window":
        return typeof raw.compact === "boolean" ? { type: raw.type, compact: raw.compact } : null;
      case "request-scope-preview":
        return SCOPE_KINDS.includes(raw.scopeKind) ? { type: raw.type, scopeKind: raw.scopeKind } : null;
      case "collect-batch": {
        if (!Array.isArray(raw.screens)) return null;
        const ok = raw.screens.every(
          (s) => isRecord(s) && typeof s.id === "string" && typeof s.ref === "string" && Array.isArray(s.path) && s.path.every((x) => typeof x === "string")
        );
        return ok ? { type: raw.type, screens: raw.screens } : null;
      }
      case "focus-node":
        return typeof raw.nodeId === "string" && raw.nodeId.length > 0 ? { type: raw.type, nodeId: raw.nodeId } : null;
      case "request-export-preview":
        if (!isRecord(raw.report)) return null;
        if (raw.placement !== void 0 && raw.placement !== "auto" && raw.placement !== "manual") return null;
        return { type: raw.type, report: raw.report, placement: raw.placement === "manual" ? "manual" : "auto" };
      case "show-export-spot":
        return { type: raw.type };
      case "confirm-export":
        return typeof raw.confirmationToken === "string" && raw.confirmationToken.length > 0 ? { type: raw.type, confirmationToken: raw.confirmationToken } : null;
      case "cancel-export":
        return { type: raw.type };
      case "collect-ux-texts":
        return Array.isArray(raw.screenIds) && raw.screenIds.length > 0 && raw.screenIds.length <= 5e3 && raw.screenIds.every((x) => typeof x === "string" && x.length > 0) ? { type: raw.type, screenIds: raw.screenIds } : null;
      case "export-ux-image":
        return typeof raw.screenId === "string" && raw.screenId.length > 0 ? { type: raw.type, screenId: raw.screenId } : null;
      case "apply-ux-fixes": {
        if (!Array.isArray(raw.fixes) || raw.fixes.length === 0 || raw.fixes.length > 400) return null;
        const str3 = (v, max) => typeof v === "string" && v.length <= max;
        const int = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
        const ok = raw.fixes.every((f) => isRecord(f) && str3(f.fixId, 40) && str3(f.nodeId, 200) && f.nodeId.length > 0 && str3(f.expected, 2e4) && str3(f.replacement, 2e4) && Array.isArray(f.edits) && f.edits.length > 0 && f.edits.length <= 200 && f.edits.every((e) => isRecord(e) && str3(e.insert, 2e4) && int(e.start) && int(e.end)));
        if (!ok) return null;
        return {
          type: raw.type,
          fixes: raw.fixes.map((f) => ({
            fixId: f.fixId,
            nodeId: f.nodeId,
            expected: f.expected,
            replacement: f.replacement,
            edits: f.edits.map((e) => ({ start: e.start, end: e.end, insert: e.insert }))
          }))
        };
      }
      case "collect-flow-extras":
        return typeof raw.pageId === "string" && raw.pageId.length > 0 && Array.isArray(raw.screenIds) && raw.screenIds.length > 0 && raw.screenIds.length <= 5e3 && raw.screenIds.every((x) => typeof x === "string" && x.length > 0) ? { type: raw.type, pageId: raw.pageId, screenIds: raw.screenIds } : null;
      case "request-passport-export-preview":
        if (!isRecord(raw.passport)) return null;
        if (raw.placement !== void 0 && raw.placement !== "auto" && raw.placement !== "manual") return null;
        return { type: raw.type, passport: raw.passport, placement: raw.placement === "manual" ? "manual" : "auto" };
      case "tr-find-passports":
        return typeof raw.pageId === "string" && raw.pageId.length > 0 && ids(raw.screenIds) ? { type: raw.type, pageId: raw.pageId, screenIds: raw.screenIds } : null;
      case "tr-read-context":
        return typeof raw.pageId === "string" && raw.pageId.length > 0 && typeof raw.passportId === "string" && raw.passportId.length > 0 && raw.passportId.length <= 200 && ids(raw.screenIds) ? { type: raw.type, pageId: raw.pageId, passportId: raw.passportId, screenIds: raw.screenIds } : null;
      case "tr-collect-texts":
        return Array.isArray(raw.screenIds) && raw.screenIds.length > 0 && raw.screenIds.length <= 5e3 && raw.screenIds.every((x) => typeof x === "string" && x.length > 0 && x.length <= 200) ? { type: raw.type, screenIds: raw.screenIds } : null;
      case "tr-export-image":
        return typeof raw.nodeId === "string" && raw.nodeId.length > 0 && raw.nodeId.length <= 200 && (raw.kind === "screen" || raw.kind === "section") ? { type: raw.type, nodeId: raw.nodeId, kind: raw.kind } : null;
      case "request-review-export-preview":
        if (!isRecord(raw.review)) return null;
        if (raw.placement !== void 0 && raw.placement !== "auto" && raw.placement !== "manual") return null;
        return { type: raw.type, review: raw.review, placement: raw.placement === "manual" ? "manual" : "auto" };
      default:
        return null;
    }
  }
  function ids(v) {
    return Array.isArray(v) && v.length > 0 && v.length <= 5e3 && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 200);
  }

  // src/shared/problems.ts
  var MAX_DIAGNOSTIC_LENGTH = 300;
  function problem(code, userMessage, diagnostic = "") {
    return { code, userMessage, diagnostic: diagnostic.slice(0, MAX_DIAGNOSTIC_LENGTH) };
  }
  function problemFromError(code, userMessage, error) {
    const technical = error instanceof Error ? `${error.name}: ${error.message}` : `non-error thrown: ${typeof error}`;
    return problem(code, userMessage, technical);
  }

  // src/plugin/figma-read/read-screen-nodes.ts
  var DEFAULT_MAX_LAYERS_PER_SCREEN = 2e4;
  var DEFAULT_MAX_TEXT_LENGTH = 500;
  var MAX_URL_LENGTH = 200;
  function toLink(sourceNodeId, trigger, action) {
    let kind = "other";
    let destinationId = null;
    let url = null;
    switch (action.type) {
      case "NODE":
        kind = action.navigation === "OVERLAY" || action.navigation === "SWAP" ? "overlay" : "navigate";
        destinationId = typeof action.destinationId === "string" ? action.destinationId : null;
        break;
      case "BACK":
        kind = "back";
        break;
      case "CLOSE":
        kind = "close";
        break;
      case "URL":
        kind = "url";
        url = typeof action.url === "string" ? action.url.slice(0, MAX_URL_LENGTH) : null;
        break;
      default:
        kind = "other";
    }
    return { sourceNodeId, trigger, kind, destinationId, url };
  }
  function readLinks(node) {
    const reactions = node.reactions;
    if (!reactions || reactions.length === 0) return [];
    const links = [];
    for (const reaction of reactions) {
      const trigger = reaction.trigger && typeof reaction.trigger.type === "string" ? reaction.trigger.type : null;
      const actions = Array.isArray(reaction.actions) ? reaction.actions : reaction.action ? [reaction.action] : [];
      for (const action of actions) {
        if (action && typeof action.type === "string") links.push(toLink(node.id, trigger, action));
      }
    }
    return links;
  }
  function readText(node, maxTextLength) {
    if (node.type !== "TEXT" || typeof node.characters !== "string") return null;
    const full = node.characters;
    return {
      characters: full.slice(0, maxTextLength),
      truncated: full.length > maxTextLength,
      // fontSize бывает символом figma.mixed, если в слое несколько размеров.
      fontSize: typeof node.fontSize === "number" ? node.fontSize : null
    };
  }
  function readScreenNodes(root, identity, maxLayersPerScreen = DEFAULT_MAX_LAYERS_PER_SCREEN, maxTextLength = DEFAULT_MAX_TEXT_LENGTH) {
    var _a;
    const nodes = [];
    const hiddenLayers = [];
    const notes = [];
    let truncatedTexts = 0;
    let unreadable = 0;
    let partial = false;
    const label = `${identity.ref} «${root.name || "без названия"}»`;
    const stack = [
      { node: root, depth: 0, parentId: null, path: [] }
    ];
    while (stack.length > 0) {
      const { node, depth, parentId, path } = stack.pop();
      if (depth > 0 && node.visible === false) {
        hiddenLayers.push({ id: node.id, name: node.name, type: node.type, path });
        continue;
      }
      if (nodes.length >= maxLayersPerScreen) {
        partial = true;
        break;
      }
      let links = [];
      try {
        links = readLinks(node);
      } catch (e) {
        unreadable += 1;
      }
      const text3 = readText(node, maxTextLength);
      if (text3 == null ? void 0 : text3.truncated) truncatedTexts += 1;
      nodes.push({ id: node.id, name: node.name, type: node.type, depth, parentId, text: text3, links });
      const children = (_a = node.children) != null ? _a : [];
      const childPath = path.concat(node.name);
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (child) stack.push({ node: child, depth: depth + 1, parentId: node.id, path: childPath });
      }
    }
    if (partial) {
      notes.push({
        kind: "limitation",
        message: `Экран ${label} собран частично: прочитаны первые ${maxLayersPerScreen} видимых слоёв, остальные не вошли в анализ.`
      });
    }
    if (truncatedTexts > 0) {
      notes.push({
        kind: "limitation",
        message: `Экран ${label}: ${truncatedTexts} текст(а/ов) длиннее ${maxTextLength} символов — сохранено только начало.`
      });
    }
    if (unreadable > 0) {
      notes.push({ kind: "gap", message: `Экран ${label}: у ${unreadable} слоя(ёв) не удалось прочитать прототипные связи.` });
    }
    return {
      screen: {
        ref: identity.ref,
        id: root.id,
        originalName: root.name,
        type: root.type,
        path: identity.path,
        width: typeof root.width === "number" ? Math.round(root.width) : 0,
        height: typeof root.height === "number" ? Math.round(root.height) : 0,
        nodes,
        hiddenLayers,
        collection: partial ? "partial" : "complete"
      },
      notes
    };
  }

  // src/plugin/figma-read/collect-snapshot.ts
  var DEFAULT_BATCH_LAYER_BUDGET = 5e3;
  function isOnPage(node, pageId) {
    const seen = /* @__PURE__ */ new Set();
    let current = node.parent;
    while (current && !seen.has(current.id)) {
      if (current.type === "PAGE") return current.id === pageId;
      seen.add(current.id);
      current = current.parent;
    }
    return false;
  }
  async function collectScreensBatch(api, requests, options = {}) {
    var _a, _b, _c;
    const batchLayerBudget = (_a = options.batchLayerBudget) != null ? _a : DEFAULT_BATCH_LAYER_BUDGET;
    const maxLayersPerScreen = (_b = options.maxLayersPerScreen) != null ? _b : DEFAULT_MAX_LAYERS_PER_SCREEN;
    const maxTextLength = (_c = options.maxTextLength) != null ? _c : DEFAULT_MAX_TEXT_LENGTH;
    const page = api.currentPage();
    const screens = [];
    const missing = [];
    const notes = [];
    let layersRead = 0;
    let processedCount = 0;
    for (const request of requests) {
      if (processedCount > 0 && layersRead >= batchLayerBudget) break;
      processedCount += 1;
      const node = await api.getNodeById(request.id);
      if (!node || node.id !== request.id || node.removed === true || !isOnPage(node, page.id)) {
        missing.push({ id: request.id, ref: request.ref });
        continue;
      }
      const result = readScreenNodes(node, { ref: request.ref, path: request.path }, maxLayersPerScreen, maxTextLength);
      layersRead += result.screen.nodes.length;
      screens.push(result.screen);
      notes.push(...result.notes);
    }
    return {
      document: { fileName: api.fileName(), pageId: page.id, pageName: page.name },
      flowStartingPoints: page.flowStartingPoints.map((fp) => ({ nodeId: fp.nodeId, name: fp.name })),
      limits: { batchLayerBudget, maxLayersPerScreen, maxTextLength },
      screens,
      missing,
      processedCount,
      notes
    };
  }

  // src/shared/result.ts
  function success(value) {
    return { ok: true, value };
  }
  function failure(problem2) {
    return { ok: false, problem: problem2 };
  }

  // src/plugin/figma-navigate/focus-node.ts
  async function focusNode(port, nodeId) {
    const node = await port.getNode(nodeId);
    if (!node || node.id !== nodeId || node.removed === true || node.type === "PAGE" || node.type === "DOCUMENT") {
      return failure(problem("NODE_NOT_FOUND", "Экран или слой не найден в файле. Возможно, его удалили", "focus: node missing"));
    }
    const pageId = port.pageIdOf(node);
    if (!pageId) return failure(problem("NODE_NOT_FOUND", "Не удалось определить страницу экрана.", "focus: no page"));
    if (pageId !== port.currentPageId()) await port.switchToPage(pageId);
    port.selectAndReveal(node);
    const hiddenNote = node.visible === false ? ". Он скрыт, поэтому выделен только в списке слоёв" : "";
    if (node.type === "TEXT") return success({ message: `Слой выделен${hiddenNote}` });
    return success({ message: `Экран выделен${hiddenNote}` });
  }

  // src/plugin/figma-navigate/viewport-beside-panel.ts
  var MIN_FREE_PX = 160;
  var FILL = 0.9;
  function viewportBesidePanel(node, viewport, panelTopLeft, panelWidthPx) {
    const { bounds, zoom } = viewport;
    if (zoom <= 0 || node.width <= 0 || node.height <= 0) return null;
    const viewWpx = bounds.width * zoom;
    const viewHpx = bounds.height * zoom;
    const panelLeftPx = (panelTopLeft.x - bounds.x) * zoom;
    const panelRightPx = panelLeftPx + panelWidthPx;
    const nodeLeftPx = (node.x - bounds.x) * zoom;
    const nodeRightPx = nodeLeftPx + node.width * zoom;
    if (panelRightPx <= 0 || panelLeftPx >= viewWpx) return null;
    if (nodeRightPx <= panelLeftPx || nodeLeftPx >= panelRightPx) return null;
    const left = { a: 0, b: Math.max(0, panelLeftPx) };
    const right = { a: Math.min(viewWpx, panelRightPx), b: viewWpx };
    const free = left.b - left.a >= right.b - right.a ? left : right;
    const freeW = free.b - free.a;
    if (freeW < MIN_FREE_PX) return null;
    const newZoom = Math.min(zoom, FILL * freeW / node.width, FILL * viewHpx / node.height);
    const freeCenterPx = (free.a + free.b) / 2;
    const nodeCenterX = node.x + node.width / 2;
    const nodeCenterY = node.y + node.height / 2;
    return { zoom: newZoom, center: { x: nodeCenterX + (viewWpx / 2 - freeCenterPx) / newZoom, y: nodeCenterY } };
  }

  // src/plugin/figma-navigate/real-focus-port.ts
  function createRealFocusPort(panelWidthPx) {
    return {
      getNode: async (id) => await figma.getNodeByIdAsync(id),
      pageIdOf(node) {
        let current = node.parent;
        while (current && current.type !== "PAGE") current = current.parent;
        return current ? current.id : null;
      },
      currentPageId: () => figma.currentPage.id,
      async switchToPage(pageId) {
        const page = await figma.getNodeByIdAsync(pageId);
        if (page && page.type === "PAGE") await figma.setCurrentPageAsync(page);
      },
      selectAndReveal(node) {
        const sceneNode = node;
        figma.currentPage.selection = [sceneNode];
        figma.viewport.scrollAndZoomIntoView([sceneNode]);
        if (sceneNode.type === "TEXT" && figma.viewport.zoom > TEXT_MAX_ZOOM) figma.viewport.zoom = TEXT_MAX_ZOOM;
        try {
          const raw = sceneNode.absoluteBoundingBox;
          if (!raw) return;
          const box = sceneNode.type === "TEXT" ? padAround(raw, 360, 240) : raw;
          const fit = viewportBesidePanel(box, { bounds: figma.viewport.bounds, zoom: figma.viewport.zoom }, figma.ui.getPosition().canvasSpace, panelWidthPx);
          if (fit) {
            figma.viewport.zoom = fit.zoom;
            figma.viewport.center = fit.center;
          }
        } catch (e) {
        }
      }
    };
  }
  function viewportCenterOn(pageId) {
    if (figma.currentPage.id !== pageId) return null;
    const c = figma.viewport.center;
    return { x: c.x, y: c.y };
  }
  async function revealPageRect(pageId, rect) {
    if (figma.currentPage.id !== pageId) {
      const page = await figma.getNodeByIdAsync(pageId);
      if (page && page.type === "PAGE") await figma.setCurrentPageAsync(page);
    }
    const b = figma.viewport.bounds;
    const z = figma.viewport.zoom;
    if (rect.width > 0 && rect.height > 0 && z > 0) {
      const fit = Math.min(b.width * z / rect.width, b.height * z / rect.height) * 0.9;
      figma.viewport.zoom = Math.max(0.02, Math.min(fit, 1));
    }
    figma.viewport.center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }
  var TEXT_MAX_ZOOM = 2;
  function padAround(b, minW, minH) {
    const width = Math.max(b.width, minW), height = Math.max(b.height, minH);
    return { x: b.x + b.width / 2 - width / 2, y: b.y + b.height / 2 - height / 2, width, height };
  }

  // src/plugin/figma-read/real-figma-read-api.ts
  function createRealFigmaReadApi() {
    return {
      fileName: () => figma.root.name,
      currentPage: () => figma.currentPage,
      selection: () => figma.currentPage.selection,
      getNodeById: async (id) => {
        const node = await figma.getNodeByIdAsync(id);
        return node != null ? node : null;
      }
    };
  }

  // src/plugin/figma-read/resolve-scope.ts
  var SCREEN_TYPES = /* @__PURE__ */ new Set(["FRAME", "COMPONENT", "INSTANCE"]);
  var TRAVERSE_TYPES = /* @__PURE__ */ new Set(["PAGE", "SECTION", "GROUP", "FRAME", "COMPONENT", "INSTANCE"]);
  var SCREEN_NAME_RE = /(screen|экран|page|страниц|artboard|mobile|iphone|android)/i;
  var SCREEN_WRAPPER_RE = /(wrapper|container|group|section|flow|обёртк|оберт|контейнер|группа|секция|флоу)/i;
  function boxOf(n) {
    const box = n.absoluteBoundingBox || { width: n.width || 0, height: n.height || 0 };
    return { w: box.width || 0, h: box.height || 0 };
  }
  function rectOf(n) {
    const b = n.absoluteBoundingBox;
    if (b && typeof b.x === "number" && typeof b.y === "number") return { x: b.x, y: b.y, w: b.width || 0, h: b.height || 0 };
    if (typeof n.x === "number" && typeof n.y === "number") return { x: n.x, y: n.y, w: n.width || 0, h: n.height || 0 };
    return null;
  }
  function stacked(a, b) {
    const ra = rectOf(a);
    const rb = rectOf(b);
    if (!ra || !rb) return false;
    const iw = Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x);
    const ih = Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y);
    if (iw <= 0 || ih <= 0) return false;
    return iw * ih > 0.5 * Math.min(ra.w * ra.h, rb.w * rb.h);
  }
  function separatePlaces(children) {
    const groups = [];
    for (const c of children) {
      const hits = groups.filter((g) => g.some((m) => stacked(m, c)));
      const merged = hits.reduce((acc, g) => acc.concat(g), [c]);
      for (const g of hits) groups.splice(groups.indexOf(g), 1);
      groups.push(merged);
    }
    return groups;
  }
  function isViewport(w, h) {
    const ratio = h ? w / h : 0;
    return w >= 280 && h >= 450 && w * h >= 14e4 && ratio >= 0.24 && ratio <= 2.8;
  }
  function screenEvidence(n) {
    var _a;
    if (!SCREEN_TYPES.has(n.type)) return null;
    const { w, h } = boxOf(n);
    const viewport = isViewport(w, h);
    const name = n.name || "";
    if (SCREEN_WRAPPER_RE.test(name)) return null;
    const named = SCREEN_NAME_RE.test(name);
    if (n.type === "FRAME" && viewport) {
      const viewportChildren = ((_a = n.children) != null ? _a : []).filter((c) => {
        if (c.visible === false || c.type !== "FRAME") return false;
        const cb = boxOf(c);
        return isViewport(cb.w, cb.h);
      });
      const places = separatePlaces(viewportChildren);
      if (places.length >= 2) return null;
      if (places.length === 1 && !named) {
        const area = Math.max(...places[0].map((c) => {
          const cb = boxOf(c);
          return cb.w * cb.h;
        }));
        if (area <= w * h * 0.6) return null;
      }
      return { source: "figma-structure", confidence: "high", signals: ["frame", "viewport-dimensions"] };
    }
    if (named && w >= 240 && h >= 350) {
      return { source: "figma-structure", confidence: "medium", signals: [n.type.toLowerCase(), "screen-like-name"] };
    }
    return null;
  }
  var NS = "neuroredakciya";
  var PASSPORT_NAME_RE = /^Паспорт задачи(\s|$)/i;
  var sharedOf = (n, key) => {
    try {
      return (n.getSharedPluginData ? n.getSharedPluginData(NS, key) : "") || "";
    } catch (e) {
      return "";
    }
  };
  var ownOf = (n, key) => {
    try {
      return (n.getPluginData ? n.getPluginData(key) : "") || "";
    } catch (e) {
      return "";
    }
  };
  function serviceArtifact(n) {
    if (!SCREEN_TYPES.has(n.type)) return null;
    const type = sharedOf(n, "type");
    if (type === "task-passport" || PASSPORT_NAME_RE.test((n.name || "").trim())) {
      let format = "legacy";
      try {
        const data = JSON.parse(ownOf(n, "tp-passport") || "null");
        if (data && typeof data === "object" && data.passport) format = "current";
      } catch (e) {
        format = "legacy";
      }
      return { id: n.id, name: n.name, kind: "passport", format };
    }
    if (type === "text-review" || ownOf(n, "designReviewReportId")) return { id: n.id, name: n.name, kind: "report", format: null };
    return null;
  }
  function isScreenType(type) {
    return SCREEN_TYPES.has(type);
  }
  function makeRef(prefix, index) {
    return `${prefix} ${index + 1}`;
  }
  function describeNode(node, path) {
    var _a, _b, _c;
    const children = (_a = node.children) != null ? _a : [];
    return {
      id: node.id,
      name: node.name,
      type: node.type,
      path,
      width: typeof node.width === "number" ? Math.round(node.width) : 0,
      height: typeof node.height === "number" ? Math.round(node.height) : 0,
      childCount: children.length,
      childFrameCount: children.filter((c) => isScreenType(c.type)).length,
      // Признак экрана для Task Passport: по размеру viewport, по экранному имени или выбран вручную.
      evidence: (_c = (_b = screenEvidence(node)) == null ? void 0 : _b.confidence) != null ? _c : "selected"
    };
  }
  var CANVAS_CONTAINERS = /* @__PURE__ */ new Set(["PAGE", "SECTION", "GROUP"]);
  function walkChildren(container, path, hiddenBy, found, skipped, listNonScreens, artifacts) {
    var _a;
    const listHere = listNonScreens && CANVAS_CONTAINERS.has(container.type);
    let count = 0;
    for (const child of (_a = container.children) != null ? _a : []) {
      const selfHidden = child.visible === false;
      const artifact = serviceArtifact(child);
      if (artifact) {
        if (!selfHidden && !hiddenBy) artifacts.push(artifact);
        continue;
      }
      if (screenEvidence(child)) {
        const hiddenReason = selfHidden ? "скрыт" : hiddenBy ? `скрыт родитель «${hiddenBy}»` : null;
        found.push({ node: child, path, hiddenReason });
        count += 1;
        continue;
      }
      const innerSkipped = [];
      const inside2 = TRAVERSE_TYPES.has(child.type) ? walkChildren(child, path.concat(child.name), hiddenBy != null ? hiddenBy : selfHidden ? child.name : null, found, innerSkipped, listNonScreens, artifacts) : 0;
      count += inside2;
      if (inside2 > 0) skipped.push(...innerSkipped);
      else if (listHere) skipped.push({ id: child.id, name: child.name, type: child.type, path, reason: skipReason(child.type) });
    }
    return count;
  }
  function skipReason(type) {
    switch (type) {
      case "TEXT":
        return "Это текст, а не экран.";
      case "PAGE":
        return "Чтобы проверить страницу целиком, выберите «Вся страница».";
      default:
        return "Это не экран.";
    }
  }
  function ancestry(node) {
    var _a, _b;
    const names = [];
    let hiddenBy = null;
    let current = (_a = node.parent) != null ? _a : null;
    const seen = /* @__PURE__ */ new Set();
    while (current && current.type !== "PAGE" && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      if (current.visible === false && hiddenBy === null) hiddenBy = current.name;
      current = (_b = current.parent) != null ? _b : null;
    }
    return { path: names, hiddenBy };
  }
  function insideArtifact(node) {
    var _a, _b;
    let current = (_a = node.parent) != null ? _a : null;
    while (current && current.type !== "PAGE") {
      if (serviceArtifact(current)) return true;
      current = (_b = current.parent) != null ? _b : null;
    }
    return false;
  }
  function hasAncestorIn(node, ids2) {
    var _a, _b;
    let current = (_a = node.parent) != null ? _a : null;
    while (current) {
      if (ids2.has(current.id)) return current;
      current = (_b = current.parent) != null ? _b : null;
    }
    return null;
  }
  function resolveScope(api, kind) {
    const page = api.currentPage();
    const found = [];
    const skipped = [];
    const artifacts = [];
    if (kind === "current-page") {
      walkChildren(page, [], null, found, skipped, true, artifacts);
    } else {
      const selection = api.selection();
      if (selection.length === 0) {
        return failure(
          problem("NOTHING_SELECTED", "Ничего не выделено. Выделите экраны в Figma или выберите «Вся страница».")
        );
      }
      for (const node of selection) {
        const { path, hiddenBy } = ancestry(node);
        const hiddenReason = node.visible === false ? "скрыт" : hiddenBy ? `скрыт родитель «${hiddenBy}»` : null;
        const artifact = serviceArtifact(node);
        if (artifact) {
          if (!hiddenReason) artifacts.push(artifact);
          continue;
        }
        if (insideArtifact(node)) {
          skipped.push({ id: node.id, name: node.name, type: node.type, path, reason: "Это часть паспорта задачи или отчёта, а не экран." });
          continue;
        }
        if (screenEvidence(node)) {
          found.push({ node, path, hiddenReason });
          continue;
        }
        const inside2 = TRAVERSE_TYPES.has(node.type) ? walkChildren(node, path.concat(node.name), hiddenBy != null ? hiddenBy : node.visible === false ? node.name : null, found, skipped, false, artifacts) : 0;
        if (inside2 > 0) continue;
        if (isScreenType(node.type)) {
          found.push({ node, path, hiddenReason });
        } else if (CANVAS_CONTAINERS.has(node.type)) {
          skipped.push({ id: node.id, name: node.name, type: node.type, path, reason: "Внутри нет экранов." });
        } else {
          skipped.push({ id: node.id, name: node.name, type: node.type, path, reason: skipReason(node.type) });
        }
      }
    }
    const allIds = new Set(found.map((f) => f.node.id));
    const seen = /* @__PURE__ */ new Set();
    const visible = [];
    const hidden = [];
    for (const f of found) {
      if (seen.has(f.node.id)) continue;
      seen.add(f.node.id);
      const container = hasAncestorIn(f.node, allIds);
      if (container) {
        skipped.push({ id: f.node.id, name: f.node.name, type: f.node.type, path: f.path, reason: `Уже входит в экран «${container.name || "Без названия"}».` });
        continue;
      }
      if (f.hiddenReason) {
        hidden.push(Object.assign({ ref: makeRef("Скрытый", hidden.length), reason: "hidden", reasonText: f.hiddenReason }, describeNode(f.node, f.path)));
      } else {
        visible.push(Object.assign({ ref: makeRef("Экран", visible.length) }, describeNode(f.node, f.path)));
      }
    }
    const uniqueArtifacts = artifacts.filter((x, i) => artifacts.findIndex((y) => y.id === x.id) === i);
    if (visible.length === 0) {
      const where = kind === "current-page" ? "На текущей странице" : "Среди выделенного";
      const hint = (hidden.length > 0 ? ` Скрытых экранов: ${hidden.length}, они не проверяются.` : "") + (uniqueArtifacts.some((x) => x.kind === "passport") ? " Паспорт задачи — не экран: выделите экраны вместе с ним." : "");
      return failure(
        problem("NO_SCREENS_IN_SCOPE", `${where} нет видимых экранов.${hint}`, `visible: 0, hidden: ${hidden.length}, skipped: ${skipped.length}`)
      );
    }
    return success({ kind, pageId: page.id, pageName: page.name, screens: visible, hiddenScreens: hidden, skipped, artifacts: uniqueArtifacts });
  }

  // src/shared/schema.ts
  var SCHEMA_VERSION = 2;

  // src/shared/validation.ts
  function isRecord2(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function expectString(obj, key, path, issues) {
    if (typeof obj[key] !== "string") issues.push(`${path}.${key}: ожидалась строка`);
  }
  function expectNullableString(obj, key, path, issues) {
    if (obj[key] !== null && typeof obj[key] !== "string") issues.push(`${path}.${key}: ожидалась строка или null`);
  }
  function expectNumber(obj, key, path, issues) {
    const v = obj[key];
    if (typeof v !== "number" || !Number.isFinite(v)) issues.push(`${path}.${key}: ожидалось число`);
  }
  function expectBoolean(obj, key, path, issues) {
    if (typeof obj[key] !== "boolean") issues.push(`${path}.${key}: ожидалось true/false`);
  }
  function expectOneOf(obj, key, allowed, path, issues) {
    if (!allowed.includes(obj[key])) issues.push(`${path}.${key}: недопустимое значение`);
  }
  function expectArray(obj, key, path, issues) {
    const v = obj[key];
    if (!Array.isArray(v)) {
      issues.push(`${path}.${key}: ожидался массив`);
      return [];
    }
    return v;
  }
  function validateStringArray(v, path, issues) {
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) issues.push(`${path}: ожидался массив строк`);
  }
  function validateExcludedScreen(v, p, issues) {
    if (!isRecord2(v)) return void issues.push(`${p}: ожидался объект`);
    for (const key of ["ref", "id", "name", "type", "reasonText"]) expectString(v, key, p, issues);
    validateStringArray(v.path, `${p}.path`, issues);
    expectOneOf(v, "reason", ["hidden"], p, issues);
  }
  function validateNotCollected(v, p, issues) {
    if (!isRecord2(v)) return void issues.push(`${p}: ожидался объект`);
    for (const key of ["ref", "id", "name", "reasonText"]) expectString(v, key, p, issues);
    validateStringArray(v.path, `${p}.path`, issues);
    expectOneOf(v, "reason", ["stopped", "not-found"], p, issues);
  }
  function validateScreenLabels(value) {
    if (!Array.isArray(value)) return ["labels: ожидался массив"];
    const issues = [];
    value.forEach((l, i) => {
      const p = `labels[${i}]`;
      if (!isRecord2(l)) return void issues.push(`${p}: ожидался объект`);
      expectString(l, "screenId", p, issues);
      expectString(l, "text", p, issues);
      expectOneOf(l, "origin", ["node-name", "suggested", "edited"], p, issues);
      expectBoolean(l, "needsReview", p, issues);
      expectNullableString(l, "suggestionNote", p, issues);
    });
    return issues;
  }
  function validateReviewReport(value) {
    const issues = [];
    if (!isRecord2(value)) return ["report: ожидался объект"];
    if (value.schemaVersion !== SCHEMA_VERSION) issues.push("report.schemaVersion: неподдерживаемая версия");
    expectString(value, "reportId", "report", issues);
    expectString(value, "createdAt", "report", issues);
    expectOneOf(value, "source", ["figma", "demo"], "report", issues);
    expectString(value, "title", "report", issues);
    if (!isRecord2(value.scope)) issues.push("report.scope: ожидался объект");
    else {
      expectString(value.scope, "fileName", "report.scope", issues);
      expectString(value.scope, "pageName", "report.scope", issues);
      expectString(value.scope, "pageId", "report.scope", issues);
      expectOneOf(value.scope, "kind", ["current-page", "selection"], "report.scope", issues);
    }
    if (!isRecord2(value.summary)) issues.push("report.summary: ожидался объект");
    else {
      for (const key of ["screenCount", "nodeCount", "textLayerCount", "linkCount", "internalTransitionCount", "excludedTargetCount", "outsideScopeCount", "noDestinationCount"]) {
        expectNumber(value.summary, key, "report.summary", issues);
      }
    }
    if (!isRecord2(value.coverage)) issues.push("report.coverage: ожидался объект");
    else {
      const c = value.coverage;
      expectOneOf(c, "status", ["complete", "partial"], "report.coverage", issues);
      for (const key of ["visibleScreenCount", "collectedCompleteCount", "hiddenLayerCount"]) expectNumber(c, key, "report.coverage", issues);
      validateStringArray(c.collectedPartialRefs, "report.coverage.collectedPartialRefs", issues);
      expectArray(c, "notCollected", "report.coverage", issues).forEach((n, i) => validateNotCollected(n, `report.coverage.notCollected[${i}]`, issues));
      expectArray(c, "hiddenScreens", "report.coverage", issues).forEach((n, i) => validateExcludedScreen(n, `report.coverage.hiddenScreens[${i}]`, issues));
    }
    expectArray(value, "screens", "report", issues).forEach((s, i) => {
      const p = `report.screens[${i}]`;
      if (!isRecord2(s)) return void issues.push(`${p}: ожидался объект`);
      expectString(s, "ref", p, issues);
      validateStringArray(s.path, `${p}.path`, issues);
      expectOneOf(s, "collection", ["complete", "partial"], p, issues);
      expectString(s, "screenId", p, issues);
      expectString(s, "originalName", p, issues);
      issues.push(...validateScreenLabels([s.label]).map((x) => x.replace("labels[0]", `${p}.label`)));
      for (const key of ["nodeCount", "textLayerCount", "hiddenLayerCount", "outgoingTransitions", "incomingTransitions"]) {
        expectNumber(s, key, p, issues);
      }
      expectArray(s, "textSample", p, issues).forEach((t, k) => {
        if (typeof t !== "string") issues.push(`${p}.textSample[${k}]: ожидалась строка`);
      });
    });
    expectArray(value, "links", "report", issues).forEach((l, i) => {
      const p = `report.links[${i}]`;
      if (!isRecord2(l)) return void issues.push(`${p}: ожидался объект`);
      expectString(l, "fromScreenId", p, issues);
      expectString(l, "fromLayerName", p, issues);
      expectString(l, "toDescription", p, issues);
      expectOneOf(l, "target", ["internal", "excluded", "outside-scope", "no-destination", "not-a-transition"], p, issues);
    });
    expectArray(value, "findings", "report", issues).forEach((f, i) => {
      const p = `report.findings[${i}]`;
      if (!isRecord2(f)) return void issues.push(`${p}: ожидался объект`);
      expectString(f, "message", p, issues);
      expectOneOf(f, "severity", ["info", "warning"], p, issues);
    });
    for (const key of ["gaps", "limitations"]) {
      expectArray(value, key, "report", issues).forEach((t, i) => {
        if (typeof t !== "string") issues.push(`report.${key}[${i}]: ожидалась строка`);
      });
    }
    if (!isRecord2(value.analysis) || value.analysis.modelUsed !== false) {
      issues.push("report.analysis.modelUsed: в этой версии модель не используется");
    }
    return issues;
  }

  // src/core/export-plan/export-style.ts
  var TYPE = {
    title: { size: 28, line: 1.2, bold: true },
    heading: { size: 20, line: 1.3, bold: true },
    subheading: { size: 16, line: 1.35, bold: true },
    body: { size: 15, line: 1.5, bold: false },
    strong: { size: 15, line: 1.5, bold: true },
    muted: { size: 13, line: 1.45, bold: false },
    label: { size: 12, line: 1.35, bold: true }
  };
  var SPACE = {
    /** Поля фрейма. */
    frame: 40,
    /** Между разделами верхнего уровня. */
    section: 40,
    /** Между заголовком раздела и содержимым, между карточками. */
    block: 16,
    /** Между строками внутри карточки. */
    card: 8,
    /** Поля карточки с оттенком. */
    cardPad: 16,
    /** Отступ под линейкой раздела/группы экрана. */
    rule: 12
  };
  var READING_WIDTH = 640;

  // src/core/export-plan/build-export-plan.ts
  function formatLocalStamp(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  var EXPORT_FRAME_WIDTH = 480;
  function pad(n) {
    return n < 10 ? `0${n}` : String(n);
  }
  function buildExportBlocks(report, now) {
    const b = [];
    b.push({ style: "title", text: report.title });
    b.push({
      style: "muted",
      text: `Список экранов, ${formatLocalStamp(now)}. Названия заданы в плагине «Проверка макетов», имена слоёв в Figma не менялись. Анализ макета не выполнялся.`
    });
    const c = report.coverage;
    if (c.status === "partial") {
      const missing = c.notCollected.length + c.collectedPartialRefs.length;
      b.push({ style: "body", text: `Собрано не полностью: ${missing} из ${c.visibleScreenCount} экранов не вошли в список или вошли частично.` });
    }
    report.screens.forEach((screen) => {
      const n = screen.ref.replace(/^\D+/, "");
      const text3 = `${n}. ${screen.label.text}`;
      b.push(report.source === "figma" ? { style: "body", text: text3, linkToNodeId: screen.screenId } : { style: "body", text: text3 });
    });
    return b;
  }
  function estimateExportHeight(blocks, width = EXPORT_FRAME_WIDTH, gap = SPACE.block) {
    return Math.ceil((SPACE.frame * 2 + stackHeight(blocks, width - SPACE.frame * 2, "column", gap)) * 1.25);
  }
  var GROUP_PADDING = SPACE.cardPad;
  var GROUP_GAP = SPACE.card;
  function blockHeight(block, inner) {
    if (block.style === "group") {
      const layout = block.layout || "column";
      const pad3 = block.pad !== void 0 ? block.pad : block.tone ? GROUP_PADDING : 0;
      const gap = block.gap !== void 0 ? block.gap : layout === "column" ? GROUP_GAP : SPACE.block;
      return pad3 * 2 + (block.rule ? SPACE.rule : 0) + stackHeight(block.children || [], inner - pad3 * 2, layout, gap, block.columns);
    }
    const t = TYPE[block.style];
    const charsPerLine = Math.max(10, Math.floor(inner / (t.size * 0.52)));
    const lines = block.text.split("\n").reduce((n, part) => n + Math.max(1, Math.ceil(part.length / charsPerLine)), 0);
    return lines * Math.ceil(t.size * t.line);
  }
  function stackHeight(blocks, inner, layout, gap, columns = 2) {
    if (!blocks.length) return 0;
    if (layout === "row") {
      const fixed = blocks.reduce((n, b) => n + (b.width || 0), 0);
      const flex = blocks.filter((b) => !b.width).length || 1;
      const w = Math.max(40, (inner - fixed - gap * (blocks.length - 1)) / flex);
      return Math.max(...blocks.map((b) => blockHeight(b, b.width || w)));
    }
    if (layout === "grid") {
      const cols = Math.max(1, columns);
      const w = Math.max(40, (inner - gap * (cols - 1)) / cols);
      let h = 0, row = [];
      const flush = () => {
        if (row.length) {
          h += Math.max(...row) + gap;
          row = [];
        }
      };
      for (const b of blocks) {
        if (b.span === "full") {
          flush();
          h += blockHeight(b, inner) + gap;
          continue;
        }
        row.push(blockHeight(b, w));
        if (row.length === cols) flush();
      }
      flush();
      return h;
    }
    return blocks.reduce((h, b) => h + blockHeight(b, inner) + gap, 0);
  }
  function buildExportPlan(report, now) {
    const blocks = buildExportBlocks(report, now);
    return {
      reportId: report.reportId,
      pageId: report.scope.pageId,
      pageName: report.scope.pageName,
      frameName: `${report.title} · ${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`,
      blocks,
      width: EXPORT_FRAME_WIDTH,
      estimatedHeight: estimateExportHeight(blocks),
      placement: null,
      map: null
    };
  }

  // src/shared/task-passport.ts
  var CLAIM_SOURCES = ["brief", "layout", "prototype"];
  var CLAIM_STATUSES = ["fact", "clarify", "hypothesis"];
  var PASSPORT_STATUS = "Черновик: дизайнер дополняет и подтверждает";
  var TASK_TYPE_VALUES = ["new_feature", "improvement", "redesign"];
  var TASK_TYPE_LABEL = { new_feature: "новая функция", improvement: "доработка", redesign: "редизайн" };
  var NO_TASK_TYPE = Object.freeze({ value: null, status: "needs_input", source: null, evidence: null });
  var TASK_TYPE_QUESTION = "Это новая функция, доработка или редизайн?";
  var LINK_BASES = ["prototype", "connector", "target-missing", "model", "none"];
  var DETAIL_GROUPS = ["sources", "screens", "states", "texts", "extra"];
  var DETAIL_TITLE = {
    sources: "Источники и подтверждения",
    screens: "Наблюдения по экранам",
    states: "Ошибки и пограничные состояния",
    texts: "Требования к текстам",
    extra: "Другое из брифа"
  };
  var STORY_ASPECTS = ["user", "now", "change", "result", "scenario", "limits", "confirm"];
  var MAX_STORY = 7;
  var STORY_PARAGRAPH = { user: 0, now: 0, change: 1, result: 1, scenario: 2, limits: 2, confirm: 2 };
  function storyParagraphs(story) {
    const sorted = [...story].sort((a, b) => a.n - b.n);
    if (sorted.length <= 3) return sorted.length ? [sorted] : [];
    const out = [[], [], []];
    for (const x of sorted) out[STORY_PARAGRAPH[x.aspect]].push(x);
    const paras = out.filter((x) => x.length > 0);
    for (let i = 0; i < paras.length && paras.length > 1; ) {
      if (paras[i].length > 1) {
        i++;
        continue;
      }
      const [one] = paras.splice(i, 1);
      if (i > 0) paras[i - 1].push(...one);
      else paras[0].unshift(...one);
    }
    return paras;
  }
  var MAX_TEXT = 3e3;
  var str = (v, max = MAX_TEXT) => typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null;
  function claimOf(r, textKey = "text") {
    const text3 = str(r[textKey]);
    if (!text3) return null;
    const status = r.status === void 0 ? "fact" : r.status;
    if (!CLAIM_STATUSES.includes(status)) return null;
    const sources = Array.isArray(r.sources) ? r.sources : [];
    if (!sources.length || !sources.every((x) => CLAIM_SOURCES.includes(x))) return null;
    const confirm = str(r.confirm, 600);
    if (status !== "fact" && !confirm) return null;
    return { text: text3, status, sources: [...new Set(sources)], confirm: status === "fact" ? null : confirm };
  }
  var ASSUMPTION = /гипотез|предполож|вероятно|по-видимому|скорее всего|возможно,|видимо,|подтвердите/i;
  function guardFact(c, fixes) {
    if (c.status === "fact" && ASSUMPTION.test(c.text)) {
      fixes.add("fact-with-assumption");
      return { text: c.text, status: "clarify", sources: c.sources, confirm: "В тексте есть допущение — подтвердите формулировку" };
    }
    return c;
  }
  var isTaskTypeValue = (v) => typeof v === "string" && TASK_TYPE_VALUES.includes(v);
  var LABEL_VALUE = { "новая функция": "new_feature", "доработка": "improvement", "редизайн": "redesign" };
  function confirmedType(value, source, evidence = null) {
    return { value, status: "confirmed", source, evidence: source === "brief" ? evidence : null };
  }
  function cleanTaskType(raw, legacyBy) {
    if (typeof raw === "string") {
      const v = LABEL_VALUE[raw.trim().toLowerCase()];
      return v ? confirmedType(v, legacyBy === "designer" ? "designer" : "brief") : NO_TASK_TYPE;
    }
    if (!raw || typeof raw !== "object") return NO_TASK_TYPE;
    const t = raw;
    if (t.status !== "confirmed" || !isTaskTypeValue(t.value) || t.source !== "brief" && t.source !== "designer") return NO_TASK_TYPE;
    const ev = typeof t.evidence === "string" && t.evidence.trim() ? t.evidence.trim().slice(0, 300) : null;
    return confirmedType(t.value, t.source, ev);
  }
  var norm = (t) => t.toLowerCase().replace(/[«»"“”„.,:;!?()—–-]/g, " ").replace(/\s+/g, " ").trim();
  function repeats(a, b) {
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [s, l] = x.length < y.length ? [x, y] : [y, x];
    return s.length >= 40 && l.includes(s);
  }
  var MAX_MAIN_QUESTIONS = 5;
  function sameQuestion(a, b) {
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [s, l] = x.length < y.length ? [x, y] : [y, x];
    return s.length >= 20 && l.includes(s);
  }
  var CORE_FIELDS = ["summary", "platform", "now", "next", "userGoal", "businessGoal", "success"];
  function emptyPassport() {
    return {
      story: [],
      core: { title: null, summary: null, taskType: NO_TASK_TYPE, platform: null, now: null, next: null, userGoal: null, businessGoal: null, success: null },
      steps: [],
      constraints: [],
      conflicts: [],
      questions: [],
      details: []
    };
  }
  var REQUIRED_FIELDS = [
    { label: "Название задачи", filled: "есть текст", why: "по нему дизайнер и Text Reviewer находят паспорт" },
    { label: "Что меняется и для кого", filled: "факт или «Уточнить»", why: "без этого редактор не понимает задачу" },
    { label: "Тип задачи", filled: "подтверждён брифом или ответом дизайнера в плагине; вопрос не заполняет", why: "от типа зависит, что сохранить из старых текстов, а что писать заново" },
    { label: "Новое поведение", filled: "факт или «Уточнить»", why: "это суть изменения («Нужно»)" },
    { label: "Сценарий", filled: "не меньше двух шагов", why: "тексты пишутся по шагам пользователя" },
    { label: "Требования к текстам", filled: "хотя бы одно — факт или «Уточнить»", why: "это то, ради чего паспорт нужен редактору" }
  ];
  var REQUIRED_PARTS = REQUIRED_FIELDS.map((f) => f.label);
  var filledClaim = (c) => !!c && (c.status === "fact" || c.status === "clarify");
  function missingRequired(p) {
    const out = [];
    if (!p.core.title) out.push("Название задачи");
    if (!filledClaim(p.core.summary)) out.push("Что меняется и для кого");
    if (p.core.taskType.status !== "confirmed" || !p.core.taskType.value) out.push("Тип задачи");
    if (!filledClaim(p.core.next)) out.push("Новое поведение");
    if (p.steps.length < 2) out.push("Сценарий");
    if (!p.details.some((d) => d.group === "texts" && filledClaim(d.claim))) out.push("Требования к текстам");
    return out;
  }
  var isTypeQuestion = (q) => q.topic === "Тип задачи" || /новая (функция|фича).*доработка.*редизайн/i.test(q.text);
  function withTaskType(p, t) {
    const type = cleanTaskType(t);
    return Object.assign({}, p, {
      core: Object.assign({}, p.core, { taskType: type }),
      questions: type.status === "confirmed" ? p.questions.filter((q) => !isTypeQuestion(q)) : p.questions
    });
  }
  function verifyLink(from, to, links) {
    if (from === null || to === null) return { link: "hypothesis", basis: "model" };
    if (from === to) return { link: "unknown", basis: "model" };
    if (links.some((l) => l.status === "confirmed" && l.from === from && l.to === to)) return { link: "confirmed", basis: "prototype" };
    if (links.some((l) => l.status === "hypothesis" && l.from === from && l.to === to)) return { link: "hypothesis", basis: "connector" };
    if (links.some((l) => l.status === "unknown" && l.from === from && (l.to === null || l.to === to) && l.source === "prototype")) return { link: "unknown", basis: "target-missing" };
    return { link: "hypothesis", basis: "model" };
  }
  function buildPassport(records, links) {
    var _a;
    const p = emptyPassport();
    const fixes = /* @__PURE__ */ new Set();
    let dropped = 0;
    let typeQuestion = false;
    for (const raw of records) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        dropped++;
        continue;
      }
      const r = raw;
      switch (r.kind) {
        case "core": {
          if (r.field === "title") {
            const t = str(r.text, 200);
            if (t) p.core.title = t;
            else dropped++;
          } else if (r.field === "taskType") {
            typeQuestion = true;
            fixes.add("task-type-to-question");
          } else if (CORE_FIELDS.includes(r.field)) {
            const c = claimOf(r);
            if (c) p.core[r.field] = guardFact(c, fixes);
            else dropped++;
          } else dropped++;
          break;
        }
        case "step": {
          const c = claimOf(Object.assign({}, r, { text: r.action }));
          const screen = str(r.screen, 200);
          const n = typeof r.n === "number" && Number.isInteger(r.n) && r.n > 0 ? r.n : null;
          const link2 = r.link;
          if (!c || !screen || n === null || !["confirmed", "hypothesis", "unknown", "end"].includes(link2)) {
            dropped++;
            break;
          }
          const screenN = typeof r.screenN === "number" && Number.isInteger(r.screenN) ? r.screenN : null;
          const g = guardFact(c, fixes);
          const basis = LINK_BASES.includes(r.linkBasis) ? r.linkBasis : "model";
          p.steps.push({ n, screen, screenN, action: c.text, result: (_a = str(r.result)) != null ? _a : "", link: link2, linkBasis: basis, status: g.status, sources: g.sources, confirm: g.confirm });
          break;
        }
        case "constraint": {
          const c = claimOf(r);
          if (c) p.constraints.push(Object.assign(guardFact(c, fixes), { group: str(r.group, 80) }));
          else dropped++;
          break;
        }
        case "story": {
          const c = claimOf(r);
          const n = typeof r.n === "number" && Number.isInteger(r.n) && r.n > 0 ? r.n : null;
          const aspect = STORY_ASPECTS.includes(r.aspect) ? r.aspect : null;
          if (!c || n === null || !aspect || c.text.length > 600) {
            dropped++;
            break;
          }
          if (p.story.some((x) => repeats(x.text, c.text))) {
            fixes.add("duplicate-removed");
            break;
          }
          p.story.push(Object.assign(guardFact(c, fixes), { n, aspect }));
          break;
        }
        case "conflict": {
          const topic = str(r.topic, 200);
          const brief = str(r.brief);
          const layout = str(r.layout);
          const question = str(r.question, 600);
          if (topic && brief && layout && question) p.conflicts.push({ topic, brief, layout, question });
          else dropped++;
          break;
        }
        case "question": {
          const text3 = str(r.text, 600);
          if (!text3) {
            dropped++;
            break;
          }
          if (p.questions.some((q) => norm(q.text) === norm(text3))) {
            fixes.add("question-merged");
            break;
          }
          p.questions.push({ text: text3, topic: str(r.topic, 120), main: r.main !== false });
          break;
        }
        case "detail": {
          const c = claimOf(r);
          const label = str(r.label, 200);
          if (!c || !label || !DETAIL_GROUPS.includes(r.group)) {
            dropped++;
            break;
          }
          p.details.push(Object.assign({ group: r.group, label, claim: guardFact(c, fixes) }, r.derived === true && r.group === "texts" ? { derived: true } : {}));
          break;
        }
        default:
          dropped++;
      }
    }
    p.story.sort((a, b) => a.n - b.n);
    if (p.story.length > MAX_STORY) {
      p.story = p.story.slice(0, MAX_STORY);
      fixes.add("story-trimmed");
    }
    p.steps.sort((a, b) => a.n - b.n);
    p.steps.forEach((s, i) => {
      const next = p.steps[i + 1];
      if (!next) {
        s.link = "end";
        s.linkBasis = "none";
        return;
      }
      if (links) {
        const v = verifyLink(s.screenN, next.screenN, links);
        if (s.link === "confirmed" && v.link !== "confirmed") fixes.add("link-downgraded");
        if (s.link !== "confirmed" && v.link === "confirmed") fixes.add("link-upgraded");
        s.link = v.link;
        s.linkBasis = v.basis;
      } else {
        if (s.link === "end") {
          s.link = "unknown";
          s.linkBasis = "model";
        }
        if (s.link === "confirmed" && s.linkBasis !== "prototype") {
          s.link = "hypothesis";
          s.linkBasis = "model";
          fixes.add("link-downgraded");
        }
        if (s.link !== "confirmed" && s.linkBasis === "prototype") s.linkBasis = "model";
      }
    });
    if (typeQuestion && !p.questions.some((q) => /новая (функция|фича).*доработка.*редизайн/i.test(q.text))) {
      p.questions.unshift({ text: TASK_TYPE_QUESTION, topic: "Тип задачи", main: true });
    }
    const confirms = [
      ...p.story.map((x) => {
        var _a2;
        return (_a2 = x.confirm) != null ? _a2 : "";
      }),
      ...CORE_FIELDS.map((f) => {
        var _a2, _b;
        return (_b = (_a2 = p.core[f]) == null ? void 0 : _a2.confirm) != null ? _b : "";
      }),
      ...p.steps.map((s) => {
        var _a2;
        return (_a2 = s.confirm) != null ? _a2 : "";
      }),
      ...p.constraints.map((c) => {
        var _a2;
        return (_a2 = c.confirm) != null ? _a2 : "";
      }),
      ...p.details.map((d) => {
        var _a2;
        return (_a2 = d.claim.confirm) != null ? _a2 : "";
      }),
      ...p.conflicts.map((c) => c.question)
    ].filter(Boolean);
    const qBefore = p.questions.length;
    p.questions = p.questions.filter((q) => !confirms.some((c) => sameQuestion(c, q.text)));
    if (p.questions.length < qBefore) fixes.add("question-merged");
    let main = 0;
    for (const q of p.questions) {
      if (!q.main) continue;
      if (main >= MAX_MAIN_QUESTIONS) {
        q.main = false;
        fixes.add("question-moved");
      } else main++;
    }
    const stepTexts = [...p.steps.flatMap((s) => [s.action, `${s.action} ${s.result}`, s.result]), ...p.story.map((x) => x.text)].filter(Boolean);
    const cBefore = p.constraints.length;
    p.constraints = p.constraints.filter((c) => !stepTexts.some((t) => repeats(t, c.text)));
    if (p.constraints.length < cBefore) fixes.add("duplicate-removed");
    const shown = [
      ...p.story.map((x) => x.text),
      ...CORE_FIELDS.map((f) => {
        var _a2, _b;
        return (_b = (_a2 = p.core[f]) == null ? void 0 : _a2.text) != null ? _b : "";
      }),
      ...p.steps.map((s) => `${s.action} ${s.result}`),
      ...p.steps.map((s) => s.action),
      ...p.constraints.map((c) => c.text)
    ].filter(Boolean);
    const before = p.details.length;
    p.details = p.details.filter((d, i) => !shown.some((t) => repeats(t, d.claim.text)) && !p.details.slice(0, i).some((e) => repeats(e.claim.text, d.claim.text)));
    if (p.details.length < before) fixes.add("duplicate-removed");
    return { passport: p, dropped, fixes: [...fixes] };
  }
  function normalizePassport(p) {
    if (!p || typeof p !== "object") return null;
    const v = p;
    if (!v.core || typeof v.core !== "object" || !Array.isArray(v.story) || !Array.isArray(v.steps) || !Array.isArray(v.constraints) || !Array.isArray(v.conflicts) || !Array.isArray(v.questions) || !Array.isArray(v.details)) return null;
    const records = [];
    for (const x of v.story) records.push(Object.assign({}, x, { kind: "story" }));
    if (v.core.title) records.push({ kind: "core", field: "title", text: v.core.title });
    for (const f of CORE_FIELDS) {
      const c = v.core[f];
      if (c) records.push(Object.assign({}, c, { kind: "core", field: f }));
    }
    for (const s of v.steps) records.push(Object.assign({}, s, { kind: "step" }));
    for (const c of v.constraints) records.push(Object.assign({}, c, { kind: "constraint" }));
    for (const c of v.conflicts) records.push(Object.assign({}, c, { kind: "conflict" }));
    for (const q of v.questions) records.push(Object.assign({}, q, { kind: "question" }));
    for (const d of v.details) records.push(Object.assign({}, d && d.claim, { kind: "detail", group: d && d.group, label: d && d.label }, d && d.derived ? { derived: true } : {}));
    const built = buildPassport(records, null);
    const dropped = built.dropped;
    const passport = withTaskType(built.passport, cleanTaskType(v.core.taskType, v.core.taskTypeBy));
    return dropped === 0 && missingRequired(passport).length === 0 ? passport : null;
  }
  var PASSPORT_PARTS = ["story", "core", "steps", "constraints", "questions", ...DETAIL_GROUPS];
  var PART_TITLE = Object.assign(
    {},
    DETAIL_TITLE,
    { story: "Рассказ о задаче", core: "Сейчас, нужно и цели", steps: "Сценарий", constraints: "Ограничения и состояния", questions: "Вопросы дизайнеру", texts: "Что донести текстами" }
  );
  function cleanAdditions(raw) {
    if (raw === void 0 || raw === null) return {};
    if (typeof raw !== "object" || Array.isArray(raw)) return null;
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!PASSPORT_PARTS.includes(k) || typeof v !== "string" || v.length > 4e3) return null;
      if (v.trim()) out[k] = v.trim();
    }
    return out;
  }
  function sourceLabel(sources) {
    const names = { brief: "бриф", layout: "макет", prototype: "прототип" };
    return CLAIM_SOURCES.filter((s) => sources.includes(s)).map((s) => names[s]).join(" + ");
  }
  function claimMark(c) {
    if (c.status === "clarify") return { label: "Уточнить", confirm: c.confirm };
    if (c.status === "hypothesis") return { label: "Гипотеза", confirm: c.confirm };
    return { label: sourceLabel(c.sources), confirm: null };
  }
  function questionGroups(qs) {
    const out = [];
    for (const q of qs) {
      const key = q.topic ? q.topic.toLowerCase() : null;
      const g = out.find((x) => (x.topic ? x.topic.toLowerCase() : null) === key);
      if (g) g.items.push(q.text);
      else out.push({ topic: q.topic, items: [q.text] });
    }
    return out;
  }
  function linkLabel(s) {
    if (s.link === "confirmed") return "↓ подтверждено прототипом";
    if (s.link === "hypothesis") return s.linkBasis === "connector" ? "⇣ гипотеза: стрелка на странице, в прототипе связи нет" : "⇣ гипотеза: в прототипе связи нет";
    if (s.link === "unknown") return s.linkBasis === "target-missing" ? "? неизвестно: у связи в прототипе нет цели" : "? переход неизвестен";
    return "";
  }
  function constraintGroups(cs) {
    const out = [];
    for (const c of cs) {
      const name = c.group || "Другое";
      const g = out.find((x) => x.group.toLowerCase() === name.toLowerCase());
      if (g) g.items.push(c);
      else out.push({ group: name, items: [c] });
    }
    return out;
  }
  function storySources(story) {
    const all = new Set(story.flatMap((x) => x.sources));
    return sourceLabel([...all]).split(" + ").join(", ");
  }

  // src/core/task-passport/export-blocks.ts
  var PASSPORT_FRAME_WIDTH = 1e3;
  var STORY_WIDTH = READING_WIDTH;
  var STEP_SCREEN_WIDTH = 260;
  var pad2 = (n) => n < 10 ? `0${n}` : String(n);
  var passportDate = (d) => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
  function paragraphText(story) {
    return story.map((x) => {
      const t = x.text.replace(/\s+$/, "");
      if (x.status === "fact") return t;
      const tag = x.status === "clarify" ? "[уточнить]" : "[гипотеза]";
      return /[.!?…]$/.test(t) ? `${t.slice(0, -1)} ${tag}${t.slice(-1)}` : `${t} ${tag}`;
    }).map((t) => /[.!?…]$/.test(t) ? t : `${t}.`).join(" ");
  }
  var DESIGNER_PREFIX = "Добавлено дизайнером: ";
  var LEGEND = "Зелёная рамка — подтверждено связью прототипа · пунктир — гипотеза или неизвестно";
  var text = (style, t, tone) => tone ? { style, text: t, tone } : { style, text: t };
  var group = (name, children, o = {}) => {
    const g = { style: "group", text: name, layout: o.layout || "column", children: children.filter((c) => !!c) };
    for (const k of ["tone", "dashed", "columns", "width", "span", "gap", "pad", "rule", "bar"]) if (o[k] !== void 0 && o[k] !== false) g[k] = o[k];
    return g;
  };
  var STATUS_TONE = { fact: "neutral", clarify: "clarify", hypothesis: "hypothesis" };
  function markText(c) {
    const m = claimMark(c);
    if (!m.confirm) return m.label;
    return c.status === "clarify" ? `Уточнить: ${m.confirm}` : `Гипотеза — подтвердить: ${m.confirm}`;
  }
  function markBlock(c) {
    return text("label", markText(c), c.status === "fact" ? void 0 : STATUS_TONE[c.status]);
  }
  function addition(p, part) {
    const t = p.additions[part];
    return t ? group(`Дополнение — ${PART_TITLE[part]}`, [text("body", DESIGNER_PREFIX + t)], { tone: "neutral" }) : null;
  }
  function claimCard(title, c) {
    return group(title, [text("strong", title), text("body", c.text), c.status === "fact" ? null : markBlock(c)], { tone: STATUS_TONE[c.status], dashed: c.status === "hypothesis" });
  }
  function buildPassportBlocks(p, now) {
    const v = p.passport;
    const core = v.core;
    const b = [];
    b.push(group("Шапка", [
      text("title", `Паспорт задачи — ${p.flowName}`),
      text("muted", `${p.pageName} / ${p.flowText} · ${passportDate(now)}`),
      group("Статус", [group("Статус", [text("label", PASSPORT_STATUS, "accent")], { tone: "accent", pad: 8, width: 340 })], { layout: "row" })
    ], { gap: 8 }));
    const unsure = v.story.filter((x) => x.status !== "fact" && x.confirm);
    const typeLine = core.taskType.status === "confirmed" && core.taskType.value ? text("muted", `Тип задачи: ${TASK_TYPE_LABEL[core.taskType.value]} (${core.taskType.source === "designer" ? "выбор дизайнера" : "из брифа"})`) : null;
    const storyAdd = addition(p, "story");
    const main = [core.title ? text("heading", core.title) : null];
    if (v.story.length) {
      for (const para of storyParagraphs(v.story)) main.push(text("body", paragraphText(para)));
      main.push(text("muted", `По материалам: ${storySources(v.story)}`));
    } else if (core.summary) {
      main.push(text("body", core.summary.text));
      if (core.summary.status !== "fact") main.push(markBlock(core.summary));
    }
    const side = [
      typeLine,
      unsure.length ? group("Рассказ: подтвердить", [text("strong", "Нужно подтвердить"), ...unsure.map((x) => text("label", `${x.status === "clarify" ? "Уточнить" : "Гипотеза"}: ${x.confirm} (${sourceLabel(x.sources)})`, STATUS_TONE[x.status]))], { gap: 6 }) : null,
      storyAdd
    ];
    if (side.some(Boolean)) {
      b.push(group("Задача", [
        group("Рассказ", main, { width: STORY_WIDTH, gap: 12 }),
        group("Тип и что подтвердить", side, { tone: "neutral", gap: 12 })
      ], { layout: "row", gap: 32 }));
    } else {
      b.push(group("Задача", [group("Рассказ", main, { width: STORY_WIDTH, gap: 12 })], { layout: "row" }));
    }
    const coreAdd = addition(p, "core");
    if (core.next && !v.story.length || coreAdd) {
      b.push(group("Сейчас → Нужно", [
        core.next && !v.story.length ? text("heading", core.now ? "Сейчас → Нужно" : "Нужно") : null,
        core.next && !v.story.length ? group("Сейчас → Нужно", [core.now ? claimCard("Сейчас", core.now) : null, claimCard("Нужно", core.next)], { layout: "row" }) : null,
        coreAdd
      ], { gap: SPACE.block }));
    }
    if (v.steps.length) {
      const scheme = [];
      for (const s of v.steps) {
        scheme.push(group(`Шаг ${s.n}`, [
          group("Экран", [text("subheading", `${s.n}. ${s.screen}`)], { width: STEP_SCREEN_WIDTH }),
          group("Действие", [
            text("body", s.result ? `${s.action} → ${s.result}` : s.action),
            s.status === "fact" ? null : markBlock(s)
          ], { gap: 6 })
        ], { tone: STATUS_TONE[s.status], dashed: s.status === "hypothesis", layout: "row", gap: 24 }));
        if (s.link === "end") continue;
        const tone = s.link === "confirmed" ? "confirmed" : s.link === "hypothesis" ? "hypothesis" : "unknown";
        const name = s.link === "confirmed" ? "Переход: подтверждено" : s.link === "hypothesis" ? "Переход: гипотеза" : "Переход: неизвестно";
        scheme.push(group(name, [text("label", linkLabel(s), tone)], { tone, dashed: s.link !== "confirmed", pad: 8 }));
      }
      b.push(group("Сценарий", [
        text("heading", "Сценарий"),
        text("muted", LEGEND),
        group("Схема шагов", scheme, { gap: 8 }),
        addition(p, "steps")
      ], { gap: 12 }));
    }
    if (v.constraints.length || p.additions.constraints) {
      const cards = constraintGroups(v.constraints).map((g) => group(g.group, [
        text("subheading", g.group),
        ...g.items.flatMap((c) => [text("body", `• ${c.text}`), c.status === "fact" ? null : markBlock(c)])
      ], { tone: "accent", gap: 8 }));
      b.push(group("Ограничения и состояния", [
        text("heading", "Ограничения и состояния"),
        cards.length ? group("Ограничения и состояния", cards, { layout: "grid", columns: 2, gap: 16 }) : null,
        p.additions.constraints ? group("Дополнение — Ограничения и состояния", [text("body", DESIGNER_PREFIX + p.additions.constraints)], { tone: "neutral" }) : null
      ], { gap: 12 }));
    }
    const qGroups = questionGroups(v.questions.filter((q) => q.main));
    if (v.conflicts.length || qGroups.length || p.additions.questions) {
      b.push(group("Вопросы дизайнеру", [
        text("heading", "Вопросы дизайнеру"),
        group("Вопросы дизайнеру", [
          ...v.conflicts.map((c) => group(`Расхождение: ${c.topic}`, [
            text("subheading", `Бриф и макет расходятся: ${c.topic}`),
            text("body", `В брифе: ${c.brief}. В макете: ${c.layout}`),
            text("label", `Решить: ${c.question}`, "conflict")
          ], { gap: 6, span: "full" })),
          ...qGroups.map((g) => group(g.topic || "Вопросы", [g.topic ? text("strong", g.topic) : null, ...g.items.map((q) => text("body", `— ${q}`))], { gap: 4 })),
          p.additions.questions ? group("Дополнение — Вопросы", [text("body", DESIGNER_PREFIX + p.additions.questions)], { span: "full" }) : null
        ], { tone: "question", layout: "grid", columns: 2, gap: 20, pad: 20 })
      ], { gap: 12 }));
    }
    const texts = v.details.filter((d) => d.group === "texts");
    if (texts.length || p.additions.texts) {
      b.push(group("Что донести текстами", [
        text("heading", "Что донести текстами"),
        group("Что донести текстами", [
          ...texts.map((d) => group(d.label, [
            text("strong", d.label),
            text("body", `${d.claim.text}${d.derived ? " (составлено по паспорту)" : ""}`),
            d.claim.status === "fact" ? null : markBlock(d.claim)
          ], { gap: 4 })),
          p.additions.texts ? group("Дополнение — Что донести текстами", [text("body", DESIGNER_PREFIX + p.additions.texts)], { span: "full" }) : null
        ], { layout: "grid", columns: 2, gap: 20 })
      ], { gap: 12, rule: true }));
    }
    return b;
  }
  function buildPassportPlan(p, now, id) {
    const blocks = buildPassportBlocks(p, now);
    return {
      reportId: id,
      pageId: p.pageId,
      pageName: p.pageName,
      frameName: `Паспорт задачи — ${p.flowName}`,
      blocks,
      width: PASSPORT_FRAME_WIDTH,
      gap: SPACE.section,
      estimatedHeight: estimateExportHeight(blocks, PASSPORT_FRAME_WIDTH, SPACE.section),
      placement: null,
      map: null
    };
  }

  // src/shared/text-reviewer.ts
  var TR_HOWS = ["text", "design", "question"];
  var TR_REQ_STATUSES = ["выполнено", "частично", "не найдено", "не проверено"];
  var HOW_LABEL = { text: "исправить текстом", design: "нужно решение команды или дизайнера", question: "задать вопрос" };
  var str2 = (v, max = 1200) => typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null;
  var oneOf = (v, list) => list.includes(v) ? v : null;
  var SCREEN_STATUS_LABEL = {
    "checked-issues": "Проверен, есть замечания",
    "checked-clean": "Проверен, замечаний нет",
    "checked-partial": "Проверен частично",
    "not-checked": "Не проверен"
  };
  var PRACTICAL_LABEL = {
    text: "Можно исправить текстом",
    nontext: "Нужны изменения макета или решение команды",
    unknown: "Пока нельзя решить — не хватает данных"
  };
  function parseHistory(raw, key) {
    if (!raw || typeof raw !== "object") return null;
    const h = raw;
    if (h.version !== 1 || h.key !== key || !Number.isInteger(h.run) || h.run < 1 || !Array.isArray(h.items) || !Array.isArray(h.runs)) return null;
    const items = [];
    for (const x of h.items) {
      const i = x && typeof x === "object" ? x : null;
      if (!i || !str2(i.id, 40) || !str2(i.screenId, 200) || !str2(i.requirement, 20) || !str2(i.issue, 600) || !oneOf(i.how, TR_HOWS) || !oneOf(i.status, ["open", "as-recommended", "own-way", "dropped", "out-of-scope", "done-before", "answered"]) || i.answer !== void 0 && i.answer !== null && !str2(i.answer, 300) || !Number.isInteger(i.firstRun) || !Number.isInteger(i.lastRun)) return null;
      items.push({ id: i.id, screenId: i.screenId, requirement: i.requirement, issue: i.issue, quote: typeof i.quote === "string" ? i.quote : null, how: i.how, variant: typeof i.variant === "string" ? i.variant : null, status: i.status, repeat: i.repeat === true, firstRun: i.firstRun, lastRun: i.lastRun, answer: typeof i.answer === "string" ? i.answer : null });
    }
    const runs = [];
    for (const x of h.runs) {
      const r = x && typeof x === "object" ? x : null;
      if (!r || !Number.isInteger(r.run) || !str2(r.date, 20) || !oneOf(r.verdict, ["fast-track", "classic", "stopped"])) return null;
      runs.push({ run: r.run, date: r.date, verdict: r.verdict, red: Number(r.red) || 0, yellow: Number(r.yellow) || 0, nonText: Number(r.nonText) || 0 });
    }
    return { version: 1, key, run: h.run, items, runs: runs.slice(-10) };
  }
  var TEAM_ANSWER_HINT = "Впишите «Не в этой задаче», «Сделано раньше» или комментарий";
  function requirementCounts(reqs) {
    const c = { total: reqs.length, "выполнено": 0, "частично": 0, "не найдено": 0, "не проверено": 0 };
    for (const q of reqs) c[q.status]++;
    return c;
  }
  function confirmedProblems(r) {
    const out = r.screens.flatMap((screen) => screen.findings.filter((f) => f.confirmed !== false && (f.signal === "red" || f.signal === "yellow")).map((finding) => ({ screen, finding })));
    return out.sort((a, b) => a.finding.signal === b.finding.signal ? 0 : a.finding.signal === "red" ? -1 : 1);
  }
  function requirementsLine(r) {
    const c = requirementCounts(r.requirements);
    return `Требования паспорта — ${c.total}: выполнено ${c["выполнено"]}, частично ${c["частично"]}, не найдено ${c["не найдено"]}, не проверено ${c["не проверено"]}`;
  }
  var SIGNAL_TEXT = { red: "Высокий приоритет", yellow: "Нужна правка", green: "Удачное решение", info: "Нужно уточнить" };
  var UNCONFIRMED_TEXT = "Нужно проверить по макету";
  function unconfirmedWhy(f) {
    return f.verified === "unverified" ? "Цитата не найдена в текстах экрана" : "Снимок экрана прочитан не полностью";
  }
  var SIGNAL_LEGEND = [
    { key: "red", label: SIGNAL_TEXT.red, text: "подтверждённая проблема, влияет на маршрут. Рамка с толстой полосой слева" },
    { key: "yellow", label: SIGNAL_TEXT.yellow, text: "подтверждённое замечание: поправить текст или макет" },
    { key: "info", label: SIGNAL_TEXT.info, text: "вопрос, который решает команда" },
    { key: "check", label: UNCONFIRMED_TEXT, text: "цитата или подтверждение не найдены. Это ещё не подтверждённая проблема: на приоритет и маршрут не влияет. Пунктирная рамка" },
    { key: "green", label: SIGNAL_TEXT.green, text: "можно оставить как есть" }
  ];
  var pl = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  };
  var remarksOf = (s) => s.findings.filter((f) => f.signal !== "green");
  function screenSummary(s) {
    const list = remarksOf(s);
    if (!list.length) return SCREEN_STATUS_LABEL[s.status] + (s.limitation ? `: ${s.limitation}` : "");
    const n = list.length;
    const parts = [];
    const red = list.filter((f) => f.confirmed !== false && f.signal === "red").length;
    const check = list.filter((f) => f.confirmed === false).length;
    if (red) parts.push(`высокий приоритет — ${red}`);
    if (check) parts.push(`проверить по макету — ${check}`);
    return `${n} ${pl(n, "замечание", "замечания", "замечаний")}${parts.length ? `: ${parts.join(", ")}` : ""}${s.status === "checked-partial" ? " · проверен частично" : ""}`;
  }
  var REQ_VIEW_ORDER = ["не найдено", "частично", "не проверено", "выполнено"];
  function requirementsByStatus(reqs) {
    return REQ_VIEW_ORDER.map((status) => {
      const items = reqs.filter((q) => q.status === status);
      const same = (f) => items.length > 1 && f(items[0]) && items.every((q) => f(q) === f(items[0])) ? f(items[0]) : null;
      return { status, items, common: { evidence: status === "выполнено" ? null : same((q) => q.evidence), gap: same((q) => q.gap), nextStep: same((q) => q.nextStep) } };
    }).filter((g) => g.items.length);
  }

  // src/core/text-reviewer/export-blocks.ts
  var REVIEW_FRAME_WIDTH = 1200;
  var SIDE_WIDTH = 380;
  var text2 = (style, t, tone) => tone ? { style, text: t, tone } : { style, text: t };
  var group2 = (name, children, o = {}) => {
    const g = { style: "group", text: name, layout: o.layout || "column", children: children.filter((c) => !!c) };
    for (const k of ["tone", "dashed", "columns", "width", "span", "gap", "pad", "rule", "bar"]) if (o[k] !== void 0 && o[k] !== false) g[k] = o[k];
    return g;
  };
  var link = (t, id, style = "body") => ({ style, text: t, linkToNodeId: id });
  var SIGNAL_TONE = { red: "missing", yellow: "clarify", green: "confirmed", info: "unknown" };
  var REQ_TONE = { "выполнено": "confirmed", "частично": "clarify", "не найдено": "clarify", "не проверено": "unknown" };
  var VERDICT_TEXT = { "fast-track": "Маршрут: ускоренная проверка редактором", classic: "Маршрут: полная редакторская проверка", stopped: "Маршрут: проверка остановлена" };
  var screenName = (n) => n.trim() || "Экран без названия";
  var sentence = (t) => /[.!?…]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`;
  var cap = (t) => `${t[0].toUpperCase()}${t.slice(1)}`;
  var isWide = (f) => !!(f.quote && f.variant && f.confirmed !== false);
  function findingCard(f, reqTitle) {
    const ok = f.confirmed !== false;
    const labels = [ok ? SIGNAL_TEXT[f.signal] : UNCONFIRMED_TEXT, HOW_LABEL[f.how], f.repeat ? "не исправлено с прошлого раза" : null].filter(Boolean).join(" · ");
    const todo = ok ? sentence(cap(f.nextStep)) : "Сверить с макетом: цитата или подтверждение не найдены.";
    const head = [
      text2("label", labels, ok ? SIGNAL_TONE[f.signal] : "unknown"),
      text2("subheading", todo),
      text2("body", `Проблема: ${sentence(f.issue)}`),
      ok ? null : text2("muted", unconfirmedWhy(f))
    ];
    const tail = [
      text2("muted", whyLine(f.criterion, reqTitle)),
      answerField(f)
    ];
    const opts = { tone: ok ? SIGNAL_TONE[f.signal] : "unknown", dashed: !ok, bar: ok && f.signal === "red" };
    if (isWide(f)) {
      return group2(f.issue, [
        group2("Замечание", [
          ...head,
          group2("Сейчас", [text2("label", "Сейчас"), text2("body", `«${f.quote}»`)], { gap: 2 }),
          group2("Предлагается", [text2("label", "Предлагается"), text2("strong", `«${f.variant}»`)], { gap: 2 }),
          f.variantNote ? text2("muted", f.variantNote) : null
        ], { gap: 8 }),
        group2("Почему и ответ команды", tail, { gap: 8 })
      ], Object.assign(opts, { layout: "row", gap: 32, span: "full" }));
    }
    return group2(f.issue, [
      ...head,
      f.quote ? text2("body", `${ok ? "Сейчас" : "Модель цитирует"}: «${f.quote}»`) : null,
      f.variant ? text2("body", `Предлагается: «${f.variant}»`) : null,
      f.variantNote ? text2("muted", f.variantNote) : null,
      ...tail
    ], Object.assign(opts, { gap: 8 }));
  }
  function whyLine(criterion, reqTitle) {
    const parts = criterion.split(":").map((x) => x.trim()).filter(Boolean);
    const core = (parts.length > 1 ? parts.slice(1).join(" — ") : parts[0] || "").replace(/[.;\s]+$/u, "");
    const why = core ? `Почему: ${core[0].toLocaleLowerCase()}${core.slice(1)}. ` : "";
    return `${why}Требование паспорта «${reqTitle.replace(/[«»"]/g, "").replace(/:/g, " —")}»`;
  }
  function answerField(f) {
    if (!f.id) return null;
    return group2("Ответ команды", [
      text2("label", "Ответ команды", "neutral"),
      f.answer ? text2("muted", `В прошлый раз: ${f.answer}`) : null,
      { style: "muted", text: TEAM_ANSWER_HINT, answerFor: f.id }
    ], { tone: "neutral", dashed: true, gap: 2, pad: 8 });
  }
  var statLine = (label, n) => text2("body", `${label} — ${n}`);
  var listNames = (xs) => xs.map((s) => `${s.position}. ${screenName(s.name)}`).join(", ");
  function buildReviewBlocks(input) {
    const r = input.review;
    const b = [];
    const reqTitle = (id) => {
      var _a;
      return ((_a = r.requirements.find((q) => q.id === id)) == null ? void 0 : _a.title) || "требование паспорта";
    };
    b.push(group2("Шапка", [
      text2("title", `Ревью текстов — ${r.flowName}`),
      text2("muted", `${input.pageName} · паспорт «${r.passportTitle}» · ${r.date} · проверка ${r.run}`)
    ], { gap: 6 }));
    const problems = confirmedProblems(r);
    const c = r.coverage;
    const rc = requirementCounts(r.requirements);
    b.push(group2("Итог и охват", [
      group2("Итог", [
        text2("heading", PRACTICAL_LABEL[r.practical]),
        text2("label", r.verdict === "classic" ? `${VERDICT_TEXT.classic} · оснований: ${r.reasons.length}` : VERDICT_TEXT[r.verdict], "accent"),
        group2("Подтверждённые проблемы", [
          text2("subheading", "Подтверждённые проблемы"),
          ...problems.length ? problems.slice(0, 5).map((x) => text2("body", `• ${SIGNAL_TEXT[x.finding.signal]} — «${screenName(x.screen.name)}»: ${x.finding.issue}`)) : [text2("body", "Подтверждённых проблем нет")],
          problems.length > 5 ? text2("muted", `ещё ${problems.length - 5} — ниже по экранам`) : null
        ], { gap: 4 }),
        group2("Что сделать до повторной проверки", [
          text2("subheading", "Что сделать до повторной проверки"),
          ...r.beforeNext.length ? r.beforeNext.map((x, i) => text2("body", `${i + 1}. ${x}`)) : [text2("body", "Ничего: можно переходить к редакторской проверке")]
        ], { gap: 4 }),
        r.sinceLast ? text2("muted", `С прошлой проверки: исправлено как предложено — ${r.sinceLast.asRecommended}, по-своему — ${r.sinceLast.ownWay}, не исправлено — ${r.sinceLast.notFixed}, новых — ${r.sinceLast.newItems}`) : null,
        r.team.length ? text2("muted", `Решено командой — ${r.team.length}: на маршрут не влияет, список внизу`) : null,
        text2("muted", "Решение остаётся за редактором. Маршрут пересчитывается после повторной проверки")
      ], { tone: "accent", gap: 16, pad: 24 }),
      group2("Охват проверки", [
        text2("subheading", "Охват проверки"),
        group2("Экраны", [
          text2("strong", `Экраны: ${c.total}`),
          statLine("снимков получено", c.images),
          statLine("проверено полностью", c.full),
          statLine("проверено частично", c.partial),
          statLine("не проверено", c.notChecked)
        ], { gap: 2 }),
        group2("Требования паспорта", [
          text2("strong", `Требования паспорта: ${rc.total}`),
          ...TR_REQ_STATUSES.map((st) => statLine(st, rc[st]))
        ], { gap: 2 })
      ], { tone: "neutral", width: SIDE_WIDTH, gap: 16, pad: 24 })
    ], { layout: "row", gap: 24 }));
    const withRemarks = r.screens.filter((s) => remarksOf(s).length);
    const unclear = r.screens.filter((s) => !remarksOf(s).length && (s.status === "checked-partial" || s.status === "not-checked"));
    const clean = r.screens.filter((s) => !remarksOf(s).length && s.status === "checked-clean");
    if (withRemarks.length) {
      const kinds = new Set(withRemarks.flatMap((s) => remarksOf(s).map((f) => f.confirmed === false ? "check" : f.signal)));
      const legend = SIGNAL_LEGEND.filter((x) => kinds.has(x.key));
      b.push(group2("Как читать отметки", [
        text2("subheading", "Как читать отметки"),
        group2("Отметки", legend.map((x) => group2(x.label, [
          text2("label", x.label, x.key === "check" ? "unknown" : SIGNAL_TONE[x.key]),
          text2("muted", cap(x.text))
        ], { tone: x.key === "check" ? "unknown" : SIGNAL_TONE[x.key], dashed: x.key === "check", bar: x.key === "red", gap: 4, pad: 12 })), { layout: "grid", columns: 4, gap: 12 })
      ], { gap: 12 }));
    }
    b.push(group2("Экраны", [
      text2("heading", withRemarks.length ? "Экраны с замечаниями" : "Экраны"),
      withRemarks.length || unclear.length ? group2("Экраны по порядку", [...withRemarks, ...unclear].sort((a, z) => a.position - z.position).map((s) => group2(`Экран — ${screenName(s.name)}`, [
        link(`${s.position}. ${screenName(s.name)}`, s.screenId, "strong"),
        text2("muted", screenSummary(s))
      ], { gap: 2, tone: s.status === "not-checked" || s.status === "checked-partial" ? "unknown" : void 0, dashed: s.status === "not-checked", pad: s.status === "not-checked" || s.status === "checked-partial" ? 10 : 0 })), { layout: "grid", columns: 3, gap: 16 }) : null,
      clean.length ? text2("body", `Без замечаний — ${clean.length}: ${listNames(clean)}`) : null
    ], { gap: 16 }));
    if (withRemarks.length) {
      b.push(group2("Замечания по экранам", [
        text2("heading", "Замечания по экранам"),
        ...withRemarks.map((s) => group2(`Экран — ${screenName(s.name)}`, [
          link(`${s.position}. ${screenName(s.name)}`, s.screenId, "subheading"),
          text2("label", screenSummary(s), s.status === "checked-partial" ? "clarify" : "neutral"),
          // Ограничение — только если экран проверен не полностью: иначе это шум.
          s.status === "checked-partial" && s.limitation ? text2("muted", `Ограничение: ${s.limitation}`) : null,
          group2("Замечания", remarksOf(s).map((f) => findingCard(f, reqTitle(f.requirement))), { layout: "grid", columns: 2, gap: 16 })
        ], { rule: true, gap: 8 }))
      ], { gap: 24 }));
    }
    const inCards = new Set(withRemarks.flatMap((s) => remarksOf(s).map((f) => f.requirement)));
    const groups = requirementsByStatus(r.requirements);
    const done = groups.find((g) => g.status === "выполнено");
    const covered = r.requirements.filter((q) => q.status !== "выполнено" && inCards.has(q.id));
    const open = requirementsByStatus(r.requirements.filter((q) => q.status !== "выполнено" && !inCards.has(q.id)));
    b.push(group2("Требования паспорта", [
      text2("heading", "Требования паспорта"),
      text2("muted", requirementsLine(r)),
      open.length ? group2("По статусам", open.map((g) => {
        const many = g.items.length > 3;
        const item = (q) => group2(q.title, [
          text2("strong", q.title),
          text2("body", q.text),
          g.common.nextStep === null && q.nextStep ? text2("body", `Что сделать: ${sentence(q.nextStep)}`) : null,
          g.common.gap === null && q.gap ? text2("muted", `Не хватает: ${q.gap}`) : null
        ], { gap: 2 });
        return group2(`${cap(g.status)}: ${g.items.length}`, [
          text2("subheading", `${cap(g.status)}: ${g.items.length}`),
          g.common.nextStep ? text2("body", `Что сделать со всеми: ${sentence(g.common.nextStep)}`) : null,
          g.common.gap ? text2("muted", `У всех не хватает: ${g.common.gap}`) : null,
          many ? group2("Список", g.items.map(item), { layout: "grid", columns: 2, gap: 16 }) : group2("Список", g.items.map(item), { gap: 12 })
        ], { tone: REQ_TONE[g.status], dashed: g.status === "не проверено", gap: 8, span: many ? "full" : void 0 });
      }), { layout: "grid", columns: 2, gap: 16 }) : null,
      covered.length ? text2("body", `Разобраны в замечаниях выше — ${covered.length}: ${[...new Set(covered.map((q) => q.title))].join("; ")}`) : null,
      done ? text2("body", `Выполнено — ${done.items.length}: ${[...new Set(done.items.map((q) => q.title))].join("; ")}`) : null,
      r.notJudged.length ? text2("muted", `Не проверялось как требование — ${r.notJudged.length}: гипотезы паспорта, ждут подтверждения дизайнера или владельца паспорта`) : null
    ], { gap: 16 }));
    if (r.team.length) {
      b.push(group2("Решено командой", [
        text2("heading", "Решено командой"),
        text2("muted", "Ответы команды из прошлого отчёта. Эти замечания не считаются открытыми и на маршрут не влияют"),
        ...r.team.map((x) => text2("body", `• «${screenName(x.name)}»: ${x.issue} — ${x.answer}${x.foundAgain ? " (модель нашла это снова)" : ""}`))
      ], { tone: "neutral", gap: 6, pad: 24 }));
    }
    if (r.verdict === "classic") {
      b.push(group2("Ускоренный процесс", [
        text2("heading", "Что сделать, чтобы задача пошла по ускоренному процессу"),
        // Одним списком: основание полной проверки и пункт действий, который его снимает (без повтора).
        text2("muted", `Оснований для полной проверки: ${r.reasons.length}. У каждого — номер пункта из «Что сделать до повторной проверки»`),
        ...(r.toFastTrack.length ? r.toFastTrack : r.reasons.map((x) => ({ reason: x.condition, refs: [] }))).map((x) => text2("body", `• ${x.reason}${x.refs.length ? ` — ${x.refs.length > 1 ? "пункты" : "пункт"} ${x.refs.join(", ")}` : ""}`))
      ], { gap: 6, rule: true }));
    }
    return b;
  }
  function buildReviewPlan(input, id) {
    const blocks = buildReviewBlocks(input);
    return {
      reportId: id,
      pageId: input.pageId,
      pageName: input.pageName,
      frameName: `Ревью текстов — ${input.review.flowName}`,
      blocks,
      width: REVIEW_FRAME_WIDTH,
      gap: SPACE.section,
      estimatedHeight: estimateExportHeight(blocks, REVIEW_FRAME_WIDTH, SPACE.section),
      placement: null,
      map: null
    };
  }
  function validateReviewExport(raw) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw;
    const str3 = (v2, max) => typeof v2 === "string" && v2.length > 0 && v2.length <= max;
    if (!str3(r.pageId, 200) || !str3(r.pageName, 500) || !str3(r.passportId, 200) || !str3(r.key, 2e4)) return null;
    if (!Array.isArray(r.screenIds) || r.screenIds.length === 0 || r.screenIds.length > 5e3 || !r.screenIds.every((x) => str3(x, 200))) return null;
    const ids2 = r.screenIds;
    if (r.key !== `${r.passportId}|${[...ids2].sort().join(",")}`) return null;
    const v = r.review;
    if (!v || typeof v !== "object" || !str3(v.flowName, 300) || !str3(v.passportTitle, 300) || !Number.isInteger(v.run) || v.run < 1) return null;
    if (!Array.isArray(v.screens) || v.screens.length !== ids2.length || !v.screens.every((s, i) => s && s.screenId === ids2[i])) return null;
    for (const s of v.screens) {
      if (!["checked-issues", "checked-clean", "checked-partial", "not-checked"].includes(s.status) || !Array.isArray(s.findings)) return null;
      const issues = s.findings.filter((f) => f.signal !== "green").length;
      if (s.status === "checked-clean" && issues) return null;
      if (s.status === "checked-issues" && !issues) return null;
      if (s.status === "not-checked" && s.findings.length) return null;
      if (!s.findings.every((f) => f && str3(f.issue, 600) && str3(f.criterion, 400) && str3(f.evidence, 600) && ["red", "yellow", "green", "info"].includes(f.signal) && ["text", "design", "question"].includes(f.how) && (f.how === "text" ? str3(f.variant, 600) : !f.variant) && (f.id === void 0 || str3(f.id, 40)) && (f.answer === void 0 || f.answer === null || str3(f.answer, 300)))) return null;
    }
    const cv = v.coverage;
    const count = (st) => v.screens.filter((x) => st.includes(x.status)).length;
    if (!cv || cv.total !== ids2.length || cv.full !== count(["checked-issues", "checked-clean"]) || cv.partial !== count(["checked-partial"]) || cv.notChecked !== count(["not-checked"]) || !Number.isInteger(cv.images) || cv.images > ids2.length) return null;
    if (!Array.isArray(v.requirements) || !v.requirements.every((q) => q && str3(q.title, 300) && TR_REQ_STATUSES.includes(q.status))) return null;
    if (!Array.isArray(v.team) || v.team.length > 2e3 || !v.team.every((x) => x && ids2.includes(x.screenId) && str3(x.issue, 600) && str3(x.answer, 300) && ["out-of-scope", "done-before", "answered"].includes(x.kind))) return null;
    if (!Array.isArray(v.beforeNext) || !Array.isArray(v.toFastTrack) || !Array.isArray(v.notJudged) || !Array.isArray(v.reasons)) return null;
    if (!["fast-track", "classic", "stopped"].includes(v.verdict) || !["text", "nontext", "unknown"].includes(v.practical)) return null;
    const h = parseHistory(v.history, r.key);
    if (!h || h.run !== v.run) return null;
    const review = Object.assign({}, v);
    delete review.scope;
    return { pageId: r.pageId, pageName: r.pageName, passportId: r.passportId, screenIds: ids2, key: r.key, review };
  }

  // src/core/export-plan/placement.ts
  var AREA_GAP = 120;
  var OBSTACLE_MARGIN = 40;
  var SEARCH_RADIUS = 6e3;
  function intersects(a, b, margin = 0) {
    return a.x - margin < b.x + b.width && a.x + a.width + margin > b.x && a.y - margin < b.y + b.height && a.y + a.height + margin > b.y;
  }
  function unionRect(rects) {
    if (rects.length === 0) return null;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const r of rects) {
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.width);
      y2 = Math.max(y2, r.y + r.height);
    }
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }
  function gapBetween(a, b) {
    const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
    const dy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
    return Math.sqrt(dx * dx + dy * dy);
  }
  function sideOf(area, r) {
    const h = r.x >= area.x + area.width ? "right" : r.x + r.width <= area.x ? "left" : "";
    const v = r.y >= area.y + area.height ? "below" : r.y + r.height <= area.y ? "above" : "";
    if (v && h) return `${v}-${h}`;
    if (h) return h;
    if (v) return v;
    return "inside";
  }
  function isFreeSpot(rect, area, obstacles) {
    if (area && intersects(rect, area, AREA_GAP)) return false;
    for (const o of obstacles) if (intersects(rect, o, OBSTACLE_MARGIN)) return false;
    return true;
  }
  var SIDE_ORDER = ["right", "below", "below-right", "left", "above", "below-left", "above-right", "above-left", "inside"];
  function findFreePlacement(area, obstacles, width, height) {
    const radius = Math.max(SEARCH_RADIUS, area.width, area.height);
    const window = { x: area.x - radius - width, y: area.y - radius - height, width: area.width + 2 * (radius + width), height: area.height + 2 * (radius + height) };
    const near = obstacles.filter((o) => intersects(o, window));
    const xs = /* @__PURE__ */ new Set([
      area.x + area.width + AREA_GAP,
      area.x - AREA_GAP - width,
      area.x,
      area.x + area.width - width
    ]);
    const ys = /* @__PURE__ */ new Set([
      area.y + area.height + AREA_GAP,
      area.y - AREA_GAP - height,
      area.y,
      area.y + area.height - height
    ]);
    for (const o of near) {
      xs.add(o.x + o.width + OBSTACLE_MARGIN);
      xs.add(o.x - OBSTACLE_MARGIN - width);
      ys.add(o.y + o.height + OBSTACLE_MARGIN);
      ys.add(o.y - OBSTACLE_MARGIN - height);
    }
    const candidates = [];
    xs.forEach((x0) => {
      ys.forEach((y0) => {
        const x = Math.ceil(x0);
        const y = Math.ceil(y0);
        const rect = { x, y, width, height };
        const dist = gapBetween(rect, area);
        if (dist > radius) return;
        candidates.push({ x, y, dist, side: sideOf(area, rect) });
      });
    });
    candidates.sort((a, b) => a.dist - b.dist || SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side) || a.y - b.y || a.x - b.x);
    for (const c of candidates) {
      if (isFreeSpot({ x: c.x, y: c.y, width, height }, area, near)) return { x: c.x, y: c.y, side: c.side };
    }
    return null;
  }
  function placementAtPoint(point, area, obstacles, width, height) {
    const rect = { x: Math.round(point.x - width / 2), y: Math.round(point.y - height / 2), width, height };
    if (!isFreeSpot(rect, area, obstacles)) return null;
    return { x: rect.x, y: rect.y, side: area ? sideOf(area, rect) : "inside" };
  }
  function previewMap(area, target, obstacles, limit = 80) {
    const both = unionRect([area, target]);
    const pad3 = Math.max(both.width, both.height) * 0.08 + 40;
    const view = { x: both.x - pad3, y: both.y - pad3, width: both.width + 2 * pad3, height: both.height + 2 * pad3 };
    const others = obstacles.filter((o) => intersects(o, view) && !(o.x === area.x && o.y === area.y && o.width === area.width && o.height === area.height)).slice(0, limit);
    return { view, area, target, others };
  }

  // src/plugin/figma-write/export-controller.ts
  function defaultToken() {
    return `confirm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  var NO_SPACE_MESSAGE = "Вокруг проверенных экранов, со всех сторон, не нашлось свободного места: список лёг бы на другие слои. Плагин ничего не создал. Можно выбрать место вручную.";
  var TAKEN_SINCE_PREVIEW = "Пока открыт предпросмотр, на выбранное место попали другие слои. Плагин ничего не создал. Откройте предпросмотр ещё раз — место будет подобрано заново.";
  function noSpace(diagnostic) {
    return problem("EXPORT_NO_SPACE", NO_SPACE_MESSAGE, diagnostic);
  }
  function takenSincePreview(diagnostic) {
    return problem("EXPORT_NO_SPACE", TAKEN_SINCE_PREVIEW, diagnostic);
  }
  function createExportController(port, options = {}) {
    var _a, _b;
    const now = (_a = options.now) != null ? _a : (() => /* @__PURE__ */ new Date());
    const makeToken = (_b = options.makeToken) != null ? _b : defaultToken;
    let pending = null;
    async function preparePlan(plan, screenIds, how, what) {
      var _a2;
      if (port.editorType() !== "figma") {
        return failure(
          problem("EXPORT_EDITOR_NOT_SUPPORTED", `Добавлять ${what} можно только в обычном редакторе Figma Design.`, `editorType: ${port.editorType()}`)
        );
      }
      const page = await port.loadPage(plan.pageId);
      if (!page) {
        return failure(problem("EXPORT_PAGE_NOT_FOUND", "Страница, на которой проверялись экраны, не найдена. Начните проверку заново.", "page missing"));
      }
      const area = await port.areaBox(plan.pageId, screenIds);
      if (!area) {
        return failure(problem("EXPORT_AREA_NOT_FOUND", "Проверенные экраны не найдены на странице. Начните проверку заново.", "area missing"));
      }
      plan.pageName = page.name;
      const old = ((_a2 = plan.marker) == null ? void 0 : _a2.type) === "text-review" && port.findOwnReport ? port.findOwnReport(plan.pageId, plan.marker) : null;
      const obstacles = port.topLevelBoxes(plan.pageId, old ? [old.frameId] : void 0);
      let found;
      if (how === "manual") {
        const center = port.viewportCenter(plan.pageId);
        if (!center) {
          return failure(
            problem("EXPORT_WRONG_PAGE", `Откройте в Figma страницу «${page.name}» — ${what} добавляется только на неё — и нажмите кнопку ещё раз.`, "manual: other page open")
          );
        }
        found = placementAtPoint(center, area, obstacles, plan.width, plan.estimatedHeight);
        if (!found) {
          return failure(
            problem(
              "EXPORT_SPOT_TAKEN",
              "В середине видимой части Figma есть другие слои (или она слишком близко к проверенным экранам). Сдвиньте вид Figma так, чтобы в середине было пустое место, и нажмите кнопку ещё раз. Плагин ничего не создал.",
              `manual: spot taken, obstacles ${obstacles.length}`
            )
          );
        }
      } else {
        const spot = old ? { x: old.box.x, y: old.box.y, width: plan.width, height: plan.estimatedHeight } : null;
        found = spot && isFreeSpot(spot, area, obstacles) ? { x: spot.x, y: spot.y, side: sideOf(area, spot) } : findFreePlacement(area, obstacles, plan.width, plan.estimatedHeight);
        if (!found) return failure(noSpace(`prepare: no free spot around area, obstacles ${obstacles.length}`));
      }
      plan.replaces = old ? { frameId: old.frameId, frameName: old.frameName, samePlace: found.x === old.box.x && found.y === old.box.y } : null;
      plan.placement = { x: found.x, y: found.y, side: found.side, chosenBy: how };
      plan.map = previewMap(area, { x: found.x, y: found.y, width: plan.width, height: plan.estimatedHeight }, obstacles);
      const token = makeToken();
      pending = { token, plan, screenIds: new Set(screenIds) };
      return success({ plan, confirmationToken: token });
    }
    return {
      /** Шаг 1: предпросмотр списка экранов. Ничего не пишет в документ. */
      async prepare(reportCandidate, how = "auto") {
        pending = null;
        const issues = validateReviewReport(reportCandidate);
        if (issues.length > 0) {
          return failure(problem("INVALID_REPORT", "Данные повреждены, выгрузить их нельзя. Сохраните названия ещё раз.", issues.slice(0, 5).join("; ")));
        }
        const report = reportCandidate;
        if (report.source !== "figma") {
          return failure(problem("EXPORT_DEMO_UNAVAILABLE", "В демо добавить список в Figma нельзя: экранов демо нет в вашем файле.", "source: demo"));
        }
        return preparePlan(buildExportPlan(report, now()), report.screens.map((s) => s.screenId), how, "список");
      },
      /**
       * Шаг 1 для паспорта задачи: тот же предпросмотр, свободное место и токен.
       * Паспорт уже проверен (формат скилла) в интерфейсе; здесь — ещё раз форма.
       */
      async preparePassport(candidate, how = "auto") {
        pending = null;
        const input = passportExportInput(candidate);
        if (!input) return failure(problem("INVALID_REPORT", "Паспорт повреждён, добавить его нельзя. Соберите паспорт ещё раз.", "passport: invalid"));
        const plan = buildPassportPlan(input, now(), `passport-${makeToken()}`);
        const data = JSON.stringify({ version: 1, passport: input.passport, additions: input.additions, flowName: input.flowName, screenIds: input.screenIds });
        plan.marker = { type: "task-passport", flow: input.screenIds.slice().sort().join(","), data: { key: "tp-passport", value: data } };
        return preparePlan(plan, input.screenIds, how, "паспорт");
      },
      /**
       * Шаг 1 для отчёта Text Reviewer: тот же предпросмотр. Отчёт проверяется ещё раз здесь:
       * ключ флоу, экраны, согласованность статусов и история. Новый отчёт заменяет свой прошлый
       * отчёт этого флоу (п. 56): встаёт на его место, прошлый удаляется после записи. Чужие
       * фреймы, паспорт и экраны не меняются.
       */
      async prepareReview(candidate, how = "auto") {
        pending = null;
        const input = validateReviewExport(candidate);
        if (!input) return failure(problem("INVALID_REPORT", "Отчёт ревью повреждён, добавить его нельзя. Запустите проверку ещё раз.", "review: invalid"));
        const plan = buildReviewPlan(input, `review-${makeToken()}`);
        plan.marker = { type: "text-review", flow: input.key, data: { key: "tr-history", value: JSON.stringify(input.review.history) } };
        return preparePlan(plan, input.screenIds, how, "отчёт");
      },
      /** Показывает в Figma предложенное место. Документ не меняется. */
      async showSpot() {
        if (!pending || !pending.plan.map) {
          return failure(problem("EXPORT_NOT_CONFIRMED", "Предпросмотр устарел. Откройте его ещё раз.", "no pending export"));
        }
        await port.revealRect(pending.plan.pageId, pending.plan.map.view);
        return success({ message: "Показано место для списка. В документе ничего не изменилось." });
      },
      /** Отменяет подготовленную выгрузку. */
      cancel() {
        pending = null;
      },
      /** Шаг 2: запись. Выполняется только с действующим токеном. */
      async confirm(token) {
        if (!pending || pending.token !== token) {
          return failure(
            problem(
              "EXPORT_NOT_CONFIRMED",
              "Подтверждение устарело или не относится к показанному предпросмотру. Откройте предпросмотр ещё раз.",
              pending ? "token mismatch" : "no pending export"
            )
          );
        }
        const { plan, screenIds } = pending;
        pending = null;
        const placement = plan.placement;
        if (!placement) return failure(noSpace("confirm: no placement"));
        const replaces = plan.replaces && plan.marker && port.removeOwnReport ? plan.replaces : null;
        const obstacles = port.topLevelBoxes(plan.pageId, replaces ? [replaces.frameId] : void 0);
        const planned = { x: placement.x, y: placement.y, width: plan.width, height: plan.estimatedHeight };
        if (obstacles.some((o) => intersects(planned, o))) return failure(takenSincePreview("confirm: space taken since preview"));
        try {
          await port.loadReportFonts();
        } catch (error) {
          return failure(problemFromError("EXPORT_FONT_UNAVAILABLE", "Не удалось загрузить шрифт Inter. Ничего не создано.", error));
        }
        let frameId = null;
        let written = 0;
        try {
          frameId = port.addReportFrame(plan.pageId, plan.frameName, placement.x, placement.y, plan.width, plan.reportId, plan.marker, plan.gap);
          for (const block of plan.blocks) {
            const safeBlock = block.linkToNodeId && !screenIds.has(block.linkToNodeId) ? Object.assign({}, block, { linkToNodeId: void 0 }) : block;
            port.addTextBlock(frameId, safeBlock);
            written += textLayers(safeBlock);
          }
        } catch (error) {
          if (frameId) {
            try {
              port.removeCreatedFrame(frameId);
            } catch (e) {
            }
          }
          return failure(
            problemFromError("EXPORT_WRITE_FAILED", "Во время записи произошла ошибка. Созданный плагином фрейм удалён, исходные экраны не затронуты.", error)
          );
        }
        const actual = port.createdFrameBox(frameId);
        if (obstacles.some((o) => intersects(actual, o))) {
          port.removeCreatedFrame(frameId);
          return failure(
            problem(
              "EXPORT_NO_SPACE",
              "Готовый список оказался выше, чем ожидалось, и задел бы соседние слои. Плагин удалил созданный им фрейм, другие слои не менялись. Выберите место вручную.",
              "confirm: actual frame overlaps"
            )
          );
        }
        let replaced = false;
        if (replaces) {
          try {
            replaced = port.removeOwnReport(plan.pageId, replaces.frameId, plan.marker);
          } catch (e) {
            replaced = false;
          }
        }
        return success({ pageId: plan.pageId, pageName: plan.pageName, frameId, createdTextLayers: written, side: placement.side, replaced });
      }
    };
  }
  function passportExportInput(raw) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw;
    const str3 = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
    if (!str3(r.pageId, 200) || !str3(r.pageName, 500) || !str3(r.flowName, 300) || !str3(r.flowText, 300)) return null;
    if (!Array.isArray(r.screenIds) || r.screenIds.length === 0 || r.screenIds.length > 5e3 || !r.screenIds.every((x) => str3(x, 200))) return null;
    const passport = normalizePassport(r.passport);
    if (!passport) return null;
    const additions = cleanAdditions(r.additions);
    if (!additions) return null;
    const local = Array.isArray(r.local) ? r.local : [];
    if (local.length > 5 || !local.every((l) => l && typeof l === "object" && str3(l.label, 100) && str3(l.value, 1e3))) return null;
    return {
      pageId: r.pageId,
      pageName: r.pageName,
      flowName: r.flowName,
      flowText: r.flowText,
      screenIds: r.screenIds,
      passport,
      additions,
      local
    };
  }
  function textLayers(block) {
    return block.style === "group" ? (block.children || []).reduce((n, c) => n + textLayers(c), 0) : 1;
  }

  // src/plugin/figma-write/real-report-canvas-port.ts
  var PLUGIN_DATA_KEY = "designReviewReportId";
  var REGULAR = { family: "Inter", style: "Regular" };
  var BOLD = { family: "Inter", style: "Bold" };
  var INK = { r: 0.1, g: 0.1, b: 0.12 };
  var COLOR = {
    title: INK,
    heading: INK,
    subheading: INK,
    strong: INK,
    body: { r: 0.15, g: 0.15, b: 0.18 },
    // Пояснения спокойнее, но с контрастом ≥ 4,5:1 на белом и на светлых заливках.
    muted: { r: 0.36, g: 0.36, b: 0.4 },
    label: { r: 0.3, g: 0.3, b: 0.34 }
  };
  var STYLE = (st) => ({ font: TYPE[st].bold ? BOLD : REGULAR, size: TYPE[st].size, line: TYPE[st].line, color: COLOR[st] });
  var hex = (v) => ({ r: parseInt(v.slice(0, 2), 16) / 255, g: parseInt(v.slice(2, 4), 16) / 255, b: parseInt(v.slice(4, 6), 16) / 255 });
  var TONE = {
    missing: { fill: hex("FDECEA"), stroke: hex("D81B0A"), text: hex("B3160A") },
    confirmed: { fill: hex("E9F6EC"), stroke: hex("2E7D3A"), text: hex("1F6B2C") },
    clarify: { fill: hex("FFF6D6"), stroke: hex("B88A00"), text: hex("7A5A00") },
    hypothesis: { fill: hex("EEF0FF"), stroke: hex("5560C8"), text: hex("3D47A8") },
    unknown: { fill: hex("F1F1F3"), stroke: hex("8A8A92"), text: hex("55555C") },
    question: { fill: hex("EAF3FF"), stroke: hex("2F6FC4"), text: hex("1F5AA6") },
    conflict: { fill: hex("FFEDE5"), stroke: hex("C2501B"), text: hex("9A3A0F") },
    accent: { fill: hex("FFE9A8"), stroke: hex("1A1A1F"), text: hex("1A1A1F") },
    neutral: { fill: hex("F6F6F7"), stroke: hex("D4D4D8"), text: hex("4A4A50") }
  };
  function toRect(box) {
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }
  function createRealReportCanvasPort() {
    const pages = /* @__PURE__ */ new Map();
    const createdFrames = /* @__PURE__ */ new Map();
    return {
      editorType: () => figma.editorType,
      async loadPage(pageId) {
        const node = await figma.getNodeByIdAsync(pageId);
        if (!node || node.type !== "PAGE") return null;
        await node.loadAsync();
        pages.set(pageId, node);
        return { name: node.name };
      },
      topLevelBoxes(pageId, exceptIds) {
        const page = pages.get(pageId);
        if (!page) throw new Error("page not loaded");
        const boxes = [];
        for (const child of page.children) {
          if (exceptIds && exceptIds.includes(child.id)) continue;
          const parts = [];
          const box = child.absoluteBoundingBox;
          if (box) parts.push(toRect(box));
          const rendered = "absoluteRenderBounds" in child ? child.absoluteRenderBounds : null;
          if (rendered) parts.push(toRect(rendered));
          const all = unionRect(parts);
          if (all) boxes.push(all);
        }
        return boxes;
      },
      findOwnReport(pageId, marker) {
        const page = pages.get(pageId);
        if (!page) return null;
        let best = null;
        let tie = false;
        for (const child of page.children) {
          if (!isOwnReport(child, marker)) continue;
          const run = historyRun(child, marker);
          if (best && run === best.run) tie = true;
          if (!best || run > best.run) {
            best = { node: child, run };
            tie = false;
          }
        }
        if (!best || tie) return null;
        const b = best.node.absoluteBoundingBox;
        const box = b ? toRect(b) : { x: best.node.x, y: best.node.y, width: best.node.width, height: best.node.height };
        return { frameId: best.node.id, frameName: best.node.name, box };
      },
      removeOwnReport(pageId, frameId, marker) {
        const page = pages.get(pageId);
        if (!page) return false;
        const node = page.children.find((c) => c.id === frameId);
        if (!node || !isOwnReport(node, marker)) return false;
        node.remove();
        return true;
      },
      // Вид Figma меняет только модуль навигации; здесь — лишь вызов.
      viewportCenter: (pageId) => viewportCenterOn(pageId),
      revealRect: (pageId, rect) => revealPageRect(pageId, rect),
      async areaBox(pageId, screenIds) {
        const page = pages.get(pageId);
        if (!page) return null;
        const tops = /* @__PURE__ */ new Map();
        for (const id of screenIds) {
          const node = await figma.getNodeByIdAsync(id);
          if (!node || node.removed) continue;
          let top = node;
          while (top.parent && top.parent.type !== "PAGE") top = top.parent;
          if (!top.parent || top.parent.id !== pageId) continue;
          const box = "absoluteBoundingBox" in top ? top.absoluteBoundingBox : null;
          if (box) tops.set(top.id, toRect(box));
        }
        if (tops.size === 0) return null;
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        tops.forEach((r) => {
          x1 = Math.min(x1, r.x);
          y1 = Math.min(y1, r.y);
          x2 = Math.max(x2, r.x + r.width);
          y2 = Math.max(y2, r.y + r.height);
        });
        return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
      },
      async loadReportFonts() {
        await figma.loadFontAsync(REGULAR);
        await figma.loadFontAsync(BOLD);
      },
      addReportFrame(pageId, frameName, x, y, width, reportId, marker, gap) {
        const page = pages.get(pageId);
        if (!page) throw new Error("page not loaded");
        const frame = figma.createFrame();
        frame.name = frameName;
        frame.setPluginData(PLUGIN_DATA_KEY, reportId);
        if (marker) {
          frame.setSharedPluginData("neuroredakciya", "type", marker.type);
          frame.setSharedPluginData("neuroredakciya", "flow", marker.flow);
          if (marker.data) frame.setPluginData(marker.data.key, marker.data.value);
        }
        frame.layoutMode = "VERTICAL";
        frame.resize(width, 100);
        frame.layoutSizingHorizontal = "FIXED";
        frame.layoutSizingVertical = "HUG";
        frame.clipsContent = false;
        frame.paddingTop = SPACE.frame;
        frame.paddingBottom = SPACE.frame;
        frame.paddingLeft = SPACE.frame;
        frame.paddingRight = SPACE.frame;
        frame.itemSpacing = gap !== void 0 ? gap : SPACE.block;
        frame.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
        page.appendChild(frame);
        frame.x = x;
        frame.y = y;
        createdFrames.set(frame.id, frame);
        return frame.id;
      },
      addTextBlock(frameId, block) {
        const frame = createdFrames.get(frameId);
        if (!frame) throw new Error("text target is not a frame created in this run");
        appendBlock(frame, block, 0, frame.width - SPACE.frame * 2);
        frame.layoutSizingVertical = "HUG";
      },
      createdFrameBox(frameId) {
        const frame = createdFrames.get(frameId);
        if (!frame) throw new Error("not a frame created in this run");
        return { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
      },
      removeCreatedFrame(frameId) {
        const frame = createdFrames.get(frameId);
        if (!frame) return;
        createdFrames.delete(frameId);
        frame.remove();
      }
    };
  }
  function isOwnReport(node, marker) {
    if (node.type !== "FRAME" || typeof node.getPluginData !== "function" || typeof node.getSharedPluginData !== "function") return false;
    if (!node.getPluginData(PLUGIN_DATA_KEY)) return false;
    return node.getSharedPluginData("neuroredakciya", "type") === marker.type && node.getSharedPluginData("neuroredakciya", "flow") === marker.flow;
  }
  function historyRun(node, marker) {
    if (!marker.data) return 0;
    try {
      const d = JSON.parse(node.getPluginData(marker.data.key) || "null");
      return d && Number.isInteger(d.run) ? d.run : 0;
    } catch (e) {
      return 0;
    }
  }
  function appendBlock(parent, block, depth, avail, cell = null) {
    const horizontalParent = parent.layoutMode === "HORIZONTAL";
    if (block.style === "group") {
      if (depth >= 7) throw new Error("export group is nested too deep");
      const box = figma.createFrame();
      const layout = block.layout || "column";
      box.name = block.text || "Блок";
      box.layoutMode = layout === "column" ? "VERTICAL" : "HORIZONTAL";
      box.clipsContent = false;
      const tone = block.tone ? TONE[block.tone] : null;
      const gap = block.gap !== void 0 ? block.gap : layout === "column" ? GROUP_GAP : SPACE.block;
      box.itemSpacing = gap;
      if (layout === "grid") {
        box.layoutWrap = "WRAP";
        box.counterAxisSpacing = gap;
      }
      if (layout !== "column") box.counterAxisAlignItems = "MIN";
      const pad3 = block.pad !== void 0 ? block.pad : tone ? GROUP_PADDING : 0;
      box.paddingTop = pad3 + (block.rule ? SPACE.rule : 0);
      box.paddingBottom = pad3;
      box.paddingLeft = pad3 + (block.bar && tone ? 3 : 0);
      box.paddingRight = pad3;
      box.cornerRadius = tone ? 8 : 0;
      box.fills = tone ? [{ type: "SOLID", color: tone.fill }] : [];
      if (tone) {
        box.strokes = [{ type: "SOLID", color: tone.stroke }];
        box.strokeWeight = 1;
        if (block.dashed) box.dashPattern = [6, 4];
        if (block.bar) {
          box.strokeLeftWeight = 4;
          box.strokeTopWeight = 1;
          box.strokeRightWeight = 1;
          box.strokeBottomWeight = 1;
        }
      } else if (block.rule) {
        box.strokes = [{ type: "SOLID", color: INK }];
        box.strokeTopWeight = 1;
        box.strokeLeftWeight = 0;
        box.strokeRightWeight = 0;
        box.strokeBottomWeight = 0;
      }
      parent.appendChild(box);
      const width = cell !== null ? cell : horizontalParent && block.width ? block.width : null;
      if (width !== null) {
        box.resize(width, Math.max(1, box.height));
        box.layoutSizingHorizontal = "FIXED";
      } else {
        box.layoutSizingHorizontal = "FILL";
      }
      box.layoutSizingVertical = "HUG";
      const own2 = width !== null ? width : avail;
      const content = own2 - pad3 * 2 - (block.bar && tone ? 3 : 0);
      const kids = block.children || [];
      if (layout === "grid") {
        const cols = Math.max(1, block.columns || 2);
        const w = Math.floor((content - gap * (cols - 1)) / cols);
        for (const child of kids) appendBlock(box, child, depth + 1, w, child.style === "group" && child.span === "full" ? content : w);
      } else if (layout === "row") {
        const fixed = kids.reduce((n, k) => n + (k.style === "group" && k.width ? k.width : 0), 0);
        const flex = kids.filter((k) => !(k.style === "group" && k.width)).length || 1;
        const w = (content - fixed - gap * Math.max(0, kids.length - 1)) / flex;
        for (const child of kids) appendBlock(box, child, depth + 1, child.style === "group" && child.width ? child.width : w);
      } else {
        for (const child of kids) appendBlock(box, child, depth + 1, content);
      }
      box.layoutSizingVertical = "HUG";
      return;
    }
    const style = STYLE(block.style);
    const text3 = figma.createText();
    text3.fontName = style.font;
    text3.fontSize = style.size;
    text3.lineHeight = { unit: "PERCENT", value: Math.round(style.line * 100) };
    text3.characters = block.text;
    const color = block.linkToNodeId ? { r: 0.05, g: 0.4, b: 0.85 } : block.tone && (block.style === "label" || block.tone === "missing") ? TONE[block.tone].text : style.color;
    text3.fills = [{ type: "SOLID", color }];
    parent.appendChild(text3);
    if (cell !== null || parent.layoutWrap === "WRAP") {
      text3.resize(cell !== null ? cell : avail, Math.max(1, text3.height));
      text3.layoutSizingHorizontal = "FIXED";
    } else {
      text3.layoutSizingHorizontal = "FILL";
    }
    text3.textAutoResize = "HEIGHT";
    text3.layoutSizingVertical = "HUG";
    if (block.answerFor) text3.setPluginData("tr-answer", block.answerFor);
    if (block.linkToNodeId && block.text.length > 0) {
      text3.setRangeHyperlink(0, block.text.length, { type: "NODE", value: block.linkToNodeId });
      text3.textDecoration = "UNDERLINE";
    }
  }

  // src/plugin/figma-read/collect-ux-texts.ts
  var UX_MAX_TEXTS_PER_SCREEN = 300;
  var OVERLAY_RX = /overlay|scrim|затемнен|оверлей/i;
  async function componentName(node) {
    if (!node.getMainComponentAsync) return null;
    try {
      const main = await node.getMainComponentAsync();
      if (!main) return null;
      return main.parent && main.parent.type === "COMPONENT_SET" ? main.parent.name : main.name;
    } catch (e) {
      return null;
    }
  }
  function intersect(a, b) {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const r = Math.min(a.x + a.width, b.x + b.width);
    const btm = Math.min(a.y + a.height, b.y + b.height);
    return r > x && btm > y ? { x, y, width: r - x, height: btm - y } : null;
  }
  function contains(outer, inner) {
    return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
  }
  var CLIPPING_TYPES = /* @__PURE__ */ new Set(["FRAME", "COMPONENT", "INSTANCE", "COMPONENT_SET"]);
  var OCCLUDER_TYPES = /* @__PURE__ */ new Set(["RECTANGLE", "FRAME", "COMPONENT", "INSTANCE"]);
  function hasVisibleFill(node) {
    const fills = node.fills;
    if (fills === void 0 || typeof fills === "symbol") return true;
    return fills.some((f) => f.visible !== false && (typeof f.opacity !== "number" || f.opacity > 0));
  }
  function opaqueBox(node, opacity, clip) {
    if (!OCCLUDER_TYPES.has(node.type) || opacity < 1 || !clip || node.isMask) return null;
    if (node.rotation && Math.abs(node.rotation) > 0.01) return null;
    if (node.blendMode && node.blendMode !== "NORMAL" && node.blendMode !== "PASS_THROUGH") return null;
    const fills = node.fills;
    if (!fills || typeof fills === "symbol") return null;
    const solid = fills.some((f) => f.type === "SOLID" && f.visible !== false && (typeof f.opacity !== "number" || f.opacity >= 1));
    if (!solid) return null;
    const box = node.absoluteBoundingBox;
    if (!box) return null;
    const r = typeof node.cornerRadius === "number" ? node.cornerRadius : typeof node.cornerRadius === "symbol" ? Math.min(box.width, box.height) / 2 : 0;
    const shrunk = { x: box.x + r, y: box.y + r, width: box.width - 2 * r, height: box.height - 2 * r };
    if (shrunk.width <= 0 || shrunk.height <= 0) return null;
    return intersect(shrunk, clip);
  }
  async function collectUxScreen(port, screenId) {
    var _a, _b;
    const screen = await port.getNode(screenId);
    if (!screen || screen.removed) return null;
    const origin = screen.absoluteBoundingBox || { x: 0, y: 0, width: (_a = screen.width) != null ? _a : 0, height: 0 };
    const candidates = [];
    const occluders = [];
    const overlays = [];
    let underOverlaySkipped = 0;
    let order = 0;
    let hiddenSkipped = 0;
    let invisibleSkipped = 0;
    let overlay = false;
    let tooMany = false;
    const screenClip = screen.absoluteBoundingBox && screen.absoluteBoundingBox.height > 0 ? screen.absoluteBoundingBox : null;
    async function walk(node, opacity, inst, clip) {
      var _a2, _b2;
      if (tooMany) return;
      for (const child of (_a2 = node.children) != null ? _a2 : []) {
        if (child.visible === false) {
          hiddenSkipped += 1;
          continue;
        }
        order += 1;
        const o = opacity * (typeof child.opacity === "number" ? child.opacity : 1);
        if (OVERLAY_RX.test(child.name)) {
          overlay = true;
          const ob = child.absoluteBoundingBox && clip ? intersect(child.absoluteBoundingBox, clip) : null;
          if (ob && child.type !== "TEXT") overlays.push({ order, box: ob });
        }
        let nextInst = inst;
        if (child.type === "INSTANCE") nextInst = { instance: child.name, component: await componentName(child) };
        const box = child.absoluteBoundingBox || null;
        if (child.type === "TEXT") {
          if (candidates.length >= UX_MAX_TEXTS_PER_SCREEN) {
            tooMany = true;
            return;
          }
          const visibleArea = box && clip ? intersect(box, clip) : box;
          if (o <= 0 || !hasVisibleFill(child) || box && clip && !visibleArea) {
            invisibleSkipped += 1;
          } else {
            candidates.push({
              order,
              box: visibleArea,
              text: {
                nodeId: child.id,
                layer: child.name,
                component: inst ? (_b2 = inst.component) != null ? _b2 : inst.instance : null,
                instance: inst ? inst.instance : null,
                text: typeof child.characters === "string" ? child.characters : "",
                opacity: Math.round(o * 100) / 100,
                x: box ? Math.round(box.x - origin.x) : 0,
                y: box ? Math.round(box.y - origin.y) : 0,
                box: visibleArea ? { x: visibleArea.x - origin.x, y: visibleArea.y - origin.y, w: visibleArea.width, h: visibleArea.height } : null,
                z: order
              }
            });
          }
          continue;
        }
        const cover = opaqueBox(child, o, clip);
        if (cover) occluders.push({ order, box: cover });
        const childClip = child.clipsContent === true && CLIPPING_TYPES.has(child.type) && box ? clip ? intersect(clip, box) : box : clip;
        await walk(child, o, nextInst, childClip === null && clip !== null ? { x: 0, y: 0, width: 0, height: 0 } : childClip);
      }
    }
    await walk(screen, 1, null, screenClip);
    const texts = [];
    for (const c of candidates) {
      const covered = c.box !== null && occluders.some((oc) => oc.order > c.order && contains(oc.box, c.box));
      const shaded = !covered && c.box !== null && overlays.some((ov) => ov.order > c.order && contains(ov.box, c.box));
      if (covered) invisibleSkipped += 1;
      else if (shaded) underOverlaySkipped += 1;
      else texts.push(c.text);
    }
    texts.sort((a, b) => a.y - b.y || a.x - b.x);
    return {
      screenId,
      frameName: screen.name,
      width: Math.round((_b = screen.width) != null ? _b : origin.width),
      overlay,
      texts: tooMany ? [] : texts,
      hiddenSkipped,
      invisibleSkipped,
      underOverlaySkipped,
      tooManyTexts: tooMany
    };
  }
  async function collectUxScreens(port, screenIds) {
    const screens = [];
    const missing = [];
    for (const id of screenIds) {
      const s = await collectUxScreen(port, id);
      if (s) screens.push(s);
      else missing.push(id);
    }
    return { screens, missing };
  }

  // src/plugin/figma-read/tr-visibility.ts
  var EPS = 1;
  var CLIPPING_TYPES2 = /* @__PURE__ */ new Set(["FRAME", "COMPONENT", "INSTANCE", "COMPONENT_SET"]);
  var RECT_MASKS = /* @__PURE__ */ new Set(["RECTANGLE", "FRAME", "COMPONENT", "INSTANCE"]);
  function intersect2(a, b) {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const r = Math.min(a.x + a.width, b.x + b.width);
    const btm = Math.min(a.y + a.height, b.y + b.height);
    return r > x && btm > y ? { x, y, width: r - x, height: btm - y } : null;
  }
  var inside = (outer, inner) => inner.x >= outer.x - EPS && inner.y >= outer.y - EPS && inner.x + inner.width <= outer.x + outer.width + EPS && inner.y + inner.height <= outer.y + outer.height + EPS;
  var scrolls = (n) => typeof n.overflowDirection === "string" && n.overflowDirection !== "NONE";
  function classifyReviewTexts(screen) {
    const out = [];
    const sb = screen.absoluteBoundingBox && screen.absoluteBoundingBox.width > 0 && screen.absoluteBoundingBox.height > 0 ? screen.absoluteBoundingBox : null;
    const root = { box: sb, kind: scrolls(screen) ? "scroll" : "screen" };
    const push = (n, state) => out.push({ nodeId: n.id, layer: n.name, text: state !== "hidden" && typeof n.characters === "string" ? n.characters : "", state });
    const allTexts = (n, state) => {
      var _a;
      if (n.type === "TEXT") push(n, state);
      for (const c of (_a = n.children) != null ? _a : []) allTexts(c, state);
    };
    function judge(n, regions) {
      const box = n.absoluteRenderBounds || n.absoluteBoundingBox || null;
      if (!box || box.width <= 0 || box.height <= 0) return "uncertain";
      let out2 = null;
      let partialBy = null;
      for (const r of regions) {
        if (!r.box) {
          out2 = r;
          continue;
        }
        if (inside(r.box, box)) {
          if (r.unsure) partialBy = partialBy || r;
          continue;
        }
        if (!intersect2(r.box, box)) out2 = r;
        else partialBy = partialBy || r;
      }
      if (out2) {
        if (!out2.box) return out2.kind === "screen" ? "uncertain" : out2.kind === "scroll" ? "scroll" : "clipped";
        return out2.kind === "screen" ? "outside" : out2.kind === "scroll" ? "scroll" : out2.unsure ? "mask" : "clipped";
      }
      if (partialBy) return partialBy.unsure ? "mask" : "partial";
      return n.textTruncation === "ENDING" ? "truncated" : "visible";
    }
    function walk(node, opacity, regions) {
      var _a;
      let mask = null;
      for (const child of (_a = node.children) != null ? _a : []) {
        if (child.removed) continue;
        if (child.visible === false) {
          allTexts(child, "hidden");
          continue;
        }
        const o = opacity * (typeof child.opacity === "number" ? child.opacity : 1);
        if (child.isMask) {
          const b = child.absoluteBoundingBox || null;
          const rect = RECT_MASKS.has(child.type) && !(child.rotation && Math.abs(child.rotation) > 0.01);
          mask = { box: b, kind: "mask", unsure: !rect };
          continue;
        }
        const here = mask ? regions.concat(mask) : regions;
        if (child.type === "TEXT") {
          push(child, o <= 0 ? "transparent" : judge(child, here));
          continue;
        }
        const box = child.absoluteBoundingBox || null;
        const rotated = !!(child.rotation && Math.abs(child.rotation) > 0.01);
        const clipsHere = child.clipsContent === true && CLIPPING_TYPES2.has(child.type) || scrolls(child);
        const next = clipsHere ? here.concat({ box, kind: scrolls(child) ? "scroll" : "clip", unsure: rotated }) : here;
        walk(child, o, next);
      }
    }
    walk(screen, 1, [root]);
    return out;
  }
  async function collectReviewScreen(port, screenId) {
    const ux = await collectUxScreen(port, screenId);
    const node = await port.getNode(screenId);
    if (!ux || !node) return null;
    const vis = classifyReviewTexts(node);
    const byId = new Map(vis.map((v) => [v.nodeId, v]));
    const kept = /* @__PURE__ */ new Set();
    const texts = [];
    const excludedTexts = [];
    for (const t of ux.texts) {
      const v = byId.get(t.nodeId);
      if (v && v.state === "visible") {
        texts.push(t);
        kept.add(t.nodeId);
      }
    }
    const inUx = new Set(ux.texts.map((t) => t.nodeId));
    for (const v of vis) {
      if (kept.has(v.nodeId)) continue;
      const state = v.state === "visible" ? inUx.has(v.nodeId) ? "uncertain" : "covered" : v.state;
      excludedTexts.push({ layer: v.layer, text: v.text, state });
    }
    return Object.assign({}, ux, { texts: ux.tooManyTexts ? [] : texts, excludedTexts });
  }
  async function collectReviewScreens(port, screenIds) {
    const screens = [];
    const missing = [];
    for (const id of screenIds) {
      const s = await collectReviewScreen(port, id);
      if (s) screens.push(s);
      else missing.push(id);
    }
    return { screens, missing };
  }

  // src/plugin/figma-read/real-ux-read-port.ts
  function createRealUxReadPort() {
    return {
      getNode: async (id) => await figma.getNodeByIdAsync(id)
    };
  }
  var UX_MAX_IMAGE_CHARS = 2e7;
  async function exportScreenImage(screenId) {
    const node = await figma.getNodeByIdAsync(screenId);
    if (!node || !("exportAsync" in node)) return null;
    const scene = node;
    const area = Math.max(1, scene.width * scene.height);
    const scale = Math.max(0.5, Math.min(2, Math.sqrt(4e6 / area)));
    const bytes = await scene.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale }, useAbsoluteBounds: true });
    const url = `data:image/png;base64,${figma.base64Encode(bytes)}`;
    return url.length <= UX_MAX_IMAGE_CHARS ? url : null;
  }
  var TR_MAX_IMAGE_CHARS = 42e5;
  async function exportReviewImage(nodeId, kind) {
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node || !("exportAsync" in node)) return null;
    const scene = node;
    const side = Math.max(1, scene.width, scene.height);
    let scale = Math.min(1, (kind === "section" ? 2e3 : 1600) / side);
    for (let attempt = 0; attempt < 2; attempt++) {
      const bytes = await scene.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale }, useAbsoluteBounds: true });
      const url = `data:image/png;base64,${figma.base64Encode(bytes)}`;
      if (url.length <= TR_MAX_IMAGE_CHARS) return url;
      scale /= 2;
    }
    return null;
  }

  // src/plugin/figma-read/text-review-read.ts
  var NS2 = "neuroredakciya";
  var PASSPORT_DATA_KEY = "tp-passport";
  var HISTORY_DATA_KEY = "tr-history";
  var ANSWER_DATA_KEY = "tr-answer";
  var shared = (n, key) => (n.getSharedPluginData ? n.getSharedPluginData(NS2, key) : "") || "";
  var own = (n, key) => (n.getPluginData ? n.getPluginData(key) : "") || "";
  var isPassport = (n) => n.type === "FRAME" && shared(n, "type") === "task-passport";
  var isPassportLike = (n) => n.type === "FRAME" && (isPassport(n) || /^Паспорт задачи(\s|$)/i.test(n.name));
  function serviceFrameIds(children) {
    return children.filter((n) => isPassportLike(n) || shared(n, "type") === "text-review").map((n) => n.id);
  }
  function findPassports(children, screenIds, selectionIds) {
    const ids2 = [...screenIds].sort();
    const key = ids2.join(",");
    const sel = new Set(selectionIds);
    const out = [];
    for (const n of children) {
      if (n.visible === false || n.removed || !isPassportLike(n)) continue;
      const hasData = own(n, PASSPORT_DATA_KEY).length > 0;
      if (sel.has(n.id)) {
        out.push({ id: n.id, name: n.name, match: "selected", hasData });
        continue;
      }
      if (!isPassport(n)) continue;
      const flow = shared(n, "flow");
      if (flow === key) out.push({ id: n.id, name: n.name, match: "exact", hasData });
      else if (flow.split(",").some((x) => ids2.includes(x))) out.push({ id: n.id, name: n.name, match: "overlap", hasData });
    }
    return out;
  }
  var reviewKey = (passportId, screenIds) => `${passportId}|${[...screenIds].sort().join(",")}`;
  function sectionOf(n) {
    let p = n.parent || null;
    while (p) {
      if (p.type === "SECTION") return p;
      p = p.parent || null;
    }
    return null;
  }
  function readReviewContext(children, passportNode, screens, screenIds) {
    let passport = null;
    if (passportNode) {
      try {
        passport = JSON.parse(own(passportNode, PASSPORT_DATA_KEY) || "null");
      } catch (e) {
        passport = null;
      }
    }
    const key = passportNode ? reviewKey(passportNode.id, screenIds) : "";
    let best = null;
    let conflict = false;
    for (const n of children) {
      if (n.type !== "FRAME" || shared(n, "type") !== "text-review" || shared(n, "flow") !== key) continue;
      let data = null;
      try {
        data = JSON.parse(own(n, HISTORY_DATA_KEY) || "null");
      } catch (e) {
        data = null;
      }
      const run = data && typeof data === "object" && Number.isInteger(data.run) ? data.run : 0;
      if (!run) continue;
      if (best && best.run === run) conflict = true;
      if (!best || run > best.run) {
        best = { run, data, node: n };
        conflict = false;
      }
    }
    const secs = screens.map(sectionOf);
    const first = secs[0];
    const section = first && secs.every((s) => s && s.id === first.id) ? { id: first.id, name: first.name } : null;
    const answers = {};
    if (best && !conflict) {
      const walk = (n, depth) => {
        var _a;
        if (depth > 12) return;
        if (n.type === "TEXT") {
          const id = own(n, ANSWER_DATA_KEY);
          if (id && id.length <= 40 && typeof n.characters === "string") answers[id] = n.characters.slice(0, 300);
          return;
        }
        for (const c of (_a = n.children) != null ? _a : []) walk(c, depth + 1);
      };
      walk(best.node, 0);
    }
    return { passport, history: conflict ? null : best ? best.data : null, historyConflict: conflict, answers, section };
  }

  // src/shared/numbers.ts
  var GROUP_SPACE = "[ \\u00A0\\u202F\\u2009\\u2007]";
  var GROUP_SEP = new RegExp(`(\\d)${GROUP_SPACE}(?=\\d{3}(?!\\d))`, "g");
  var ANY_SEP = new RegExp(`(\\d)${GROUP_SPACE}+(?=\\d)`, "g");
  function numbersIn(text3, mode = "groups") {
    let s = text3.normalize("NFC");
    for (let prev = ""; prev !== s; ) {
      prev = s;
      s = s.replace(mode === "digits" ? ANY_SEP : GROUP_SEP, "$1");
    }
    const out = [];
    const re = /([-+−–])?(\d+(?:[.,]\d+)*)/g;
    let m;
    while (m = re.exec(s)) {
      const before = m.index > 0 ? s[m.index - 1] : "";
      const sign = m[1] && !/[\p{L}\p{N}]/u.test(before) ? m[1] === "+" ? "+" : "-" : "";
      out.push(sign + m[2]);
    }
    return out;
  }
  function sameNumber(a, b) {
    if (a === b) return true;
    const one = /^[-+]?\d+[.,]\d+$/;
    if (!one.test(a) || !one.test(b) || /[.,]\d{3}$/.test(a)) return false;
    return a.replace(",", ".") === b.replace(",", ".");
  }
  function sameList(a, b) {
    return a.length === b.length && a.every((n, i) => sameNumber(n, b[i]));
  }
  function numbersPreserved(source, replacement) {
    return sameList(numbersIn(source, "digits"), numbersIn(replacement, "digits"));
  }

  // src/plugin/figma-write/apply-text-fixes.ts
  function valid(f) {
    if (!Array.isArray(f.edits) || f.edits.length === 0) return false;
    const sorted = [...f.edits].sort((a, b) => a.start - b.start);
    let prev = 0;
    for (const e of sorted) {
      if (!Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < prev || e.end < e.start || e.end > f.expected.length) return false;
      prev = e.end;
    }
    let out = f.expected;
    for (const e of sorted.reverse()) out = out.slice(0, e.start) + e.insert + out.slice(e.end);
    return out === f.replacement;
  }
  async function applyTextFix(port, f) {
    try {
      return await applyChecked(port, f);
    } catch (e) {
      return "failed";
    }
  }
  async function applyChecked(port, f) {
    if (!valid(f)) return "failed";
    if (!numbersPreserved(f.expected, f.replacement)) return "unsafe";
    const node = await port.getNode(f.nodeId);
    if (!node || node.removed === true || node.id !== f.nodeId) return "missing";
    if (node.type !== "TEXT" || typeof node.characters !== "string") return "not-text";
    if (node.characters === f.replacement) return "already";
    if (node.characters !== f.expected) return "stale";
    if (port.insideMainComponent(node)) return "shared-component";
    if (node.hasMissingFont === true || !await port.loadFonts(node)) return "font-missing";
    for (const e of [...f.edits].sort((a, b) => b.start - a.start)) port.replaceRange(node, e.start, e.end, e.insert);
    return port.readText(node) === f.replacement ? "applied" : "failed";
  }
  async function applyTextFixes(port, fixes) {
    const out = [];
    for (const f of fixes) out.push({ fixId: f.fixId, status: await applyTextFix(port, f) });
    return out;
  }

  // src/plugin/figma-read/collect-flow-extras.ts
  var MAX_NOTES = 60;
  function collectFlowExtras(page, screenIds) {
    const screens = new Set(screenIds);
    const connectors = [];
    const notes = [];
    const containsScreen = (n) => {
      var _a;
      return screens.has(n.id) || ((_a = n.children) != null ? _a : []).some(containsScreen);
    };
    const roots = page.children.filter((c) => !screens.has(c.id) && containsScreen(c));
    const screenOnPage = page.children.some((c) => screens.has(c.id));
    const walkConnectors = (n) => {
      var _a;
      if (n.type === "CONNECTOR") {
        const c = n;
        const label = c.text && typeof c.text.characters === "string" ? c.text.characters.trim() : "";
        connectors.push({
          startId: c.connectorStart && c.connectorStart.endpointNodeId || null,
          endId: c.connectorEnd && c.connectorEnd.endpointNodeId || null,
          label: label || null
        });
      }
      for (const ch of (_a = n.children) != null ? _a : []) walkConnectors(ch);
    };
    for (const c of page.children) walkConnectors(c);
    const walkNotes = (n) => {
      var _a, _b;
      if (notes.length >= MAX_NOTES || n.visible === false || screens.has(n.id)) return;
      if (n.type === "TEXT") {
        const t = String((_a = n.characters) != null ? _a : "").replace(/\s+/g, " ").trim();
        if (t) notes.push(t.slice(0, 80));
        return;
      }
      for (const ch of (_b = n.children) != null ? _b : []) walkNotes(ch);
    };
    for (const r of roots) walkNotes(r);
    if (screenOnPage) {
      for (const c of page.children) if (c.type === "TEXT") walkNotes(c);
    }
    return { connectors, notes };
  }

  // src/plugin/figma-read/passport-visibility.ts
  var KEPT = /* @__PURE__ */ new Set(["visible", "scroll"]);
  async function collectPassportInvisible(port, screenId) {
    var _a;
    const node = await port.getNode(screenId);
    if (!node) return null;
    const ux = await collectUxScreen(port, screenId);
    const inUx = ux && !ux.tooManyTexts ? new Set(ux.texts.map((t) => t.nodeId)) : null;
    const ids2 = [];
    const counts = {};
    for (const v of classifyReviewTexts(node)) {
      if (v.state === "hidden") continue;
      let state = v.state;
      if (state === "visible" && inUx && !inUx.has(v.nodeId)) state = "covered";
      if (KEPT.has(state)) continue;
      ids2.push(v.nodeId);
      const k = state;
      counts[k] = ((_a = counts[k]) != null ? _a : 0) + 1;
    }
    return { ids: ids2, counts };
  }
  async function collectPassportInvisibleAll(port, screenIds) {
    const out = {};
    for (const id of screenIds) {
      const r = await collectPassportInvisible(port, id);
      if (r) out[id] = r;
    }
    return out;
  }

  // src/plugin/figma-write/real-text-fix-port.ts
  function createRealTextFixPort() {
    return {
      getNode: async (id) => await figma.getNodeByIdAsync(id),
      insideMainComponent(node) {
        let p = node.parent;
        while (p && p.type !== "PAGE") {
          if (p.type === "COMPONENT" || p.type === "COMPONENT_SET") return true;
          p = p.parent;
        }
        return false;
      },
      async loadFonts(node) {
        const t = node;
        const fonts = t.characters.length > 0 ? t.getRangeAllFontNames(0, t.characters.length) : typeof t.fontName === "symbol" ? [] : [t.fontName];
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            for (const f of fonts) await figma.loadFontAsync(f);
            return true;
          } catch (e) {
          }
        }
        return false;
      },
      replaceRange(node, start, end, insert) {
        const t = node;
        if (insert.length > 0) t.insertCharacters(end, insert, end > 0 ? "BEFORE" : "AFTER");
        if (end > start) t.deleteCharacters(start, end);
      },
      readText: (node) => node.characters
    };
  }

  // src/plugin/main.ts
  var readApi = createRealFigmaReadApi();
  var exporter = createExportController(createRealReportCanvasPort());
  var FULL_SIZE = { width: 800, height: 860 };
  var COMPACT_SIZE = { width: 600, height: 645 };
  var focusPort = createRealFocusPort(FULL_SIZE.width);
  var uxReadPort = createRealUxReadPort();
  var textFixPort = createRealTextFixPort();
  function send(message) {
    figma.ui.postMessage(message);
  }
  figma.showUI(__html__, { width: FULL_SIZE.width, height: FULL_SIZE.height, themeColors: true, title: "Проверка макетов" });
  send({
    type: "plugin-ready",
    fileName: figma.root.name,
    pageName: figma.currentPage.name,
    selectionCount: figma.currentPage.selection.length
  });
  figma.on("selectionchange", () => {
    send({ type: "selection-changed", selectionCount: figma.currentPage.selection.length });
  });
  figma.ui.onmessage = async (raw) => {
    const message = parseUiToPluginMessage(raw);
    if (!message) {
      send({
        type: "problem",
        during: "request-scope-preview",
        problem: problem("INVALID_MESSAGE", "Плагин получил непонятную команду и ничего не сделал. Перезапустите плагин.", "unparseable ui message")
      });
      return;
    }
    async function loadPage(pageId) {
      const page = await figma.getNodeByIdAsync(pageId);
      if (!page || page.type !== "PAGE") {
        send({ type: "problem", during: message.type, problem: problem("SCREENS_NOT_FOUND", "Страница с экранами не найдена. Начните заново.", "review: page missing") });
        return null;
      }
      await page.loadAsync();
      return page;
    }
    try {
      switch (message.type) {
        case "resize-window": {
          const { width, height } = message.compact ? COMPACT_SIZE : FULL_SIZE;
          figma.ui.resize(width, height);
          focusPort = createRealFocusPort(width);
          return;
        }
        case "request-scope-preview": {
          const result = resolveScope(readApi, message.scopeKind);
          if (result.ok) send({ type: "scope-preview", preview: result.value });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "collect-batch": {
          const batch = await collectScreensBatch(readApi, message.screens);
          send({ type: "snapshot-batch", batch });
          return;
        }
        case "focus-node": {
          const result = await focusNode(focusPort, message.nodeId);
          if (result.ok) send({ type: "focus-done", nodeId: message.nodeId, message: result.value.message });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "request-export-preview": {
          const result = await exporter.prepare(message.report, message.placement);
          if (result.ok) send({ type: "export-preview", plan: result.value.plan, confirmationToken: result.value.confirmationToken });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "show-export-spot": {
          const result = await exporter.showSpot();
          if (result.ok) send({ type: "export-spot-shown", message: result.value.message });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "confirm-export": {
          const result = await exporter.confirm(message.confirmationToken);
          if (result.ok) send({ type: "export-done", result: result.value });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "request-passport-export-preview": {
          const result = await exporter.preparePassport(message.passport, message.placement);
          if (result.ok) send({ type: "export-preview", plan: result.value.plan, confirmationToken: result.value.confirmationToken });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "collect-flow-extras": {
          const page = await figma.getNodeByIdAsync(message.pageId);
          if (!page || page.type !== "PAGE") {
            send({ type: "problem", during: message.type, problem: problem("SCREENS_NOT_FOUND", "Страница с экранами не найдена. Начните заново.", "flow extras: page missing") });
            return;
          }
          await page.loadAsync();
          const extras = collectFlowExtras(page, message.screenIds);
          extras.invisible = await collectPassportInvisibleAll(uxReadPort, message.screenIds);
          send({ type: "flow-extras", extras });
          return;
        }
        case "collect-ux-texts": {
          const r = await collectUxScreens(uxReadPort, message.screenIds);
          send({ type: "ux-texts", screens: r.screens, missing: r.missing });
          return;
        }
        case "export-ux-image": {
          let dataUrl = null;
          try {
            dataUrl = await exportScreenImage(message.screenId);
          } catch (e) {
            dataUrl = null;
          }
          send({ type: "ux-image", screenId: message.screenId, dataUrl });
          return;
        }
        case "apply-ux-fixes": {
          const results = await applyTextFixes(textFixPort, message.fixes);
          if (results.some((r) => r.status === "applied")) figma.commitUndo();
          send({ type: "ux-fixes-applied", results });
          return;
        }
        case "tr-find-passports": {
          const page = await loadPage(message.pageId);
          if (!page) return;
          const children = page.children;
          const selection = figma.currentPage.id === page.id ? figma.currentPage.selection.map((n) => n.id) : [];
          send({ type: "tr-passports", candidates: findPassports(children, message.screenIds, selection), serviceIds: serviceFrameIds(children) });
          return;
        }
        case "tr-read-context": {
          const page = await loadPage(message.pageId);
          if (!page) return;
          const passportNode = await figma.getNodeByIdAsync(message.passportId);
          const screens = [];
          for (const id of message.screenIds) {
            const n = await figma.getNodeByIdAsync(id);
            if (n) screens.push(n);
          }
          send({ type: "tr-context", context: readReviewContext(page.children, passportNode, screens, message.screenIds) });
          return;
        }
        case "tr-collect-texts": {
          const r = await collectReviewScreens(uxReadPort, message.screenIds);
          send({ type: "tr-texts", screens: r.screens, missing: r.missing });
          return;
        }
        case "tr-export-image": {
          let dataUrl = null;
          try {
            dataUrl = await exportReviewImage(message.nodeId, message.kind);
          } catch (e) {
            dataUrl = null;
          }
          send({ type: "tr-image", nodeId: message.nodeId, kind: message.kind, dataUrl });
          return;
        }
        case "request-review-export-preview": {
          const result = await exporter.prepareReview(message.review, message.placement);
          if (result.ok) send({ type: "export-preview", plan: result.value.plan, confirmationToken: result.value.confirmationToken });
          else send({ type: "problem", during: message.type, problem: result.problem });
          return;
        }
        case "cancel-export":
          exporter.cancel();
          send({ type: "export-cancelled" });
          return;
      }
    } catch (error) {
      send({
        type: "problem",
        during: message.type,
        problem: problemFromError("UNEXPECTED", "Что-то пошло не так. Исходные макеты не изменялись. Подробности — в блоке «Диагностика».", error)
      });
    }
  };
})();
