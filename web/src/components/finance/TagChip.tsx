// Small tag pill: tinted background in the tag color, a colored dot or the tag's own icon,
// and the name. Optional onRemove shows an ✕.

import { createElement } from 'react'
import { X } from 'lucide-react'
import { iconForSymbol } from '@/lib/iconMap'
import type { Tag } from '@/types/domain'

/** The tag's icon, or a solid color dot when it has none. */
export function TagGlyph({ tag, className = 'h-3 w-3' }: { tag: Pick<Tag, 'color' | 'icon'>; className?: string }) {
  if (tag.icon) {
    // createElement: the icon comes from a static lookup table, not a component made here.
    return createElement(iconForSymbol(tag.icon), { 'aria-hidden': true, className: `shrink-0 ${className}` })
  }
  return <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
}

export function TagChip({ tag, onRemove }: { tag: Tag; onRemove?: () => void }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
      style={{ backgroundColor: `${tag.color}1f`, color: tag.color, borderColor: `${tag.color}55` }}
    >
      <TagGlyph tag={tag} />
      {tag.name}
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="-mr-0.5 rounded-full hover:opacity-70"
          aria-label={`Remove ${tag.name}`}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  )
}
