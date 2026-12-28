import type { LibraryComponent } from '../reference/libraryTypes';
import type { AuditChannel } from '../services/channelAudit';

export type ForcedAuditCategory = 'technical' | 'deprecated';

function normalizeLibraryName(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const corpHelpersName = normalizeLibraryName('Web :: Corp Helpers');

// Athena stores the same source as "Web :: Core Helpers" for components
// and "❌ Web :: Core Helpers" for styles. Never match a layer or style label.
const coreHelpersName = normalizeLibraryName('Web :: Core Helpers');
export function isCoreHelpersLibrary(name: string | null | undefined): boolean {
  return normalizeLibraryName(name) === coreHelpersName;
}

export function isCoreHelpersCatalog(meta?: {library?: string; fileName?: string}): boolean {
  if (meta?.library) return isCoreHelpersLibrary(meta.library);
  const file = meta?.fileName?.replace(/^(styles|tokens)\//, '').replace(/\.json$/, '');
  return isCoreHelpersLibrary(file?.replace(' _ ', ' :: '));
}

export function getForcedAuditCategory(
  component: LibraryComponent | null | undefined,
): ForcedAuditCategory | null {
  const libraryName = normalizeLibraryName(component?.source);

  if (libraryName === corpHelpersName) {
    return 'technical';
  }

  return null;
}

export function getForcedAuditCategoryReason(
  category: ForcedAuditCategory,
  component: LibraryComponent | null | undefined,
): string {
  const libraryName = normalizeLibraryName(component?.source) || 'Unknown library';

  switch (category) {
    case 'technical':
      return `library ${libraryName} is audited as technical helper content`;
    case 'deprecated':
      return `library ${libraryName} is audited as deprecated source content`;
    default:
      return `library ${libraryName} uses a forced audit category`;
  }
}

export function supportsThemizationForChannel(channel: AuditChannel): boolean {
  return channel === 'Desktop' || channel === 'MobileWeb';
}

export function getHiddenTabsForChannel(channel: AuditChannel): string[] {
  return supportsThemizationForChannel(channel) ? [] : ['themization'];
}
