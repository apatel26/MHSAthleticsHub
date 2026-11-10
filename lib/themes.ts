export interface Theme {
  id: string;
  name: string;
  type: 'dark' | 'light';
  accent: string;
}

// The CSS for each theme lives in app/globals.css under [data-theme="<id>"].
export const THEMES: Theme[] = [
  { id: 'jacket-gold', name: 'Jacket Gold', type: 'dark', accent: '#C5B358' },
  { id: 'yellow-jacket', name: 'Yellow Jacket', type: 'dark', accent: '#FFD21F' },
  { id: 'midnight', name: 'Midnight', type: 'dark', accent: '#4F8CFF' },
  { id: 'forest', name: 'Forest', type: 'dark', accent: '#7BD34F' },
  { id: 'crimson', name: 'Crimson', type: 'dark', accent: '#F0545E' },
  { id: 'cloud', name: 'Cloud', type: 'light', accent: '#5B5BD6' },
];

export const DEFAULT_THEME = 'jacket-gold';
export const THEME_IDS = THEMES.map(t => t.id) as [string, ...string[]];

export function isThemeId(id: unknown): id is string {
  return typeof id === 'string' && THEMES.some(t => t.id === id);
}
