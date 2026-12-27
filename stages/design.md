# Design

Who uses this, and for what: say it here first, in two lines, from the goal. Where the request names examples to look like, a line for each follows: what is taken from it, and nothing else of it is.

## Start

- Next.js (App Router), TypeScript, Tailwind CSS and shadcn/ui. The command wants a folder of its own: in an empty one, `pnpm dlx shadcn@latest init -t next --preset b27GcrRo -n app`, then move what it made into the repository, without its `.git`. Where the preset is refused, `--defaults` in its place.
- What shadcn/ui has is not made by hand. Its components are named here as its CLI names them (`sidebar`): `pnpm dlx shadcn@latest add <name>` puts one in, `pnpm dlx shadcn@latest docs <name>` says how it is put together.
- The preset's colours stay as they come: no token is given another colour. Its sizes are a quarter larger: `html { font-size: 125% }` in `globals.css`, and every size is written in rem, not px. Its typeface gives way to one loaded with `next/font` and set as `--font-sans`: IBM Plex Sans, with IBM Plex Sans JP where the screens are in Japanese.
- The task that lays the ground sets the look below in `globals.css` and builds the parts below, in `components/page/`, before any screen. Every screen is put together from them. What a screen lacks is added to the part, for every screen.

## Look

Deep, not flat: a screen is a few layers, and a little light, colour and movement say which is which and what answers to a press. Each is spent where this section says, and nowhere else.

- **Layers**: four. The canvas (`--sidebar`) carries the sidebar and nothing more. The panel (`--background`) is the screen: one rounded sheet lying on the canvas. A surface (`--card`, a hairline `border`, `shadow-xs`) is a box on the panel: a `card`, a table's box. The panel, and what floats over it (menus, dialogs, sheets, toasts), keep the shadow shadcn/ui gives them. A surface never sits on a surface.
- **Corners**: `--radius` is `0.75rem`. What sits inside a rounded thing is less round than it, never more.
- **Tint**: colour is laid on thinly, in three places. The accent (`--primary`) rises from the bottom edge of a Figures card (`bg-linear-to-t from-primary/5 to-card`), and falls from the panel's top as one soft glow behind the PageHeader (8% at most, gone within 20rem). A chart's own colour fills under its line (30% at the line, nothing at the axis). No other gradient: none on text, none on a button, none on a border.
- **Glass**: one thing is seen through: the bar across the panel's top, which the screen scrolls under (`bg-background/80 backdrop-blur`). Nothing else blurs.
- **Type**: a screen's title is `text-2xl` and semibold; a figure's value `text-3xl` (`text-2xl` on a phone), semibold, in the typeface's own figures, tabular ones being for columns; what labels a thing is `text-sm` in `text-muted-foreground`. The typeface is loaded in 400, 500 and 600, and no other weight is used. Titles and values are set tight (`tracking-tight`) in Latin script and left alone in Japanese.
- **Motion**: what can be pressed answers, in colour and shadow, over 150ms; a surface that is a link also rises (`-translate-y-0.5`, `shadow-md`). What comes in comes in once: a fade and a short rise over 200ms, a chart drawing itself. Nothing loops but a `skeleton`. What travels (the rise, the coming in, a chart's drawing) sits behind `motion-safe:`, and a chart asks before it draws: under `prefers-reduced-motion` colour still answers, and nothing else moves.

## Parts

- **Shell**: `sidebar`, `variant="inset"`, around every screen: it folds to icons, and opens as a sheet on a phone. From `md` up the panel scrolls, not the page, so the canvas and the panel's corners stay still. Across the panel's top, the glass bar: the sidebar's trigger and a `breadcrumb`. At the sidebar's foot, the user's menu (`dropdown-menu`), and in it the choice of light, dark or the system's.
- **PageHeader**: the title, one line saying what the screen is for, and the screen's one primary action. The glow lies behind it.
- **Figures**: two to four figures, a `card` each, in one row; two columns on a phone. In each: what is counted, the value, the change since the period before with an arrow, and a sparkline where there is a history to draw. The change is coloured as a Status is, and only where up or down is good or bad. What it is measured against is said once, beside the period, not in every card.
- **Chart**: `chart`, on a surface, under its heading, with `accessibilityLayer`. It has no range of its own: the screen's period sets it. One series takes `--chart-1`; more take the tokens in their order, with a legend. Horizontal gridlines only, and faint; no axis lines; its tooltip on hover and on focus. Numbers and dates through `Intl`.
- **FilterBar**: one row over what it filters. Over a table: search (`input-group`), the choices (`select`), and "clear" while something is set. Over the dashboard: the period alone (`toggle-group`; a `select` on a phone), which sets every figure, chart and list under it. What is set is kept in the URL; with `useSearchParams`, the screen sits inside a `<Suspense>`.
- **DataTable**: `table`, on a surface of its own, edge to edge: nothing pads it. The heading row is small and muted on `bg-muted/50`. Rows 2.75rem high, 3.25rem with a second line; a row answers to the pointer, and one that stands for a person opens with an `avatar`. A cell keeps to one line: on a phone the table scrolls sideways inside its box, and the screen does not. Numbers in tabular figures; numbers and dates through `Intl`.
- **Status**: a `badge` for a state: a dot and the word in the state's colour, on a thin fill of it (12%). The colour is what the state means: good (`--success`), warning (`--warning`), critical (`--destructive`), anything else grey. The two new tokens are added to the theme, light and dark. A word has one colour on every screen.
- **StateMessage**: `empty` for nothing there and for failed: its icon on a soft tile (`EmptyMedia`, `variant="icon"`), what is the case, and one thing to do. `skeleton` in the shape of what is coming while it loads.
- **Section**: a heading and, beside it, a link to the whole of what the section shows a part of; for a screen with more than one list.

## Screens

- A list screen: PageHeader, FilterBar, DataTable. The dashboard: PageHeader, FilterBar, Figures, then Sections on a grid, twelve columns from `lg` up and one below: a Chart takes eight, a short list beside it four, and boxes in one row are equally tall. A short list is five rows at most.
- Adding and editing happen in a `sheet` or a `dialog`, with a `field` for each entry and its error beside it. A destructive action asks first, in an `alert-dialog`. What was done is said in a toast.
- The accent marks a screen's primary action and what is selected, and tints what Look names; never a state. No colour is written out in a component. No shadow, gradient or blur but those Look names; no card inside a card, no table inside a card.
- Real words and plausible data: a chart's line rises and falls as real days do.

## Check

- No screen scrolls sideways at 390px or at 1440px wide.
- A list shows at least eight rows at 1440×900, and its first row on a 390×844 phone.
- Every screen is put together from the shared parts, and nothing shadcn/ui has is made by hand.
- Every list and every form shows its empty, loading and error state.
- A list's filters are still set after a reload and after going back.
- Text can be read in light and in dark, over a wash, the glow and the glass as well.
- The canvas, the panel and a surface can be told apart, in light and in dark.
- With `prefers-reduced-motion` set, nothing travels or draws itself.
