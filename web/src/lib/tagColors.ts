// Palette for tags. New tags take the next color in order; Manage Tags lets you pick any
// swatch here or a custom color. Grouped warm → cool → neutral so the picker grid reads
// as a spectrum.
export const TAG_PALETTE = [
  '#FF3B30', '#FF2D55', '#E91E63', '#FF6B6B', '#FF9500', '#F97316',
  '#FFCC00', '#EAB308', '#A3E635', '#34C759', '#10B981', '#059669',
  '#00C7BE', '#06B6D4', '#32ADE6', '#007AFF', '#2563EB', '#5856D6',
  '#7C3AED', '#AF52DE', '#D946EF', '#A2845E', '#64748B', '#8E8E93',
]

/** Spread new tags across the spectrum instead of walking neighbouring shades: step by
 *  a stride coprime with the palette length so consecutive tags look distinct. */
export function nextTagColor(index: number): string {
  return TAG_PALETTE[(index * 7) % TAG_PALETTE.length]
}
