// Adapted from the supplied ReGlyph 0.1 Public Beta. See ORIGIN.md.
'use strict';
const {currencyArtwork,iconContext,createProtectedIconReader,visibleInLayout}=require('./icon-detection');
const {desktopIconSlot,desktopTarget}=require('./desktop-icon-slots');
const {fitsDesktopSlot}=require('./catalog');

function validateCatalog(data) {
  if (!data || data.version !== 1) throw new Error('Нужен каталог версии 1.');
  for (const field of ['oldIcons', 'newIcons']) {
    if (!Array.isArray(data[field])) throw new Error('Нет списка ' + field);
    const keys = new Set();
    for (const icon of data[field]) {
      if (!icon || typeof icon.key !== 'string' || !icon.key.trim() || typeof icon.name !== 'string' || !icon.name.trim()) {
        throw new Error('У каждой иконки должны быть key и name.');
      }
      if (keys.has(icon.key)) throw new Error('Повтор ключа: ' + icon.key);
      keys.add(icon.key);
    }
  }
  if (!Array.isArray(data.mappings)) throw new Error('Нет списка mappings.');
  const oldKeys = new Set(data.oldIcons.map(i => i.key));
  const newKeys = new Set(data.newIcons.map(i => i.key));
  for (const key of oldKeys) if (newKeys.has(key)) throw new Error('Старые и новые ключи должны различаться.');
  const mapped = new Set();
  for (const mapping of data.mappings) {
    if (!mapping || !oldKeys.has(mapping.oldKey) || !newKeys.has(mapping.newKey) || mapping.oldKey === mapping.newKey) throw new Error('Соответствие ссылается на неизвестную иконку.');
    if (mapped.has(mapping.oldKey)) throw new Error('Два соответствия для одной старой иконки.');
    mapped.add(mapping.oldKey);
  }
  const candidateKeys = new Set();
  for (const candidate of data.mappingCandidates || []) {
    if (!candidate || !oldKeys.has(candidate.oldKey) || mapped.has(candidate.oldKey) || candidateKeys.has(candidate.oldKey) || !Array.isArray(candidate.options) || candidate.options.length < 1) throw new Error('Неоднозначные соответствия заданы некорректно.');
    const choices = new Set();
    for (const option of candidate.options) {
      if (!option || !newKeys.has(option.newKey) || choices.has(option.newKey)) throw new Error('Неизвестная или повторная замена сервиса.');
      choices.add(option.newKey);
    }
    candidateKeys.add(candidate.oldKey);
  }
  if (data.observedIcons !== undefined) {
    if (!Array.isArray(data.observedIcons)) throw new Error('Некорректный список библиотек для проверки.');
    const keys = new Set([...oldKeys, ...newKeys]);
    for (const icon of data.observedIcons) {
      if (!icon || typeof icon.key !== 'string' || !icon.key || typeof icon.name !== 'string' || !icon.name || !['unused', 'native', 'logo'].includes(icon.category) || typeof icon.library !== 'string' || !icon.library) throw new Error('Некорректная иконка библиотеки.');
      if (keys.has(icon.key)) throw new Error('Ключ иконки относится к нескольким библиотекам.');
      keys.add(icon.key);
    }
  }
  return data;
}

const copyValue = value => JSON.parse(JSON.stringify(value));
function paintSignature(paints) {
  function normalize(value) {
    if (typeof value === 'number') return Math.round(value * 100000) / 100000;
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().filter(k => !(k === 'boundVariables' && !Object.keys(value[k] || {}).length)).map(k => [k, normalize(value[k])]));
    }
    return value;
  }
  return JSON.stringify(normalize(paints.map(p => (Object.assign({}, {visible: true, opacity: 1, blendMode: 'NORMAL'}, p)))));
}

function colorRecords(root) {
  const records = [];
  function visit(node, path, opacity) {
    if ((node !== root && (node.visible === false || node.opacity === 0)) || node.isMask) return;
    const alpha = opacity * (node === root ? 1 : node.opacity === undefined ? 1 : node.opacity);
    for (const field of ['fills', 'strokes']) {
      if (!Array.isArray(node[field])) continue;
      const paints = node[field].filter(p => p.visible !== false && p.opacity !== 0);
      if (!paints.length) continue;
      if (paints.some(p => !['SOLID', 'GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND'].includes(p.type))) {
        throw new Error('Не удалось безопасно перенести цвет: сложная заливка.');
      }
      const effective = copyValue(paints).map(p => (Object.assign({}, p, {opacity: (p.opacity === undefined ? 1 : p.opacity) * alpha})));
      records.push({ node, path: path + '/' + field, field, paints: effective,
        styleId: node[field === 'fills' ? 'fillStyleId' : 'strokeStyleId'] || '', alpha });
    }
    // A boolean's children are inputs, not independently painted shapes.
    if (node.type !== 'BOOLEAN_OPERATION' && Array.isArray(node.children)) {
      node.children.forEach((child, index) => visit(child, path + '/' + index + ':' + child.name, alpha));
    }
  }
  visit(root, '', 1);
  return records;
}

function colorTransferPlan(source, target, captured) {
  const from = captured || colorRecords(source), to = colorRecords(target);
  if (!from.length && !to.length) return [];
  if (!from.length || !to.length) throw new Error('Не удалось определить цвет иконки.');
  const uniform = new Set(from.map(r => paintSignature(r.paints))).size === 1;
  if (uniform) return to.map(record => ({ target: record, source: from[0] }));
  // Never flatten a multicolour icon or guess correspondence by layer order alone.
  if (from.length !== to.length) throw new Error('Многоцветная иконка: структура слоёв отличается, замена пропущена.');
  return to.map(record => {
    const original = from.find(r => r.path === record.path && r.node.type === record.node.type);
    if (!original) throw new Error('Многоцветная иконка: соответствие цветов неоднозначно, замена пропущена.');
    return { target: record, source: original };
  });
}

// Only recolour a preview when its visible artwork has one solid RGB colour.
// Gradients, images and effects keep their source appearance conservatively.
function isMonochrome(node) {
  try {
    function hasEffects(part) {
      if (part.visible === false) return false;
      return (Array.isArray(part.effects) && part.effects.some(e => e.visible !== false)) || (Array.isArray(part.children) && part.children.some(hasEffects));
    }
    if (hasEffects(node)) return false;
    const records = colorRecords(node), colors = new Set();
    for (const record of records) for (const paint of record.paints) {
      if (paint.type !== 'SOLID') return false;
      colors.add([paint.color.r, paint.color.g, paint.color.b].map(v => Math.round(v * 255)).join(','));
    }
    return colors.size === 1;
  } catch (_) { return false; }
}

