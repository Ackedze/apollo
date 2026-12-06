'use strict';
const {hasIconSize} = require('./catalog');

const familyKey = main => main?.parent?.type === 'COMPONENT_SET' ? main.parent.key : null;
let indexedRules;

function desktopRules() {
  if (!indexedRules) {
    const {version, components: profiles} = require('./desktop-rules.json');
    if (version !== 1 || !Array.isArray(profiles)) throw new Error('Неподдерживаемый формат правил ReGlyph для Desktop.');
    const slotsByName = new Map(profiles.map(({name, slots}) => [name, slots]));
    const components = profiles.map(profile => {
      const slots = profile.slots ?? slotsByName.get(profile.slotsFrom);
      if (!Array.isArray(slots)) throw new Error('Нет правил слотов ReGlyph для ' + profile.name + '.');
      return Object.assign({}, profile, {slots});
    });
    const swapProperties = new Set(components.flatMap(component => component.slots.flatMap(slot =>
      slot.swapProperties || slot.rules.map(rule => rule.swapProperty))));
    indexedRules = {components, swapProperties};
  }
  return indexedRules;
}

function instanceAncestor(node) {
  for (let parent = node.parent; parent && parent.type !== 'PAGE' && parent.type !== 'DOCUMENT'; parent = parent.parent) {
    if (parent.type === 'INSTANCE') return parent;
  }
  return null;
}

async function excludedByAncestor(owner, node, exclusions, mainOf) {
  const parent = instanceAncestor(owner);
  if (!parent) return false;
  const parentKey = (await mainOf(parent))?.key;
  const swapProperty = node.componentPropertyReferences?.mainComponent;
  const applicable = exclusions.filter(rule => rule.ownerParentComponentKey === parentKey &&
    (!rule.swapProperty || rule.swapProperty === swapProperty));
  if (!applicable.length) return false;
  const sourceKey = applicable.some(rule => rule.sourceIconsByVisibilityProperty) ? (await mainOf(node))?.key : null;
  const visibilityProperty = owner.componentPropertyReferences?.visible;
  for (let ancestor = instanceAncestor(parent); ancestor; ancestor = instanceAncestor(ancestor)) {
    const matching = applicable.filter(rule => rule.variants.includes(ancestor.variantProperties?.[rule.variantProperty]) &&
      (!rule.sourceIconsByVisibilityProperty || (sourceKey &&
        rule.sourceIconsByVisibilityProperty[visibilityProperty] === sourceKey)));
    if (matching.length) {
      const ancestorKey = familyKey(await mainOf(ancestor));
      if (matching.some(rule => rule.componentSetKey === ancestorKey)) return true;
    }
  }
  return false;
}

async function desktopIconSlot(node, mainOf) {
  const {components, swapProperties} = desktopRules();
  const property = node.componentPropertyReferences?.mainComponent;
  if (!swapProperties.has(property)) return null;
  const slot = instanceAncestor(node);
  const props = slot?.componentProperties;
  if (props?.[property]?.type !== 'INSTANCE_SWAP') return null;
  const slotMain = await mainOf(slot);
  const slotFamily = familyKey(slotMain);
  const directComponent = components.find(entry => entry.componentSetKeys.includes(slotFamily));
  const directSlot = directComponent?.slots.find(entry => entry.direct &&
    (!entry.componentSetKey || entry.componentSetKey === slotFamily) && entry.swapProperties?.includes(property));
  const owner = directSlot ? slot : instanceAncestor(slot);
  if (!owner) return null;
  const ownerMain = directSlot ? slotMain : await mainOf(owner);
  const ownerFamily = familyKey(ownerMain);
  const component = directSlot ? directComponent : components.find(entry =>
    entry.componentSetKeys.includes(ownerFamily) || entry.componentKeys?.includes(ownerMain?.key));
  const definition = directSlot ?? component?.slots.find(entry => !entry.direct && entry.componentSetKey === slotFamily);
  if (!definition || (definition.type && props.Type?.value !== definition.type) ||
    (definition.swapProperties && !definition.swapProperties.includes(property))) return null;

  const {variantProperty} = definition;
  const sourceVariant = props[variantProperty]?.value;
  const rules = definition.rules.filter(rule => {
    const matchesVariant = rule.variants ? rule.variants.includes(sourceVariant) : Number(sourceVariant) > rule.variantGreaterThan;
    return matchesVariant && (!rule.swapProperty || rule.swapProperty === property) &&
      (!rule.ownerSizes || rule.ownerSizes.includes(owner.componentProperties?.Size?.value)) &&
      (rule.slotSize === undefined || hasIconSize(slot, rule.slotSize));
  });
  if (rules.length !== 1) return null;
  const [rule] = rules;
  if (rule.sourceSize !== undefined && !hasIconSize(await mainOf(node), rule.sourceSize)) return null;
  if (component.excludedAncestors && await excludedByAncestor(owner, node, component.excludedAncestors, mainOf)) return null;
  const targetVariant = rule.targetVariant ?? sourceVariant;
  if (rule.requireTargetVariantOption &&
    !slotMain.parent.componentPropertyDefinitions?.[variantProperty]?.variantOptions?.includes(targetVariant)) return null;
  const result = {id:slot.id, ownerId:owner.id, property, component:component.name, variantProperty, sourceVariant,
    targetVariant, targetProperty:rule.targetProperty ?? property, targetSize:rule.targetSize};
  if (component.targetStyle !== undefined) result.targetStyle = component.targetStyle;
  if (component.targetColor !== undefined) result.targetColor = component.targetColor;
  return result;
}

function desktopTarget(mapped, icons, slot) {
  if (!mapped?.familyId) return '';
  const style = slot.targetStyle ?? mapped.properties?.Style;
  const color = slot.targetColor ?? mapped.properties?.Color;
  const choices = icons.filter(icon => icon.familyId === mapped.familyId && hasIconSize(icon, slot.targetSize) &&
    icon.properties?.Style === style && icon.properties?.Color === color);
  return choices.length === 1 ? choices[0].key : '';
}

module.exports = { desktopIconSlot, desktopTarget };
