import { useEffect, useState } from "react"

import { api } from "@/lib/api"
import type { ListedModel } from "@/lib/types"

/** The list as last asked for: the pickers drawn together share one question, and those drawn later ask again, after a model was added say. */
let asked: { at: number; answer: Promise<ListedModel[]> } | undefined

/** The models there are to choose and the efforts each takes; neither until the list has come, and `error` where it could not. */
export function useModels(): { models?: ListedModel[]; error?: string } {
  const [state, setState] = useState<{ models?: ListedModel[]; error?: string }>({})
  useEffect(() => {
    if (!asked || Date.now() - asked.at > 5_000) asked = { at: Date.now(), answer: api.models().then(result => result.models) }
    let live = true
    asked.answer.then(
      models => live && setState({ models }),
      cause => live && setState({ error: (cause as Error).message }),
    )
    return () => {
      live = false
    }
  }, [])
  return state
}
