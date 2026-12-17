const RULE_METADATA_KEYS = new Set(['ruleId', 'severity', 'appliesTo', 'checkType', 'autofix']);

function trimBlankLines(lines) {
  let start = 0, end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end);
}

function extractFrontmatter(markdown) {
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return { body: lines, values: Object.create(null) };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) return { body: lines, values: Object.create(null) };
  const values = Object.create(null);
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return { body: lines.slice(end + 1), values };
}

function safeHttpHref(value) {
  if (!value || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function readFence(line) {
  const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
  return match ? { marker: match[1][0], length: match[1].length, rest: match[2] } : null;
}

function nextFence(active, fence) {
  if (!fence) return active;
  if (!active) return { marker: fence.marker, length: fence.length };
  if (fence.marker === active.marker && fence.length >= active.length && !fence.rest.trim()) return null;
  return active;
}

function removeMachineSection(lines) {
  const result = [];
  let activeFence = null, removedDepth = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index], fence = readFence(line);
    if (fence) {
      activeFence = nextFence(activeFence, fence);
      if (!removedDepth) result.push(line);
      continue;
    }
    if (activeFence) {
      if (!removedDepth) result.push(line);
      continue;
    }
    const heading = line.trim().match(/^(#{1,6})\s+(.+)$/);
    if (!removedDepth && heading && /^(?:Section\s+\d+:\s*)?Машинная обработка\s*$/i.test(heading[2])) {
      removedDepth = heading[1].length;
      continue;
    }
    if (removedDepth) {
      if (!heading || heading[1].length > removedDepth) continue;
      removedDepth = 0;
    }
    result.push(line);
  }
  return result;
}

function removeRuleMetadata(lines) {
  const result = [], headingTitles = Object.create(null);
  let activeFence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index], fence = readFence(line);
    if (fence) {
      activeFence = nextFence(activeFence, fence);
      result.push(line);
      continue;
    }
    const heading = !activeFence && line.match(/^###\s+(Rule\s+\d+:\s*.+)$/);
    result.push(line);
    if (!heading) continue;

    let cursor = index + 1;
    while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
    const metadata = Object.create(null);
    while (cursor < lines.length) {
      const entry = lines[cursor].match(/^\s*-\s*([A-Za-z][\w-]*):\s*(.*)$/);
      if (!entry || !RULE_METADATA_KEYS.has(entry[1])) break;
      metadata[entry[1]] = entry[2].trim();
      cursor += 1;
    }
    if (!metadata.ruleId) continue;
    headingTitles[heading[1]] = `RuleID: ${metadata.ruleId}`;
    while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
    result.push('');
    index = cursor - 1;
  }
  return { lines: result, headingTitles };
}

function shiftPatternHeadingDepth(lines) {
  const result = [];
  let activeFence = null;
  for (const line of lines) {
    const fence = readFence(line);
    if (fence) {
      activeFence = nextFence(activeFence, fence);
      result.push(line);
      continue;
    }
    if (activeFence) {
      result.push(line);
      continue;
    }
    const heading = line.match(/^(\s*)(#{2,6})(\s+.*)$/);
    result.push(heading ? `${heading[1]}${'#'.repeat(heading[2].length - 1)}${heading[3]}` : line);
  }
  return result;
}

export function prepareAskSourcePresentation(markdown) {
  const frontmatter = extractFrontmatter(String(markdown || ''));
  const lines = trimBlankLines(frontmatter.body);
  const firstContent = lines.findIndex(line => line.trim());
  const pattern = firstContent >= 0 && /^#\s+Pattern:\s*.+$/i.test(lines[firstContent].trim());
  if (!pattern) return { markdown: lines.join('\n'), metadata: null, headingTitles: Object.create(null) };

  const firstSection = lines.findIndex((line, index) => index > firstContent && /^##\s+/.test(line.trim()));
  const passport = Object.create(null);
  const passportEnd = firstSection < 0 ? lines.length : firstSection;
  for (const line of lines.slice(firstContent + 1, passportEnd)) {
    const entry = line.match(/^\s*-\s*([A-Za-z][\w-]*):\s*(.*)$/);
    if (entry) passport[entry[1]] = entry[2].trim();
  }

  const body = firstSection < 0 ? [] : removeMachineSection(lines.slice(firstSection));
  const rules = removeRuleMetadata(body);
  return {
    markdown: trimBlankLines(shiftPatternHeadingDepth(rules.lines)).join('\n'),
    headingTitles: rules.headingTitles,
    metadata: {
      figmaHref: safeHttpHref(passport.figmaLink),
      platforms: passport.platforms || null,
      updatedAt: passport.updatedAt || null,
      lastReviewed: frontmatter.values.lastReviewed || null,
    },
  };
}
