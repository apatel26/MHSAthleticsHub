import type { SessionGroup } from '@/lib/session-summary';

// Coach presets ("Coaches on Site"): a saved set of groups and the coaches in charge of each, with a name, so the same
// line-up can be put on any workout in one tap. Pure rules only (no network, no database), so they are easy to test and
// can be used in the browser as well as on the server.

export const MAX_GROUP_PRESETS = 50;

export interface GroupPreset {
  id: string;
  name: string;
  groups: SessionGroup[];
  createdAt: string;
  updatedAt: string;
}

/** Spaces squeezed together and trimmed, so "Football  A " and "football a" are the same name. */
export const collapseName = (s: string): string => s.replace(/\s+/g, ' ').trim();

export const sameName = (a: string, b: string): boolean => collapseName(a).toLowerCase() === collapseName(b).toLowerCase();

/** The preset with this name (ignoring capitals and extra spaces), other than `exceptId`. */
export function findByName(list: GroupPreset[], name: string, exceptId?: string): GroupPreset | undefined {
  return list.find(p => p.id !== exceptId && sameName(p.name, name));
}

/** A to Z, ignoring capitals. */
export function sortGroupPresets(list: GroupPreset[]): GroupPreset[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** Why these groups cannot be saved (on a workout or as a preset), or null when they are fine. The server enforces the same rules. */
export function groupsProblem(groups: SessionGroup[]): string | null {
  if (groups.some(g => !g.name.trim())) return 'Give each group a name, or remove it.';
  if (new Set(groups.map(g => g.name.trim().toLowerCase())).size !== groups.length) return 'Give each group a different name.';
  return null;
}

/** How many different coaches are in charge of at least one of these groups. */
export function countCoaches(groups: SessionGroup[]): number {
  return new Set(groups.flatMap(g => g.coachIds)).size;
}

/** "2 groups · 3 coaches" */
export function describeGroups(groups: SessionGroup[]): string {
  const g = groups.length;
  const c = countCoaches(groups);
  return `${g} group${g === 1 ? '' : 's'} · ${c} coach${c === 1 ? '' : 'es'}`;
}

/**
 * Fresh copies of a preset's groups to put on a workout. Each group gets a new id (a workout's groups must not share ids with
 * anything else), and coaches who are no longer active are left out; `dropped` says how many places that happened.
 */
export function groupsFromPreset(preset: GroupPreset, activeIds: ReadonlySet<string>, newId: () => string): { groups: SessionGroup[]; dropped: number } {
  let dropped = 0;
  const groups = preset.groups.map(g => {
    const coachIds = g.coachIds.filter(id => {
      if (activeIds.has(id)) return true;
      dropped += 1;
      return false;
    });
    return { id: newId(), name: g.name, coachIds };
  });
  return { groups, dropped };
}
