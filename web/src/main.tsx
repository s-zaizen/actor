import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App.tsx"
import { onLanguage } from "@/i18n"
import { ThemeProvider } from "@/components/theme-provider.tsx"

const root = createRoot(document.getElementById("root")!)

/** The app is mounted anew for each language, so every text on the page is read again. */
function render(generation: number) {
  root.render(
    <StrictMode>
      <ThemeProvider>
        <App key={generation} />
      </ThemeProvider>
    </StrictMode>,
  )
}

let generation = 0
render(generation)
onLanguage(() => render(++generation))
