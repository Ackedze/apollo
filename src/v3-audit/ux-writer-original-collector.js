// Generated from the pinned original scripts/collect_texts.js.
'use strict';

async function collectTexts(figma, scopeNodeIds) {
// Сбор текстов выбранных экранов для ux-writer.
// Выполняется через Figma:use_figma (Plugin API). ТОЛЬКО ЧТЕНИЕ:
// никаких изменений узлов, никакого figma.currentPage =, никаких create/remove.
//
// Перед запуском подставь id экранов в SCREEN_IDS.
// Если ответ обрезается по лимиту — раздели экраны на 2–3 вызова.

const SCREEN_IDS = scopeNodeIds; // id фреймов-экранов, которые выбрал дизайнер
const OVERLAY_RX = /overlay|scrim|затемнен|оверлей/i;

// Слой видим, только если видимы он и все его родители до экрана включительно
function isVisible(node, screen) {
  let p = node;
  while (p) {
    if (p.visible === false) return false;
    if (p.id === screen.id) return true;
    p = p.parent;
  }
  return true;
}

// Итоговая прозрачность: произведение opacity слоя и всех родителей до экрана
function effectiveOpacity(node, screen) {
  let o = 1, p = node;
  while (p) {
    if (typeof p.opacity === "number") o *= p.opacity;
    if (p.id === screen.id) break;
    p = p.parent;
  }
  return Math.round(o * 100) / 100;
}

// Ближайший инстанс-родитель и имя его компонента в библиотеке
async function nearestComponent(node, screen) {
  let p = node.parent;
  while (p && p.id !== screen.id) {
    if (p.type === "INSTANCE") {
      let main = null;
      try { main = await p.getMainComponentAsync(); } catch (e) {}
      const set = main && main.parent && main.parent.type === "COMPONENT_SET" ? main.parent.name : null;
      return { instance: p.name, main: set || (main ? main.name : null) };
    }
    p = p.parent;
  }
  return { instance: null, main: null };
}

const screens = [];
for (const id of SCREEN_IDS) {
  const screen = await figma.getNodeByIdAsync(id);
  if (!screen) { screens.push({ id, error: "not found" }); continue; }
  const texts = [];
  for (const t of screen.findAll(n => n.type === "TEXT")) {
    if (!isVisible(t, screen)) continue;               // скрытых слоёв не существует
    const comp = await nearestComponent(t, screen);
    texts.push({
      node: t.id,
      layer: t.name,
      text: t.characters,                               // дословно, без обрезки
      component: comp.main || comp.instance,
      instance: comp.instance,
      opacity: effectiveOpacity(t, screen),
      y: Math.round(t.absoluteTransform[1][2] - screen.absoluteTransform[1][2]),
      x: Math.round(t.absoluteTransform[0][2] - screen.absoluteTransform[0][2])
    });
  }
  texts.sort((a, b) => a.y - b.y || a.x - b.x);         // порядок чтения
  const overlay = screen.findAll(n => OVERLAY_RX.test(n.name) && isVisible(n, screen)).length > 0;
  screens.push({ id, name: screen.name, width: Math.round(screen.width), overlay, texts });
}
return JSON.stringify({ screens });
}

module.exports = { collectTexts, sourceSha256: "9d85c7a347477cb9d7edf7642291301b1301922251b5cc4e0d1ddfed8ce9b4f0" };
