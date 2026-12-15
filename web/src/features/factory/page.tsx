import { useState } from "react"

import { Page } from "@/components/page"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConnectionsSection } from "@/features/factory/connections"
import { DefinitionProvider, LinePanel, RepositoriesPanel, SaveBar, useDefinition, YamlPanel } from "@/features/factory/definition/definition"
import { EquipmentSection } from "@/features/factory/equipment"
import { NodesSection } from "@/features/factory/nodes"
import { t } from "@/i18n"

const VIEWS = ["connections", "nodes", "equipment", "repositories", "line", "yaml"] as const
type View = (typeof VIEWS)[number]
const STORED = "actor.factory.view"

/** The view shown the last time on this browser, else the first. */
function remembered(): View {
  try {
    const stored = localStorage.getItem(STORED)
    if (VIEWS.includes(stored as View)) return stored as View
  } catch {
    // Without storage the first view opens.
  }
  return "connections"
}

/** The views of the settings by name; the repositories' carries a mark while one of them waits for the operator. */
function Views() {
  const troubled = useDefinition()?.troubled
  return (
    // Too many for a narrow page to hold side by side: the row scrolls rather than wraps.
    <div className="-mx-4 overflow-x-auto px-4 @xl/page:-mx-6 @xl/page:px-6">
      <TabsList variant="line" aria-label={t("definition.page.title")} className="border-b pb-1">
        {VIEWS.map(view => (
          <TabsTrigger key={view} value={view} className="flex-none px-2.5">
            {t(`definition.page.views.${view}`)}
            {view === "repositories" && troubled && (
              <>
                <span aria-hidden className="size-2 border border-foreground/60 bg-highlight" />
                <span className="sr-only">{t("definition.repositories.waiting")}</span>
              </>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  )
}

/** Settings: what has to be connected, where tasks run, and how the factory is defined, each in a view of its own. */
export function FactoryPage() {
  // Bumped when the definition is saved, so the push check runs against the new repositories.
  const [version, setVersion] = useState(0)
  const [view, setView] = useState(remembered)
  const show = (next: View) => {
    setView(next)
    try {
      localStorage.setItem(STORED, next)
    } catch {
      // The view still opens; it is only not remembered.
    }
  }
  return (
    <Page wide>
      <DefinitionProvider onSaved={() => setVersion(current => current + 1)}>
        <Tabs value={view} onValueChange={next => show(next as View)} className="gap-6">
          <h1 tabIndex={-1} className="text-3xl">
            {t("definition.page.title")}
          </h1>
          <Views />
          <TabsContent value="connections" className="max-w-3xl">
            <ConnectionsSection version={version} />
          </TabsContent>
          <TabsContent value="nodes" className="max-w-3xl">
            <NodesSection />
          </TabsContent>
          <TabsContent value="equipment" className="max-w-3xl">
            <EquipmentSection />
          </TabsContent>
          <TabsContent value="repositories">
            <RepositoriesPanel />
          </TabsContent>
          <TabsContent value="line" className="max-w-3xl">
            <LinePanel />
          </TabsContent>
          <TabsContent value="yaml">
            <YamlPanel />
          </TabsContent>
        </Tabs>
        <SaveBar />
      </DefinitionProvider>
    </Page>
  )
}
