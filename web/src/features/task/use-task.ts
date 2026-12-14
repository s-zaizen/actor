import { useEffect, useState } from "react"

import { api } from "@/lib/api"
import type { Task, TaskEvent } from "@/lib/types"

/** The task and its events, kept current over one server-sent stream. */
export function useTask(id: string) {
  const [task, setTask] = useState<Task>()
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [missing, setMissing] = useState(false)
  // The latest line of output of what the task is doing; the server does not keep it.
  const [progress, setProgress] = useState("")
  useEffect(() => {
    api.task(id).then(setTask, () => setMissing(true))
    const source = new EventSource(`/api/tasks/${id}/events`)
    source.addEventListener("event", message => {
      const event = JSON.parse((message as MessageEvent).data) as TaskEvent
      // A reconnect replays from the last id; drop what is already shown.
      setEvents(current => (current.length && current[current.length - 1].seq >= event.seq ? current : [...current, event]))
    })
    source.addEventListener("task", message => setTask(JSON.parse((message as MessageEvent).data) as Task))
    source.addEventListener("progress", message => setProgress(JSON.parse((message as MessageEvent).data) as string))
    return () => source.close()
  }, [id])
  return { task, events, missing, progress }
}