// Boolean inputs have no render bounds of their own: Figma paints the result.
// Use that result for previews, but keep the instance as the swap/selection target.
function iconPreviewNode(node) {
  let artwork = node;
  for (let part = node.parent; part && part.type !== 'PAGE'; part = part.parent) {
    if (part.type === 'BOOLEAN_OPERATION') artwork = part;
  }
  return artwork;
}

function createReglyphEngine({api, catalogs, detection, post, assertActive = () => {}, onMutation = () => {},readReview,isDesktop = () => false}) {
  const figma = api;
  const bundled = validateCatalog(catalogs.default), scenarios = catalogs;
  const rules = name => detection[name] || [];
  const iconContainers = new Map(rules('containers').map(c => [c.key,c]));
  const iconViewSets = new Map(rules('iconViewSets').map(c => [c.key,c]));
  const insideProtectedComponent=createProtectedIconReader(detection);
  let scenario = 'default';
  let catalog = bundled || { version: 1, oldIcons: [], newIcons: [], mappings: [] };
  const currentCatalog = () => isDesktop() ? bundled : catalog;
  const nativeKeys = new Set(bundled.nativeCurrencyKeys);
  let snapshot = null;
  let scanningScope = null;
  let inspectionSelection = null, pendingSelection = null, selectionPromptSerial = 0, restoringSelection = null;
  let busy = false;
  let revision = 0;
  const components = new Map();
  const previews = new Map();
  const scenarioPreviewCache = new Map();
  const colorVariables = new Map();
  let localComponentPage = null;
  let localComponents = new Map();
  let previewCacheDirty = 0;
  let previewCache = {};
  const previewCacheKey = () => 'apollo-reglyph-abm-v1-preview' + (scenario === 'default' ? '' : '-' + scenario);
  const send = (type, payload = {}) => post(Object.assign({type}, payload));
  const pageOf = node => { for (let part = node; part; part = part.parent) if (part.type === 'PAGE') return part; return null; };
  const pageSelectionKey = page => page.selection.map(node => node.id).sort().join('|');
  const selectionKey = () => pageSelectionKey(figma.currentPage);
  const rootsAvailable = plan => !!plan && !plan.page.removed && plan.roots.length > 0 && plan.roots.every(root => !root.removed && pageOf(root)?.id === plan.page.id);
  const scopeMatches = plan => {
    try { return rootsAvailable(plan) && plan.page.id === figma.currentPage.id && (!selectionKey() || plan.scope === selectionKey() || inspectionSelection === selectionKey()); }
    catch (_) { return false; }
  };
  const containsNode = (plan, node) => {
    if (!scopeMatches(plan) || !node || node.removed) return false;
    for (let part = node; part && part.type !== 'PAGE'; part = part.parent) if (plan.roots.some(root => root.id === part.id)) return true;
    return false;
  };
  function captureScope() {
    const page = figma.currentPage, selectedIds = new Set(page.selection.map(node => node.id));
    const roots = page.selection.filter(node => { for (let parent = node.parent; parent; parent = parent.parent) if (selectedIds.has(parent.id)) return false; return true; });
    return { page, roots, scope:selectionKey() };
  }
  const scopeLabel = plan => plan.roots.length === 1 ? plan.roots[0].name : `Областей: ${plan.roots.length}`;
  const isServiceTitle = text => text.type === 'TEXT' && text.name === '_title' && visibleInLayout(text) && /(^|[^\p{L}\p{N}_])сервисы(?=$|[^\p{L}\p{N}_])/iu.test(text.characters);

  // Re-read only the title context; review candidates still avoid an icon rescan.
  async function reviewHasServices(scope) {
    if (isDesktop()) return false;
    const headerSets = new Set(rules('serviceHeaderSets').map(header => header.key));
    if (!headerSets.size) return false;
    const checked = new Map();
    for (const root of scope.roots) {
      assertActive();
      const titles = root.type === 'TEXT' ? [root] : root.findAllWithCriteria?.({types:['TEXT']}) || [];
      for (const text of titles) {
        assertActive();
        if (!isServiceTitle(text)) continue;
        for (let owner = text; owner && owner.type !== 'PAGE'; owner = owner.parent) {
          if (owner.type === 'INSTANCE') {
            if (!checked.has(owner.id)) checked.set(owner.id, await bounded(owner.getMainComponentAsync(), 5000, 'Не удалось проверить контекст сервисов.'));
            assertActive();
            const main = checked.get(owner.id);
            if (!main) throw new Error('Не удалось проверить контекст сервисов. Повтори проверку.');
            if (main.parent?.type === 'COMPONENT_SET' && headerSets.has(main.parent.key)) return true;
          }
          if (owner.id === root.id) break;
        }
      }
    }
    return false;
  }

  const message = error => error instanceof Error ? error.message : String(error);
  async function bounded(operation, milliseconds, label) {
    if (typeof setTimeout !== 'function') return operation;
    let timer;
    try {
      return await Promise.race([operation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), milliseconds);
      })]);
    } finally { clearTimeout(timer); }
  }
  function validateSupportedCatalog(data) {
    const base = scenarios[scenario] || bundled;
    if (base?.nativeCurrencyKeys?.length) {
      const currencyKeys = new Set(base.nativeCurrencyKeys);
      const approvedMappings = base.mappings.filter(rule => currencyKeys.has(rule.oldKey));
      const requiredTargets = new Set(approvedMappings.map(rule => rule.newKey));
      const savedTargets = new Set(data.newIcons.map(icon => icon.key));
      data = Object.assign({}, data, {oldIcons: [...data.oldIcons.filter(icon => !currencyKeys.has(icon.key)), ...base.oldIcons.filter(icon => currencyKeys.has(icon.key))], newIcons: [...data.newIcons, ...base.newIcons.filter(icon => requiredTargets.has(icon.key) && !savedTargets.has(icon.key))], mappings: [...data.mappings.filter(rule => !currencyKeys.has(rule.oldKey)), ...approvedMappings], mappingCandidates: (data.mappingCandidates || []).filter(rule => !currencyKeys.has(rule.oldKey))});
    }
    const searchDescriptions = new Map((base?.newIcons || []).map(icon => [icon.key, icon.searchDescription]));
    const next = validateCatalog(base ? Object.assign({}, data, {newIcons: data.newIcons.map(icon => (Object.assign({}, icon, {searchDescription: searchDescriptions.get(icon.key) || ''}))), scenarioId: scenario, source: base.source || data.source, observedIcons: base.observedIcons || [], iconCategories: base.iconCategories || []}) : data);
    if (base) {
      const oldAllowed = new Set(base.oldIcons.map(i => i.key));
      const newAllowed = new Set(base.newIcons.map(i => i.key));
      if (next.oldIcons.some(i => !oldAllowed.has(i.key)) || next.newIcons.some(i => !newAllowed.has(i.key))) {
        throw new Error('Разрешены только иконки со ссылками в исходной таблице.');
      }
    }
    return next;
  }

  async function component(key) {
    const cached = components.get(key);
    if (cached && !cached.removed) return cached;
    let local;
    if (isDesktop()) {
      // Desktop targets come from one published library. Only its own file needs a local lookup.
      const icon = indexCatalog().targetIcons.get(key);
      if (figma.fileKey && icon?.nodeId && icon.url?.startsWith('https://www.figma.com/design/' + figma.fileKey + '/')) {
        const node = await figma.getNodeByIdAsync(icon.nodeId);
        if (node?.type === 'COMPONENT' && node.key === key && !node.removed) local = node;
      }
    } else {
      if (localComponentPage !== figma.currentPage.id) {
        localComponentPage = figma.currentPage.id;
        localComponents = new Map(figma.currentPage.findAllWithCriteria({ types: ['COMPONENT'] }).map(n => [n.key, n]));
      }
      local = localComponents.get(key);
    }
    const result = local || await bounded(figma.importComponentByKeyAsync(key), 5000, 'Компонент библиотеки не ответил.');
    components.set(key, result);
    return result;
  }

  async function exportPreview(node, scale) {
    const settings = { format: 'PNG', constraint: { type: 'SCALE', value: scale } };
    if (node.absoluteRenderBounds !== null) return bounded(node.exportAsync(settings), 3000, 'Превью не ответило.');
    // A clipped instance exports as a transparent 1×1 image. Export an isolated
    // copy instead; never change clipping, position or visibility in the layout.
    const isolated = node.clone();
    try {
      figma.currentPage.appendChild(isolated);
      // Preserve variable modes inherited from the original layout.
      for (const [collectionId, modeId] of Object.entries(node.resolvedVariableModes || {})) {
        try {
          const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
          if (collection) isolated.setExplicitVariableModeForCollection(collection, modeId);
        } catch (_) { /* A missing mode must not prevent the image from exporting. */ }
      }
      return await bounded(isolated.exportAsync(settings), 3000, 'Превью не ответило.');
    } finally {
      isolated.remove();
    }
  }

  async function previewBytes(node, scale, fallback) {
    try {
      const bytes = await exportPreview(node, scale);
      // Figma returns a transparent 1×1 PNG for non-rendering/clipped content.
      const empty = bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 &&
        bytes[16] === 0 && bytes[17] === 0 && bytes[18] === 0 && bytes[19] === 1 &&
        bytes[20] === 0 && bytes[21] === 0 && bytes[22] === 0 && bytes[23] === 1;
      if (!empty || !fallback) return bytes;
    } catch (error) { if (!fallback) throw error; }
    return exportPreview(fallback, scale);
  }

  async function preview(node, fallback) {
    const bytes = await previewBytes(node, 2, fallback);
    return 'data:image/png;base64,' + figma.base64Encode(bytes);
  }

  async function targetPreview(key, refresh = false) {
    if (!indexCatalog().targets.has(key)) throw new Error('Неизвестная новая иконка.');
    if (refresh) { previews.delete(key); delete previewCache[key]; }
    if (!previews.has(key)) {
      const target = await component(key), image = await preview(target);
      previews.set(key, image);
      previewCache[key] = {image, monochrome:scenario !== 'services' && isMonochrome(target), time:Date.now()};
      previewCacheDirty += 1;
    }
    return {key, image:previews.get(key), monochrome:previewCache[key]?.monochrome === true};
  }

  async function savePreviewCache(force = false) {
    if (!previewCacheDirty || (!force && previewCacheDirty < 30)) return;
    // Leave room in clientStorage for the catalogue and other plugin settings.
    const entries = Object.entries(previewCache).sort((a, b) => b[1].time - a[1].time);
    const compact = {}; let bytes = 0;
    for (const [key, value] of entries) {
      bytes += key.length + value.image.length + 50;
      if (bytes > 1800000) break;
      compact[key] = value;
    }
    try { await figma.clientStorage.setAsync(previewCacheKey(), compact); previewCacheDirty = 0; }
    catch (_) { /* Live previews remain available if local storage is full. */ }
  }

  async function restorePreviewCache() {
    try {
      const stored = scenarioPreviewCache.get(scenario) || await figma.clientStorage.getAsync(previewCacheKey());
      const allowed = indexCatalog().targets;
      previewCache = {};
      for (const [key, value] of Object.entries(stored || {})) {
        if (allowed.has(key) && value && typeof value.image === 'string' && value.image.startsWith('data:image/png;base64,') && Date.now() - value.time < 86400000) {
          previewCache[key] = value; previews.set(key, value.image);
        }
      }
      send('preview-cache', { images: Array.from(previews, ([key, image]) => ({ key, image, monochrome: previewCache[key]?.monochrome === true })) });
    } catch (_) { /* A missing cache is a normal first launch. */ }
  }

  function paintAliases(paints) {
    const aliases = [];
    function visit(value, path) {
      if (!value || typeof value !== 'object') return;
      if (value.boundVariables?.color?.id) aliases.push({ id: value.boundVariables.color.id, path });
      for (const [key, child] of Object.entries(value)) if (key !== 'boundVariables' && child && typeof child === 'object') visit(child, path + '/' + key);
    }
    visit(paints, '');
    return aliases;
  }
  async function captureColors(root) {
    const records = colorRecords(root);
    for (const record of records) for (const alias of paintAliases(record.paints)) {
      if (colorVariables.has(alias.id)) continue;
      const variable = await figma.variables.getVariableByIdAsync(alias.id);
      if (!variable) throw new Error('Переменная исходного цвета недоступна.');
      colorVariables.set(alias.id, variable);
    }
    return records;
  }
  async function applyColors(root, prepared) {
    const records = colorRecords(root);
    if (records.length !== prepared.length) throw new Error('После замены изменилась структура заливок.');
    for (let index = 0; index < prepared.length; index++) {
      const record = records[index], source = prepared[index];
      const paints = copyValue(source.paints);
      // Reapply colour-variable aliases explicitly, rather than copying resolved RGB only.
      for (let i = 0; i < paints.length; i++) {
        const alias = paints[i].boundVariables && paints[i].boundVariables.color;
        if (alias) {
          const variable = colorVariables.get(alias.id) || await figma.variables.getVariableByIdAsync(alias.id);
          if (!variable) throw new Error('Переменная исходного цвета недоступна.');
          paints[i] = figma.variables.setBoundVariableForPaint(paints[i], 'color', variable);
        }
      }
      // Effective descendant opacity is folded into the paint; root opacity stays intact.
      for (let layer = record.node; layer && layer !== root; layer = layer.parent) {
        if ('opacity' in layer) layer.opacity = 1;
      }
      const setter = record.field === 'fills' ? 'setFillStyleIdAsync' : 'setStrokeStyleIdAsync';
      let styleRestored = false;
      if (source.styleId && source.alpha === 1 && typeof record.node[setter] === 'function') {
        try {
          await record.node[setter](source.styleId);
          styleRestored = paintSignature(record.node[record.field]) === paintSignature(paints);
        } catch (_) { /* Keep the explicit paint if its original style is unavailable. */ }
      }
      if (!styleRestored) record.node[record.field] = paints;
      if (paintSignature(record.node[record.field]) !== paintSignature(paints)) throw new Error('Проверка цвета после замены не прошла.');
    }
  }

  let indexedCatalog = null, catalogIndex;
  function indexCatalog() {
    const catalog = currentCatalog();
    if (indexedCatalog !== catalog) {
      const sources = [catalog, ...Object.values(scenarios)], knownInfo = new Map(), excludedUnknownKeys = new Set();
      for (const source of sources) {
        for (const icon of [...source.oldIcons, ...source.newIcons, ...(source.observedIcons || [])]) knownInfo.set(icon.key, icon);
        for (const icon of [...source.newIcons, ...(source.observedIcons || []).filter(i => ['native', 'logo'].includes(i.category))]) excludedUnknownKeys.add(icon.key);
      }
      catalogIndex = {knownInfo, excludedUnknownKeys, old:new Map(catalog.oldIcons.map(i => [i.key,i])), targetIcons:new Map(catalog.newIcons.map(i => [i.key,i])),
        observed:new Map((catalog.observedIcons || []).map(i => [i.key,i])), targets:new Set(catalog.newIcons.map(i => i.key)),
        mappings:new Map(catalog.mappings.map(i => [i.oldKey,i.newKey])), candidates:new Map((catalog.mappingCandidates || []).map(i => [i.oldKey,i.options]))};
      indexedCatalog = catalog;
    }
    return catalogIndex;
  }

  function invalidate(notify = true) {
    revision += 1;
    snapshot = null;
    inspectionSelection = null;
    pendingSelection = null;
    if (notify) send('stale');
  }
  function promptSelection(reason) {
    const pageId = figma.currentPage.id, scope = selectionKey();
    if (reason || !pendingSelection || pendingSelection.plan !== snapshot || pendingSelection.pageId !== pageId || pendingSelection.scope !== scope) {
      pendingSelection = {token:String(++selectionPromptSerial),plan:snapshot,pageId,scope};
      if (reason) pendingSelection.reason = reason;
    }
    const payload = {token:pendingSelection.token};
    if (pendingSelection.reason) payload.reason = pendingSelection.reason;
    send('selection-confirmation', payload);
  }
  function selectionChanged() {
    if (restoringSelection) {
      const restore = restoringSelection, pageId = figma.currentPage.id, scope = selectionKey();
      if (pageId === restore.targetPageId) {
        restore.arrived = true;
        if (scope !== restore.targetScope) restore.changed = true;
      } else if (restore.arrived || pageId !== restore.sourcePageId || scope !== restore.sourceScope) restore.changed = true;
    } else {
      if (scanningScope && rootsAvailable(scanningScope) && scanningScope.page.id === figma.currentPage.id && scanningScope.scope === selectionKey()) {
        // Apollo may repeat the same selection notification during an async read.
      } else if (snapshot && scopeMatches(snapshot)) {
        if (pendingSelection) { pendingSelection = null; send('selection-confirmation-dismissed'); }
      } else if (snapshot && rootsAvailable(snapshot) && (selectionKey() || snapshot.page.id !== figma.currentPage.id) && (snapshot.rows.length || snapshot.observedRows.length)) {
        promptSelection();
      } else invalidate();
    }
    send('selection', { count: figma.currentPage.selection.length });
  }

  async function scan(scope = captureScope(), readMain) {
    scanningScope = scope;
    try { await scanScope(scope, readMain); }
    finally { scanningScope = null; }
  }

  async function scanScope(scope, readMain) {
    snapshot = null;
    pendingSelection = null;
    inspectionSelection = null;
    const scanRevision = revision;
    const assertScan = () => {
      assertActive();
      if (scanRevision !== revision || scope.scope !== selectionKey() || !scopeMatches(scope)) throw new Error('Выделение изменилось. Повторите проверку.');
    };
    if (!scope.roots.length) throw Object.assign(new Error('Выдели макеты в Figma'), { code: 'NO_SELECTION' });
    const desktop = isDesktop();
    const activeCatalog = currentCatalog();
    if (!activeCatalog.oldIcons.length && !(activeCatalog.observedIcons || []).length) throw new Error('Каталог иконок недоступен.');
    // Keep inactive catalogs in identity/exclusion checks; service replacement stays disabled.
    const {old, observed, knownInfo, excludedUnknownKeys, mappings, candidates, targets, targetIcons} = indexCatalog();
    const mains = new Map(), protectedParents = new Map(), hiddenProtectedParents = new Map();
    const mainOf = node => {
      if (!mains.has(node.id)) {
        const operation = desktop && readMain ? readMain(node) : node.getMainComponentAsync();
        mains.set(node.id, bounded(operation, 5000, 'Не удалось прочитать компонент.'));
      }
      return mains.get(node.id);
    };
    const found = new Map();
    const monitored = new Map();
    const sourcePreviews = [];
    const nodes = new Map();
    const roots = scope.roots;
    if(scope.reviewNodes)for(const node of scope.reviewNodes)nodes.set(node.id,node);
    else for (const root of roots) {
      if (root.type === 'INSTANCE') nodes.set(root.id, root);
      if ('findAllWithCriteria' in root) {
        for (const node of root.findAllWithCriteria({ types: ['INSTANCE'] })) nodes.set(node.id, node);
      }
    }
    const headerSets = new Set(rules('serviceHeaderSets').map(header => header.key));
    if (!desktop) {
      let hasServiceTitle = !!scope.servicePattern, inspected = 0;
      for (const node of nodes.values()) {
        if (++inspected % 25 === 0 && typeof setTimeout === 'function') await new Promise(resolve => setTimeout(resolve, 0));
        assertScan();
        if (!visibleInLayout(node)) continue;
        let main;
        try { main = await mainOf(node); } catch (_) { assertScan(); continue; }
        assertScan();
        if (main?.parent?.type !== 'COMPONENT_SET' || !headerSets.has(main.parent.key) || !node.findAllWithCriteria) continue;
        for (const text of node.findAllWithCriteria({ types: ['TEXT'] })) {
          if (isServiceTitle(text)) hasServiceTitle = true;
        }
      }
      if (hasServiceTitle) {
        assertScan();
        send('services-pattern-required');
        return;
      }
    }
    let unreadable = 0, processed = 0;
    const progress = () => send('scan-progress', { processed, total: nodes.size });
    progress();
    for (const node of nodes.values()) {
      assertScan();
      try {
      if (!visibleInLayout(node)) continue;
      try { if (await insideProtectedComponent(node, mainOf, hiddenProtectedParents, false, false)) continue; }
      catch (_) { unreadable += 1; continue; }
      let main;
      try { main = await mainOf(node); } catch (_) { unreadable += 1; continue; }
      if (!main || !main.key) continue;
      if(scope.expectedKeys?.has(node.id)&&scope.expectedKeys.get(node.id)!==main.key){
        if(targets.has(main.key))continue;
        throw new Error('Иконки изменились после ревью. Повтори проверку в Apollo.');
      }
      if (desktop) {
        const info = old.get(main.key);
        if (!info || nativeKeys.has(main.key)) continue;
        try {
          const desktopContent = await desktopIconSlot(node, mainOf);
          if (!desktopContent || await insideProtectedComponent(node, mainOf, protectedParents)) continue;
          const newKey = desktopTarget(targetIcons.get(mappings.get(main.key)), activeCatalog.newIcons, desktopContent);
          const row = {rowId:node.id, oldKey:main.key, newKey, name:info.baseName || info.name, library:'Glyph',
            ids:[node.id], desktopContent, desktopSelectable:Boolean(newKey), image:null, monochrome:isMonochrome(iconPreviewNode(node))};
          found.set(row.rowId, row);
          sourcePreviews.push({row, node, main});
        } catch (_) { unreadable += 1; }
        continue;
      }
      const protectedSlot = await insideProtectedComponent(node, mainOf, protectedParents);
      let info = old.get(main.key) || observed.get(main.key) || (protectedSlot ? knownInfo.get(main.key) : null);
      if (protectedSlot && (info || await iconContext(node, mainOf, iconContainers, iconViewSets))) {
        const set = main.parent?.type === 'COMPONENT_SET' ? main.parent : null;
        info = Object.assign({}, (info || { name: set?.name || main.name || node.name }), {category: 'protected', preserveColor: info?.category === 'logo' || info?.library === 'Logo-corp', library: info?.library || 'Glyph'});
      }
      let context = null;
      let currency = null, artwork;
      const legacy = (scenarios[scenario] || bundled)?.legacyCurrencies;
      if (!protectedSlot && legacy?.sourceKeys.includes(main.key)) {
        artwork = currencyArtwork(node);
        const matches = artwork && legacy.rows.filter(rule => rule.artwork === artwork);
        if (matches?.length === 1 && targets.has(matches[0].targetKey)) currency = matches[0];
      }
      if (currency) info = { name: currency.currency, library: 'Glyph' };
      if (!info) {
        if (excludedUnknownKeys.has(main.key)) continue;
        try { context = await iconContext(node, mainOf, iconContainers, iconViewSets); } catch (_) { unreadable += 1; }
        if (!context) continue;
        const set = main.parent && main.parent.type === 'COMPONENT_SET' ? main.parent : null;
        info = { name: set ? set.name : main.name || node.name, variant: set ? main.name : '' };
      }
      const collection = ['native', 'logo', 'protected'].includes(info.category) ? monitored : found;
      let rowId = main.key;
      // Unknown overrides with the same main key can contain different artwork.
      if (context || currency) rowId = JSON.stringify(['icon-occurrence', main.key, node.id]);
      if (info.category === 'protected') rowId = 'protected:' + main.key;
      let row = collection.get(rowId);
      if (!row) {
        row = Object.assign({}, {rowId, oldKey: main.key, name: info.baseName || info.name, variant: info.variant || '', newKey: collection === found ? currency?.targetKey || mappings.get(main.key) || '' : '', image: null, monochrome: info.category !== 'logo' && !info.preserveColor && isMonochrome(iconPreviewNode(node)), ids: [], sourceKeys: {}}, (artwork !== undefined ? { sourceArtwork: artwork } : {}), (currency ? { verifiedCurrency: true } : {}), (info.library ? { library: info.library } : {}), (candidates.has(main.key) && collection === found ? { candidates: candidates.get(main.key), needsServiceChoice: true } : {}), (info.category ? { category: info.category } : {}), (info.preserveColor ? { preserveColor: true } : {}), (context ? Object.assign({}, {outsideCatalog: true}, (currency ? { verifiedCurrency: true } : { category: 'unknown' }), {detection: context}) : {}));
        collection.set(rowId, row);
        sourcePreviews.push({ row, node, main });
      }
      row.ids.push(node.id);
      row.sourceKeys[node.id] = main.key;
      } finally {
        processed++;
        if(processed % 25 === 0 || processed === nodes.size){
          progress();
          if(typeof setTimeout === 'function')await new Promise(resolve=>setTimeout(resolve,0));
        }
      }
    }
    // Prepare only this result's sources and distinct suggested targets. A shared
    // four-job pool bounds exports/imports; an unavailable PNG never removes a row.
    const targetPreviews = [], previewErrors = [];
    const targetKeys = Array.from(new Set(Array.from(found.values(), row => row.newKey).filter(Boolean)));
    const previewJobs = sourcePreviews.concat(targetKeys.map(key => ({key})));
    let previewIndex = 0, previewFailure = null;
    await Promise.all(Array.from({ length: Math.min(4, previewJobs.length) }, async () => {
      while (previewIndex < previewJobs.length && scanRevision === revision && !previewFailure) {
        try { assertScan(); } catch (error) { previewFailure = error; break; }
        const job = previewJobs[previewIndex++];
        try {
          if (job.key) targetPreviews.push(await targetPreview(job.key));
          else job.row.image = await preview(iconPreviewNode(job.node), job.main);
        } catch (error) {
          if (job.key) { components.delete(job.key); previewErrors.push({key:job.key,text:message(error)}); }
        }
      }
    }));
    if (previewFailure) throw previewFailure;
    assertScan();
    snapshot = Object.assign({}, scope, { rows: Array.from(found.values()), observedRows: Array.from(monitored.values()), revision });
    send('scan', { rows: snapshot.rows, observedRows: snapshot.observedRows, unreadable, scopeName: scopeLabel(snapshot), targetPreviews, previewErrors });
  }

  async function replaceDesktopIcon(content, node, target, original, validate) {
    const {component:label, variantProperty, sourceVariant, targetVariant, targetProperty:property} = content;
    const switchSlot = sourceVariant !== targetVariant;
    if (!original.id || !target.id || target.width !== content.targetSize || target.height !== content.targetSize) {
      throw new Error('Размер компонента Glyph-26 отличается от ожидаемого.');
    }
    const readSlot = async () => {
      const slot = await figma.getNodeByIdAsync(content.id);
      if (slot?.type !== 'INSTANCE') throw new Error('Слот ' + label + ' недоступен.');
      return slot;
    };
    const boundsOf = instance => JSON.stringify([instance.x, instance.y, instance.width, instance.height]);
    const paintSurface = glyph => {
      for (let parent = glyph.parent; parent && parent.id !== content.id; parent = parent.parent) {
        if (parent.type === 'BOOLEAN_OPERATION') return parent;
      }
      return glyph;
    };
    const findGlyph = (slot, binding) => {
      const matches = slot.findAllWithCriteria({types:['INSTANCE']}).filter(glyph =>
        glyph.componentPropertyReferences?.mainComponent === binding && visibleInLayout(glyph));
      if (matches.length !== 1) throw new Error('Не удалось определить иконку в слоте ' + label + '.');
      return matches[0];
    };
    const sourcePaint = paintSurface(node);
    const captured = await captureColors(sourcePaint);
    const restorePaint = async glyph => {
      const surface = paintSurface(glyph), records = colorRecords(surface);
      if (records.length === captured.length && records.every((record, index) => record.field === captured[index].field &&
        record.styleId === captured[index].styleId && paintSignature(record.paints) === paintSignature(captured[index].paints))) return;
      await applyColors(surface, colorTransferPlan(sourcePaint, surface, captured).map(pair => pair.source));
    };
    let slot = await readSlot();
    const owner = await figma.getNodeByIdAsync(content.ownerId);
    if (owner?.type !== 'INSTANCE') throw new Error('Компонент ' + label + ' недоступен.');
    await validate();
    const slotBounds = boundsOf(slot), ownerBounds = boundsOf(owner);
    const preservesGeometry = currentSlot => !owner.removed && boundsOf(owner) === ownerBounds && boundsOf(currentSlot) === slotBounds;
    const previousTarget = slot.componentProperties[property]?.value;
    assertActive();
    try {
      onMutation();
      if (switchSlot) {
        slot.setProperties({[variantProperty]:targetVariant});
        slot = await readSlot();
        assertActive();
      }
      if (slot.componentProperties[variantProperty]?.value !== targetVariant || slot.componentProperties[property]?.type !== 'INSTANCE_SWAP') {
        throw new Error('Не открылось нужное свойство иконки ' + label + '.');
      }
      slot.setProperties({[property]:target.id});
      slot = await readSlot();
      const glyph = findGlyph(slot, property);
      if ((await glyph.getMainComponentAsync())?.key !== target.key || !preservesGeometry(slot) ||
        slot.componentProperties[variantProperty]?.value !== targetVariant) {
        throw new Error('Не удалось подтвердить замену и геометрию ' + label + '.');
      }
      assertActive();
      await restorePaint(glyph);
      assertActive();
    } catch (error) {
      try {
        slot = await readSlot();
        if (switchSlot && slot.componentProperties[variantProperty]?.value !== sourceVariant) {
          slot.setProperties({[variantProperty]:sourceVariant});
          slot = await readSlot();
        }
        const restore = {};
        if (switchSlot && previousTarget && slot.componentProperties[property]?.value !== previousTarget) restore[property] = previousTarget;
        let glyph = findGlyph(slot, content.property);
        if ((await glyph.getMainComponentAsync())?.key !== original.key) restore[content.property] = original.id;
        if (Object.keys(restore).length) {
          slot.setProperties(restore);
          slot = await readSlot();
          glyph = findGlyph(slot, content.property);
        }
        if ((await glyph.getMainComponentAsync())?.key !== original.key || !preservesGeometry(slot) ||
          slot.componentProperties[variantProperty]?.value !== sourceVariant) throw new Error('Проверка восстановления не прошла.');
        await restorePaint(glyph);
      } catch (rollbackError) {
        throw new Error(message(error) + ' Не удалось восстановить исходный ' + label + ': ' + message(rollbackError));
      }
      throw error;
    }
  }

  async function replace(choices) {
    assertActive();
    if (scenario !== 'default') throw new Error('Для сервисов используй эталонный экран из паттерна «Уважаемые экраны».');
    const plan = snapshot;
    if (!plan || !scopeMatches(plan) || plan.revision !== revision) throw new Error('Проверяемая область изменилась. Повторите проверку.');
    if (plan.reviewNodes && await reviewHasServices(plan)) throw new Error('Для сервисов используй эталонный экран из паттерна «Уважаемые экраны».');
    if (!Array.isArray(choices)) throw new Error('Некорректный список замен.');
    const {targetIcons} = indexCatalog();
    const selected = new Map(), rowsByKey = new Map();
    for (const row of plan.rows) {
      if (!rowsByKey.has(row.oldKey)) rowsByKey.set(row.oldKey, []);
      rowsByKey.get(row.oldKey).push(row);
    }
    for (const choice of choices) {
      const matches = choice ? (rowsByKey.get(choice.oldKey) || []).filter(r => !choice.rowId || (r.rowId || r.oldKey) === choice.rowId) : [];
      const row = matches.length === 1 ? matches[0] : null;
      const icon = targetIcons.get(choice?.newKey);
      const fitsDesktop = !row?.desktopContent || (row.desktopSelectable && fitsDesktopSlot(icon, row.desktopContent));
      if (!row || (choice.newKey && (!icon || !fitsDesktop || choice.newKey === row.oldKey || Object.values(row.sourceKeys || {}).includes(choice.newKey))) || selected.has(row.rowId || row.oldKey)) {
        throw new Error('Некорректная замена. Повторите проверку.');
      }
      selected.set(row.rowId || row.oldKey, choice.newKey);
    }
    // Resolve every chosen target before the first mutation.
    const targets = new Map();
    for (const key of new Set(selected.values())) if (key) targets.set(key, await component(key));
    if (snapshot !== plan || !scopeMatches(plan)) throw new Error('Проверяемая область изменилась. Повторите проверку.');
    const jobs = [];
    async function validateOccurrence(row, node) {
      if (snapshot !== plan || plan.revision !== revision || !containsNode(plan, node)) throw new Error('Иконка больше не находится в проверенной области. Повторите проверку.');
      const id = node.id;
      if (node && !visibleInLayout(node)) throw new Error('Иконка находится в скрытом слое. Повторите проверку.');
      if (await insideProtectedComponent(node, n => n.getMainComponentAsync())) throw new Error('Иконка находится в исключённом компоненте. Повторите проверку.');
      if (row.outsideCatalog && !(await iconContext(node, n => n.getMainComponentAsync(), iconContainers, iconViewSets))) {
        throw new Error('Контекст иконки изменился. Повторите проверку.');
      }
      const mainOf = n => bounded(n.getMainComponentAsync(), 5000, 'Не удалось прочитать компонент.');
      const original = node.type === 'INSTANCE' ? await mainOf(node) : null;
      if (!original || original.key !== (row.sourceKeys?.[id] || row.oldKey)) {
        throw new Error('Иконки в макете изменились. Повторите проверку.');
      }
      if (row.sourceArtwork !== undefined && currencyArtwork(node) !== row.sourceArtwork) throw new Error('Рисунок иконки изменился. Повторите проверку.');
      if (row.desktopContent) {
        const current = await desktopIconSlot(node, mainOf);
        if (JSON.stringify(current) !== JSON.stringify(row.desktopContent)) throw new Error('Слот ' + row.desktopContent.component + ' изменился. Повторите проверку.');
      }
      assertActive();
      if (snapshot !== plan || plan.revision !== revision || !containsNode(plan, node) || !visibleInLayout(node)) throw new Error('Проверяемая область изменилась. Повторите проверку.');
      return original;
    }
    for (const row of plan.rows) {
      const target = targets.get(selected.get(row.rowId || row.oldKey));
      if (!target) continue;
      for (const id of row.ids) {
        const node = await figma.getNodeByIdAsync(id);
        const original = await validateOccurrence(row, node);
        let depth = 0;
        for (let parent = node.parent; parent; parent = parent.parent) depth += 1;
        jobs.push({ node, row, target, original, depth });
      }
    }
    if (snapshot !== plan || !scopeMatches(plan)) throw new Error('Проверяемая область изменилась. Повторите проверку.');
    if (!jobs.length) throw new Error('Выберите хотя бы одну замену.');
    const errors = [];
    let replaced = 0;
    const completed = new Set();
    // Keep this batch separate from imports, previews and earlier document edits.
    figma.commitUndo();
    try {
    // Descendants first, so swapping a parent cannot invalidate a pending child.
    for (const { node, row, target, original } of jobs.sort((a, b) => b.depth - a.depth)) {
      const name = node.name;
      if (row.desktopContent) {
        try {
          await replaceDesktopIcon(row.desktopContent, node, target, original, () => validateOccurrence(row, node));
          replaced += 1; completed.add(row.ids[0]);
        } catch (error) { errors.push(name + ': замена не выполнена — ' + message(error)); }
        continue;
      }
      let swapped = false;
      let originalPaints;
      const width = node.width, height = node.height, opacity = node.opacity;
      const sizing = { horizontal: node.layoutSizingHorizontal, vertical: node.layoutSizingVertical };
      const restoreLayout = () => {
        node.resize(width, height); node.name = name;
        if (opacity !== undefined) node.opacity = opacity;
        if (sizing.horizontal) node.layoutSizingHorizontal = sizing.horizontal;
        if (sizing.vertical) node.layoutSizingVertical = sizing.vertical;
      };
      try {
        assertActive();
        const captured = await captureColors(node);
        await validateOccurrence(row, node);
        const savedColor = record => ({ paints: record.paints, styleId: record.styleId, alpha: record.alpha });
        originalPaints = captured.map(savedColor);
        const colors = colorTransferPlan(node, target, captured).map(pair => savedColor(pair.source));
        assertActive();
        node.swapComponent(target);
        swapped = true;
        onMutation();
        restoreLayout();
        await applyColors(node, colors);
        replaced += 1;completed.add(node.id);
      } catch (error) {
        if (swapped) {
          try {
            node.swapComponent(original);
            restoreLayout(); await applyColors(node, originalPaints);
          } catch (rollbackError) {
            errors.push(name + ': не удалось восстановить исходную иконку — ' + message(rollbackError));
          }
        }
        errors.push(name + ': замена не выполнена — ' + message(error));
      }
    }
    } finally {
      // Close even a partially completed batch when an unexpected error escapes.
      figma.commitUndo();
    }
    plan.rows = plan.rows.map(row => (Object.assign({}, row, {ids: row.ids.filter(id => !completed.has(id)), newKey: selected.get(row.rowId || row.oldKey) || ''}))).filter(row => row.ids.length);
    const skipped = plan.rows.filter(row => !selected.get(row.rowId || row.oldKey)).reduce((n, row) => n + row.ids.length, 0);
    send('done', { replaced, completedIds:Array.from(completed), skipped, failed: jobs.length - replaced, errors, remainingRows: plan.rows });
  }

  async function activateScenario(id) {
    if (id === 'services') throw new Error('Для сервисов используй эталонный экран из паттерна «Уважаемые экраны».');
    await savePreviewCache(true);
    scenarioPreviewCache.set(scenario, previewCache);
    scenario = id;
    catalog = validateCatalog(scenarios[scenario]);
    previews.clear(); previewCache = {}; previewCacheDirty = 0;
    colorVariables.clear(); invalidate();
    send('catalog', { catalog });
    await restorePreviewCache();
  }

  const handle = async msg => {
    if (!msg || typeof msg.type !== 'string') return;
    if (busy) { send('error', { text: 'Дождитесь завершения текущей операции.' }); return; }
    busy = true;
    send('busy', { value: true, requestType: msg.type });
    try {
      if (msg.type === 'ready') {
        try {
          const saved = isDesktop() ? null : await figma.clientStorage.getAsync('apollo-reglyph-abm-v1-catalog');
          if (saved) {
            // Library classification comes from the maintained bundle, never an old saved catalogue.
            catalog = validateSupportedCatalog(Object.assign({}, saved, {observedIcons: bundled ? bundled.observedIcons || [] : saved.observedIcons || []}));
          }
        } catch (_) { catalog = scenarios[scenario] || bundled || catalog; }
        send('catalog', { catalog:currentCatalog() });
        send('selection', { count: figma.currentPage.selection.length });
        await restorePreviewCache();
      } else if (msg.type === 'reset') {
        invalidate(false);
        send('reset');
      } else if (msg.type === 'selection-decision') {
        const pending = pendingSelection;
        if (!pending || msg.token !== pending.token || pending.plan !== snapshot || pending.pageId !== figma.currentPage.id || pending.scope !== selectionKey() || !['stay','switch'].includes(msg.decision)) throw new Error('Выделение изменилось. Повторите выбор.');
        if (msg.decision === 'switch') {
          invalidate(false);
          send('selection-switch-started');
          await scan();
        } else {
          const nodes = await Promise.all(pending.plan.scope.split('|').map(id => figma.getNodeByIdAsync(id)));
          assertActive();
          if (pendingSelection !== pending || snapshot !== pending.plan || pending.scope !== selectionKey() || pending.pageId !== figma.currentPage.id) return;
          if (nodes.some(node => !node || node.removed) || !rootsAvailable(pending.plan)) {
            invalidate();
            throw new Error('Исходный макет недоступен. Запустите новую проверку.');
          }
          const restore = {sourcePageId:pending.pageId,sourceScope:pending.scope,targetPageId:pending.plan.page.id,targetScope:pageSelectionKey(pending.plan.page),arrived:figma.currentPage.id === pending.plan.page.id,changed:false};
          restoringSelection = restore;
          let reprompt = false;
          try {
            if (pending.plan.page.id !== figma.currentPage.id) await figma.setCurrentPageAsync(pending.plan.page);
            assertActive();
            if (pendingSelection !== pending || snapshot !== pending.plan) return;
            if (restore.changed || figma.currentPage.id !== restore.targetPageId || selectionKey() !== restore.targetScope) reprompt = true;
            else {
              if (nodes.some(node => !node || node.removed) || !rootsAvailable(pending.plan)) throw new Error('Исходный макет недоступен. Запустите новую проверку.');
              inspectionSelection = null;
              restore.targetScope = pending.plan.scope;
              figma.currentPage.selection = nodes;
              pendingSelection = null;
            }
          } catch (error) { invalidate(); throw error; }
          finally { restoringSelection = null; }
          if (reprompt) { promptSelection('changed-during-restore'); return; }
          send('selection-confirmation-dismissed');
          send('selection', {count:figma.currentPage.selection.length});
        }
      } else if (msg.type === 'review') {
        if(typeof msg.runId!=='string'||!/^[a-zA-Z0-9:_-]{1,160}$/.test(msg.runId)||!readReview)throw new Error('Результат ревью недоступен. Повтори проверку в Apollo.');
        const review=await readReview(msg.runId);assertActive();
        if(scenario!=='default')await activateScenario('default');else invalidate(false);
        const scope={page:review.page,roots:review.roots,scope:selectionKey(),servicePattern:review.servicePattern,reviewNodes:[],expectedKeys:new Map()};
        scope.servicePattern = scope.servicePattern || await reviewHasServices(scope);
        for(const candidate of review.candidates){
          const node=await figma.getNodeByIdAsync(candidate.id);assertActive();
          if(!node||node.removed)continue;
          if(node.type!=='INSTANCE'||!containsNode(scope,node))throw new Error('Иконки изменились после ревью. Повтори проверку в Apollo.');
          scope.reviewNodes.push(node);scope.expectedKeys.set(node.id,candidate.key);
        }
        await scan(scope, review.readMain);
      } else if (msg.type === 'scan') {
        if (msg.scenarioId && msg.scenarioId !== 'default') throw new Error('Для сервисов используй эталонный экран из паттерна «Уважаемые экраны».');
        if (msg.confirmationToken !== undefined) throw new Error('Проверяемая область изменилась. Повторите проверку.');
        await scan();
      } else if (msg.type === 'scenario') {
        if (!Object.prototype.hasOwnProperty.call(scenarios, msg.id)) throw new Error('Неизвестный сценарий.');
        await activateScenario(msg.id);
      } else if (msg.type === 'go-to') {
        if (!snapshot || snapshot.revision !== revision || !scopeMatches(snapshot) || ![...snapshot.rows, ...snapshot.observedRows].some(r => r.ids.includes(msg.id))) throw new Error('Проверяемая область изменилась. Повторите проверку.');
        const plan = snapshot, node = await figma.getNodeByIdAsync(msg.id);
        if (!containsNode(plan, node)) throw new Error('Иконка больше не находится в проверенной области.');
        if (snapshot !== plan || !containsNode(plan, node)) throw new Error('Проверяемая область изменилась. Повторите проверку.');
        inspectionSelection = node.id;
        plan.page.selection = [node];
        figma.viewport.scrollAndZoomIntoView([node]);
      } else if (msg.type === 'icon-preview') {
        let node, fallback, preserveColor = false;
        if (msg.key) {
          if (!indexCatalog().targets.has(msg.key)) throw new Error('Неизвестная новая иконка.');
          node = await component(msg.key);preserveColor = scenario === 'services';
        } else {
          if (!snapshot || !scopeMatches(snapshot) || snapshot.revision !== revision) throw new Error('Проверяемая область изменилась. Повторите проверку.');
          const row = [...snapshot.rows, ...snapshot.observedRows].find(row => row.ids.includes(msg.id));
          if (!row) throw new Error('Иконка не входит в проверку.');
          node = await figma.getNodeByIdAsync(msg.id);preserveColor = row.category === 'logo' || row.preserveColor === true;
          if (!containsNode(snapshot, node) || !visibleInLayout(node)) throw new Error('Иконка больше не доступна в проверенной области.');
          if (row.category !== 'protected' && await insideProtectedComponent(node, n => n.getMainComponentAsync())) throw new Error('Иконка находится в исключённом компоненте.');
          fallback = await node.getMainComponentAsync();
          node = iconPreviewNode(node);
        }
        const bytes = await previewBytes(node, 300 / Math.max(node.width, node.height, 1), fallback);
        const image='data:image/png;base64,'+figma.base64Encode(bytes),monochrome=!preserveColor&&isMonochrome(node);
        if(msg.key){previews.set(msg.key,image);previewCache[msg.key]={image,monochrome,time:Date.now()};previewCacheDirty++;}
        send('icon-preview', { token: msg.token, image, monochrome });
      } else if (msg.type === 'preview') {
        send('preview', await targetPreview(msg.key, msg.refresh));
        await savePreviewCache(msg.flush === true);
      } else if (msg.type === 'flush-previews') {
        await savePreviewCache(true);
      } else if (msg.type === 'clear-preview-cache') {
        scenarioPreviewCache.delete(scenario);previews.clear(); previewCache = {}; previewCacheDirty = 1;
        await savePreviewCache(true);
        send('preview-cache-reset');
      } else if (msg.type === 'undo') {
        assertActive();
        figma.triggerUndo();
        components.clear(); colorVariables.clear(); localComponentPage = null;
        invalidate();
        onMutation();
        send('undo-complete');
      } else if (msg.type === 'replace') {
        await replace(msg.choices);
      }
    } catch (error) {
      if (msg.type === 'icon-preview') send('icon-preview-error', { token: msg.token, text: message(error) });
      else if (msg.type === 'preview'){components.delete(msg.key);send('preview-error', { key: msg.key, text: message(error) });}
      else send('error', { text: message(error), requestType: msg.type, code: error.code });
    } finally { busy = false; send('busy', { value: false, requestType: msg.type }); }
  };
  return {handle, invalidate, selectionChanged, busy: () => busy};
}
module.exports = {createReglyphEngine, validateCatalog, paintSignature, colorRecords, colorTransferPlan, isMonochrome, currencyArtwork};
