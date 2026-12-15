import { useEffect, useRef } from "react"
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { json } from "@codemirror/lang-json"
import { yaml } from "@codemirror/lang-yaml"
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view"
import { classHighlighter } from "@lezer/highlight"
import { cn } from "cn"

// `text` is lines of anything: commands, folders, NAME=value. Numbered like code, coloured as none.
const languages = { json, yaml, text: undefined }

// The colors come from the page's own tokens, so the editor follows the light and dark themes.
// Syntax colors are in index.css, on the classes `classHighlighter` gives each token.
const theme = EditorView.theme({
  "&": { backgroundColor: "transparent", color: "var(--foreground)", fontSize: "0.75rem" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.625", overflow: "auto" },
  ".cm-content": { caretColor: "var(--foreground)", padding: "0.5rem 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--muted-foreground)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.625rem 0 0.75rem" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 70%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--brand-soft)",
  },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--brand-soft)", outline: "none" },
})

/**
 * A text field for code: line numbers, syntax colors, undo, bracket handling.
 * Tab moves the focus on, as in any other field; indentation follows the line above.
 */
export default function CodeEditor({
  value,
  onChange,
  language,
  wrap = true,
  invalid,
  className,
  ...aria
}: {
  value: string
  onChange: (next: string) => void
  language: keyof typeof languages
  /** Whether a long line continues below; without it the field scrolls sideways, and a line stays a line. */
  wrap?: boolean
  invalid?: boolean
  className?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const changed = useRef(onChange)
  useEffect(() => {
    changed.current = onChange
  })
  const labelledBy = aria["aria-labelledby"]
  const describedBy = aria["aria-describedby"]

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
          ...(languages[language] ? [languages[language]()] : []),
          syntaxHighlighting(classHighlighter),
          ...(wrap ? [EditorView.lineWrapping] : []),
          EditorView.contentAttributes.of({
            spellcheck: "false",
            ...(labelledBy ? { "aria-labelledby": labelledBy } : {}),
            ...(describedBy ? { "aria-describedby": describedBy } : {}),
          }),
          EditorView.updateListener.of(update => {
            if (update.docChanged) changed.current(update.state.doc.toString())
          }),
          theme,
        ],
      }),
    })
    view.current = editor
    return () => editor.destroy()
    // The editor keeps its own text; a value from outside is written into it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, wrap, labelledBy, describedBy])

  // A value that did not come from typing replaces the text: a reset, or a newer saved version.
  useEffect(() => {
    const editor = view.current
    if (editor && value !== editor.state.doc.toString()) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } })
    }
  }, [value])

  return (
    <div
      ref={host}
      data-slot="code-editor"
      data-invalid={invalid || undefined}
      className={cn(
        "overflow-hidden rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-invalid:border-destructive data-invalid:ring-3 data-invalid:ring-destructive/20 dark:bg-input/30 [&_.cm-editor]:max-h-[inherit] [&_.cm-editor]:min-h-[inherit]",
        className,
      )}
    />
  )
}
