import { useEffect, useState } from "react"

import { api } from "@/lib/api"
import type { PreviewState, Task, TaskEvent } from "@/lib/types"

/** The task and its events, kept current over one server-sent stream. */
export function useTask(id: string) {
  const [task, setTask] = useState<Task>()
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [missing, setMissing] = useState(false)
  // The latest line of output of what the task is doing; the server does not keep it.
  const [progress, setProgress] = useState("")
  // The task's preview as it stands; the server says it when the stream opens and whenever it changes.
  const [preview, setPreview] = useState<PreviewState>()
  useEffect(() => {
    // The newer of what is held and what arrives: the stream's word and an answer to a question may cross.
    const take = (next: Task) => setTask(held => (!held || next.updated_at >= held.updated_at ? next : held))
    api.task(id).then(take, () => setMissing(true))
    let source: EventSource
    let again: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source = new EventSource(`/api/tasks/${id}/events`)
      source.addEventListener("event", message => {
        const event = JSON.parse((message as MessageEvent).data) as TaskEvent
        // A reconnect replays from the last id; drop what is already shown.
        setEvents(current => (current.length && current[current.length - 1].seq >= event.seq ? current : [...current, event]))
      })
      // The stream says the task when it changes, and not what it changed to while the page was not listening
      // (asleep, or across a restart of the server): each time the stream opens, the task is read anew.
      source.addEventListener("open", () => void api.task(id).then(take, () => undefined))
      source.addEventListener("task", message => take(JSON.parse((message as MessageEvent).data) as Task))
      source.addEventListener("progress", message => setProgress(JSON.parse((message as MessageEvent).data) as string))
      source.addEventListener("preview", message => setPreview(JSON.parse((message as MessageEvent).data) as PreviewState))
      // The browser connects again by itself after a cut. After an answer that was no stream (a proxy's error while
      // the server restarts) it gives up for good, and the page would stand still: the stream is opened anew.
      source.addEventListener("error", () => {
        if (source.readyState !== EventSource.CLOSED) return
        again = setTimeout(connect, 3000)
      })
    }
    connect()
    return () => {
      clearTimeout(again)
      source.close()
    }
  }, [id])
  return { task, events, missing, progress, preview }
}
