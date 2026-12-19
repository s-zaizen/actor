import { useRef, useState } from "react"
import { PaperclipIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"
import { t } from "@/i18n"
import { size } from "@/lib/format"

/**
 * Files the operator hands a task, with its request or with what is written to it later: picked, dropped (a
 * folder with its layout) or pasted into the box, and listed in it until they are sent.
 */

/** A file to hand over, and the path it keeps there: a dropped folder keeps its layout. */
export interface Attached {
  file: File
  path: string
}

/** Everything in what was dropped: the files themselves, and the files of any folder among them. */
async function droppedFiles(transfer: DataTransfer): Promise<Attached[]> {
  const entries = [...transfer.items].map(item => item.webkitGetAsEntry?.()).filter(entry => entry != null)
  if (entries.length === 0) return [...transfer.files].map(file => ({ file, path: file.name }))
  const found: Attached[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      found.push({ file, path: entry.fullPath.replace(/^\//, "") })
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      // A reader hands a folder over in batches, and an empty batch ends it.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (batch.length === 0) break
        for (const child of batch) await walk(child)
      }
    }
  }
  for (const entry of entries) await walk(entry)
  return found
}

/**
 * The files of one box, and what the box needs to take them: `drop` for the element files are dropped on, `paste`
 * for its text field, `dragging` while files are over it, and `picker` with `pick` for the button that opens a dialog.
 */
export function useAttachments() {
  const [files, setFiles] = useState<Attached[]>([])
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // A file added again under the same path replaces the earlier one.
  const attach = (added: Attached[]) => setFiles(current => [...current.filter(entry => !added.some(other => other.path === entry.path)), ...added])
  const drop = {
    onDragOver: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: React.DragEvent) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDragging(false),
    onDrop: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      setDragging(false)
      void droppedFiles(event.dataTransfer).then(attach, cause => toast.error((cause as Error).message))
    },
  }
  const paste = (event: React.ClipboardEvent) => {
    // A pasted screenshot or file becomes an attachment; pasted text stays text.
    const pasted = [...event.clipboardData.files]
    if (pasted.length === 0) return
    event.preventDefault()
    // A browser names every pasted screenshot the same: one more gets a name of its own, where a file picked again replaces itself.
    const taken = new Set(files.map(entry => entry.path))
    const free = (name: string) => {
      let path = name
      for (let count = 2; taken.has(path); count++) path = name.replace(/(\.[^./]*)?$/, `-${count}$1`)
      taken.add(path)
      return path
    }
    attach(pasted.map(file => ({ file, path: free(file.name) })))
  }
  const picker = (
    <input
      ref={input}
      type="file"
      multiple
      hidden
      onChange={event => {
        attach([...(event.target.files ?? [])].map(file => ({ file, path: file.name })))
        event.target.value = ""
      }}
    />
  )
  return {
    files,
    dragging,
    drop,
    paste,
    picker,
    pick: () => input.current?.click(),
    detach: (entry: Attached) => setFiles(current => current.filter(other => other !== entry)),
    clear: () => setFiles([]),
  }
}

/** The files a box holds, each with a button that takes it out again. */
export function AttachmentList({ files, onDetach }: { files: Attached[]; onDetach: (entry: Attached) => void }) {
  if (files.length === 0) return null
  return (
    <InputGroupAddon align="block-end" className="flex-wrap gap-1.5 px-3 pb-0">
      <ul aria-label={t("shell.composer.attachments")} className="flex min-w-0 flex-wrap gap-1.5">
        {files.map(entry => (
          <li key={entry.path} className="flex max-w-full items-center gap-1.5 border py-0.5 pr-0.5 pl-2 font-mono text-xs text-foreground">
            <span className="truncate">{entry.path}</span>
            <span className="shrink-0 text-muted-foreground">{size(entry.file.size)}</span>
            <button
              type="button"
              aria-label={t("shell.composer.detach", { path: entry.path })}
              onClick={() => onDetach(entry)}
              className="grid size-5 shrink-0 cursor-pointer place-items-center text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </li>
        ))}
      </ul>
    </InputGroupAddon>
  )
}

/** The button that opens the dialog to pick files; its word shows where `wide` (a class that shows it) says there is room. */
export function AttachButton({ onClick, wide }: { onClick: () => void; wide?: string }) {
  return (
    <InputGroupButton variant="outline" size="sm" aria-label={t("shell.composer.attachFile")} onClick={onClick}>
      <PaperclipIcon /> {wide && <span className={`hidden ${wide}`}>{t("shell.composer.attach")}</span>}
    </InputGroupButton>
  )
}
