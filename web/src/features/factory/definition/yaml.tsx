import { useEffect, useId, useRef, useState } from "react"
import { DownloadIcon, UploadIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Code } from "@/features/factory/definition/shared"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { ACTION } from "@/features/factory/settings"

/** The whole definition as one YAML file, for editing it as text or pasting one in. */
export function Yaml({ onSave }: { onSave: (text: string) => Promise<boolean> }) {
  const id = useId()
  const [saved, setSaved] = useState<string>()
  const [text, setText] = useState("")
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  // The name of a file that was just read into the editor and is not saved yet.
  const [imported, setImported] = useState<string>()
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    api.factoryYaml().then(
      ({ text }) => (setSaved(text), setText(text)),
      cause => setError((cause as Error).message),
    )
  }, [])
  if (saved === undefined)
    return error ? (
      <p role="alert" className="text-xs text-destructive">
        {error}
      </p>
    ) : null
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/yaml" }))
    const link = document.createElement("a")
    link.href = url
    link.download = "factory.yaml"
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm">
        {t("definition.yaml.label")}
      </span>
      <Code language="yaml" value={text} onChange={setText} aria-labelledby={id} aria-describedby={`${id}-help`} className="max-h-[32rem] min-h-64" />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("definition.yaml.help")}
      </p>
      {/* The file's ways in and out on the left; the edit kept or dropped on the right, its button in the column the other tabs' buttons stand in. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* The file lands in the editor, to be looked over and saved like any other edit. */}
        <input
          ref={picker}
          type="file"
          accept=".yaml,.yml,application/yaml,text/yaml"
          hidden
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (!file) return
            void file.text().then(content => (setText(content), setImported(file.name)))
          }}
        />
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => picker.current?.click()} className="h-8">
          <UploadIcon /> {t("definition.yaml.import")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={exportFile} className="h-8">
          <DownloadIcon /> {t("definition.yaml.export")}
        </Button>
        <span className="ml-auto flex items-center gap-2">
          {text !== saved && (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => (setText(saved), setImported(undefined))} className="h-8">
              {t("definition.yaml.discard")}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy || text === saved}
            onClick={() => {
              setBusy(true)
              // Saved, this text is what the editor compares with from now on: it may differ from the settings only
              // in what they do not show (a comment, a repository's own stages), and would else still read as unsaved.
              void onSave(text)
                .then(ok => ok && (setSaved(text), setImported(undefined)))
                .finally(() => setBusy(false))
            }}
            className={ACTION}
          >
            {busy ? t("definition.yaml.saving") : t("definition.yaml.save")}
          </Button>
        </span>
      </div>
      {imported && text !== saved && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("definition.yaml.imported", { file: imported })}
        </p>
      )}
    </div>
  )
}
