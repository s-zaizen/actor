import { useState } from "react"

import { Page } from "@/components/page"
import { ConnectionsSection } from "@/features/factory/connections"
import { EquipmentSection } from "@/features/factory/equipment"
import { DefinitionSection } from "@/features/factory/definition/definition"
import { NodesSection } from "@/features/factory/nodes"
import { t } from "@/i18n"

/** Settings: what has to be connected, where tasks run, and how the factory is defined. */
export function FactoryPage() {
  // Bumped when the definition is saved, so the push check runs against the new repositories.
  const [version, setVersion] = useState(0)
  return (
    <Page>
      <h1 tabIndex={-1} className="text-3xl">
        {t("definition.page.title")}
      </h1>
      <ConnectionsSection version={version} />
      <NodesSection />
      <EquipmentSection />
      <DefinitionSection onSaved={() => setVersion(current => current + 1)} />
    </Page>
  )
}
