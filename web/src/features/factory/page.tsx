import { useState } from "react"

import { Page, ViewTab, ViewTabs } from "@/components/page"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { ConnectionsSection } from "@/features/factory/connections"
import { DefinitionProvider, LinePanel, SaveBar, useDefinition, YamlPanel } from "@/features/factory/definition/definition"
import { ImprovePanel } from "@/features/factory/definition/improve"
import { EquipmentSection } from "@/features/factory/equipment"
import { NodesSection } from "@/features/factory/nodes"
import { t } from "@/i18n"

const VIEWS = ["connections", "nodes", "equipment", "line", "improve", "yaml"] as const
type View = (typeof VIEWS)[number]
const STORED = "actor.factory.view"

/** Have the settings open on a view the next time they are opened: for a link from another page to one of them. */
export function openOn(view: View): void {
  try {
    localStorage.setItem(STORED, view)
  } catch {
    // Without storage the settings open on their first view.
  }
}

/** The view shown the last time on this browser, else the first. */
function remembered(): View {
  try {
    const stored = localStorage.getItem(STORED)
    // The repositories had a view of their own once: they stand with the workflows now.
    if (stored === "repositories") return "line"
    if (VIEWS.includes(stored as View)) return stored as View
  } catch {
    // Without storage the first view opens.
  }
  return "connections"
}

/** The views of the settings by name; the workflows' carries a mark while a repository's environment waits for the operator. */
function Views() {
  const troubled = useDefinition()?.troubled
  return (
    <ViewTabs label={t("definition.page.title")}>
      {VIEWS.map(view => (
        <ViewTab key={view} value={view}>
          {t(`definition.page.views.${view}`)}
          {view === "line" && troubled && (
            <>
              <span aria-hidden className="size-2 border border-foreground/60 bg-highlight" />
              <span className="sr-only">{t("definition.repositories.waiting")}</span>
            </>
          )}
        </ViewTab>
      ))}
    </ViewTabs>
  )
}

/** Settings: what has to be connected, where tasks run, and how the factory is defined, each in a view of its own. */
export function FactoryPage() {
  // Bumped when the definition is saved, so the push check runs against the new repositories.
  const [version, setVersion] = useState(0)
  const [view, setView] = useState(remembered)
  const show = (next: View) => {
    setView(next)
    openOn(next)
  }
  return (
    <Page wide>
      <DefinitionProvider onSaved={() => setVersion(current => current + 1)}>
        <Tabs value={view} onValueChange={next => show(next as View)} className="gap-6">
          <h1 tabIndex={-1} className="text-3xl">
            {t("definition.page.title")}
          </h1>
          <Views />
          <TabsContent value="connections">
            <ConnectionsSection version={version} />
          </TabsContent>
          <TabsContent value="nodes">
            <NodesSection />
          </TabsContent>
          <TabsContent value="equipment">
            <EquipmentSection />
          </TabsContent>
          <TabsContent value="line">
            <LinePanel />
          </TabsContent>
          <TabsContent value="improve">
            <ImprovePanel />
          </TabsContent>
          {/* Kept while another view is shown: the text typed here is in no draft but the editor's own. */}
          <TabsContent value="yaml" keepMounted>
            <YamlPanel />
          </TabsContent>
        </Tabs>
        <SaveBar />
      </DefinitionProvider>
    </Page>
  )
}
