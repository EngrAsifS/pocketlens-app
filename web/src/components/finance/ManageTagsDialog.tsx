// Create / rename / restyle / delete tags. Rename saves on blur or Enter; the swatch opens
// a style picker (24-color palette, custom color, optional icon). Deleting a tag cascades
// its transaction_tags rows.
// Terracotta/sage recipe.

import { useState } from 'react'
import { Ban, Check, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDeleteTag, useTags, useUpsertTag } from '@/data/hooks'
import { TAG_PALETTE, nextTagColor } from '@/lib/tagColors'
import { IconPicker } from './IconPicker'
import { TagGlyph } from './TagChip'
import type { Tag } from '@/types/domain'

const inputClass =
  'min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary'

export function ManageTagsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const { data: tags = [] } = useTags()
  const upsert = useUpsertTag()
  const del = useDeleteTag()
  const [newName, setNewName] = useState('')

  function rename(tag: Tag, name: string) {
    const trimmed = name.trim()
    if (!trimmed || trimmed === tag.name) return
    upsert.mutate({ id: tag.id, name: trimmed, color: tag.color })
  }

  function restyle(tag: Tag, patch: { color?: string; icon?: string | null }) {
    // Only send `icon` when it changes, so color edits keep working even before the
    // tag-icons migration is applied.
    upsert.mutate({
      id: tag.id,
      name: tag.name,
      color: patch.color ?? tag.color,
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
    })
  }

  function addTag() {
    const name = newName.trim()
    if (!name) return
    upsert.mutate({ name, color: nextTagColor(tags.length) })
    setNewName('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-0 bg-card shadow-card-hover">
        <DialogHeader>
          <DialogTitle className="text-xl font-medium leading-7 text-foreground">
            Manage tags
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          {tags.length === 0 && (
            <p className="px-1 text-sm text-muted-foreground">No tags yet.</p>
          )}
          {tags.map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded-lg p-1">
              <TagStylePicker tag={t} onChange={(patch) => restyle(t, patch)} />
              <input
                defaultValue={t.name}
                aria-label={`Rename ${t.name}`}
                onBlur={(e) => rename(t, e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => del.mutate(t.id)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-error-container hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transition-none"
                aria-label={`Delete ${t.name}`}
              >
                <Trash2 aria-hidden className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addTag()}
              placeholder="New tag…"
              aria-label="New tag name"
              className={inputClass}
            />
            <Button
              type="button"
              variant="pill"
              size="pill"
              onClick={addTag}
              disabled={!newName.trim()}
              className="gap-1"
            >
              <Plus aria-hidden className="h-4 w-4" /> Add
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Swatch button that opens the tag's style picker: palette, custom color, and icon. */
function TagStylePicker({
  tag,
  onChange,
}: {
  tag: Tag
  onChange: (patch: { color?: string; icon?: string | null }) => void
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transition-none"
          style={{ backgroundColor: `${tag.color}26`, color: tag.color }}
          aria-label={`Change color and icon of ${tag.name}`}
        >
          {tag.icon ? (
            <TagGlyph tag={tag} className="h-4 w-4" />
          ) : (
            <span aria-hidden className="h-5 w-5 rounded-full" style={{ backgroundColor: tag.color }} />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-3" align="start">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Color</p>
          <div className="grid grid-cols-8 gap-1.5">
            {TAG_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onChange({ color: c })}
                aria-label={`Color ${c}`}
                aria-pressed={tag.color.toLowerCase() === c.toLowerCase()}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-outline-variant/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                style={{ backgroundColor: c }}
              >
                {tag.color.toLowerCase() === c.toLowerCase() && <Check aria-hidden className="h-3.5 w-3.5 text-white" />}
              </button>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            Custom
            <input
              type="color"
              value={tag.color}
              onChange={(e) => onChange({ color: e.target.value.toUpperCase() })}
              className="h-7 w-10 cursor-pointer rounded border border-border bg-card"
              aria-label="Custom color"
            />
          </label>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Icon</p>
            {tag.icon && (
              <button
                type="button"
                onClick={() => onChange({ icon: null })}
                className="flex items-center gap-1 text-xs font-medium text-primary hover:opacity-80"
              >
                <Ban aria-hidden className="h-3 w-3" /> No icon
              </button>
            )}
          </div>
          <IconPicker value={tag.icon} color={tag.color} onSelect={(icon) => onChange({ icon })} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
