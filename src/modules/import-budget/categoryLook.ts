/**
 * How a category looks: its icon (an emoji) and color. Both are optional on the saved category:
 * no icon set means the starter icon below, an empty icon means none, and no color means the
 * charts pick one by position as before. Saved on the category itself, so they sync between devices.
 */
import type { Category } from '../../lib/types';

/** Starter icons for the starter categories. */
export const DEFAULT_ICONS: Record<string, string> = {
  'cat-loans': '🏦',
  'cat-insurance': '🛡️',
  'cat-phone-internet': '📱',
  'cat-rent': '🏠',
  'cat-subscriptions': '🔁',
  'cat-utilities': '💡',
  'cat-card-payment': '💳',
  'cat-transfer': '🔄',
  'cat-interest': '📈',
  'cat-fees': '🧾',
  'cat-dining': '🍽️',
  'cat-groceries': '🛒',
  'cat-shopping': '🛍️',
  'cat-travel': '✈️',
  'cat-transport': '⛽',
  'cat-gifts': '🎁',
  'cat-health': '💪',
  'cat-entertainment': '🎬',
  'cat-other': '📦',
  'cat-income': '💰',
};

/** Icons offered in the picker. The user can also type any emoji. */
export const ICON_CHOICES = [
  '🏠', '🏦', '🛡️', '📱', '💡', '🔁', '💳', '🔄', '📈', '🧾', '🍽️', '☕', '🍺', '🛒', '🛍️', '👕',
  '✈️', '🏨', '⛽', '🚗', '🚌', '🎁', '💝', '💪', '💊', '🩺', '🎬', '🎮', '🎵', '📚', '🎓', '👶',
  '🐶', '💇', '🔧', '🏋️', '⚽', '🌴', '💻', '📦', '💰', '💼', '🧹', '🌱', '⭐', '❤️',
];

/**
 * Category colors. Mid-tone, so each reads on both the dark and the light theme (3:1 against the
 * card in both), and the first six are the chart palette, which is checked for color-blind separation.
 */
export const CATEGORY_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#8b5cf6', '#e5484d', '#0891b2', '#64748b'];

/** The icon to show, or '' for none. */
export function categoryIcon(c: Pick<Category, 'id' | 'icon'>): string {
  return c.icon ?? DEFAULT_ICONS[c.id] ?? '';
}

/** "🛒 Groceries", or just the name when the category has no icon. Never doubles an icon already in front. */
export function categoryLabel(c: Pick<Category, 'id' | 'name' | 'icon'>): string {
  const icon = categoryIcon(c);
  return icon && !c.name.startsWith(icon) ? `${icon} ${c.name}` : c.name;
}

/** The same categories with the icon in front of each name, for screens that only show names. */
export function withIcons<C extends Category>(list: C[]): C[] {
  return list.map((c) => ({ ...c, name: categoryLabel(c) }));
}

/** Category id -> the color the user picked (categories without one are left out). */
export function categoryColors(list: Pick<Category, 'id' | 'color'>[]): Map<string, string> {
  return new Map(list.filter((c) => c.color && isColor(c.color)).map((c) => [c.id, c.color!]));
}

/** Only plain #rrggbb colors are used, since the value goes into a style. */
export function isColor(v: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(v);
}

/** Keeps the first emoji or up to 2 characters of what was typed, so an icon stays an icon. */
export function cleanIcon(v: string): string {
  const s = v.trim();
  if (!s) return '';
  if (typeof Intl.Segmenter === 'function') {
    const first = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].slice(0, 2).map((x) => x.segment);
    return /\p{Extended_Pictographic}/u.test(first[0] ?? '') ? first[0]! : first.join('');
  }
  return [...s].slice(0, 2).join('');
}
