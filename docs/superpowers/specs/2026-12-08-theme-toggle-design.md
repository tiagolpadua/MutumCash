# Design — Light / dark theme toggle

Date: 2026-12-08 · Size: small change · Builds on: [foundation design](archived/2026-12-08-fundacao-contas-lancamentos-design.md)

## Intent

MutumCash already follows the OS theme (`useTheme.ts` toggles the `dark` class from `prefers-color-scheme`). People should be able to **override** the OS and pin Light or Dark, and go back to following the OS, from a control that is always visible.

## Goals

1. Three states: **System** (default), **Light**, **Dark**. The choice overrides the OS until set back to System.
2. A visible control in the **sidebar footer**: an icon button (Monitor / Sun / Moon for the current state) that opens a menu with the three options, the current one checked.
3. The whole app is coherent: renderer UI **and** native parts (scrollbars, menus, dialogs) follow the choice.
4. The choice survives restarts, with **no flash** of the wrong theme at startup.

## Non-goals

- Custom colors, accent colors, or per-screen themes.
- Exposing the theme through the operation contract / MCP / CLI.
- Translating the labels: they are Portuguese like the rest of the UI today; the i18n work will move them to locale files.

## Approaches

- **A. Main process owns it — chosen.** Electron's `nativeTheme.themeSource` (`system` | `light` | `dark`) drives native UI and the renderer's `prefers-color-scheme`. Persist the choice in a small JSON file in `userData`, apply it before the window is created. The existing `useTheme` keeps working. Cost: one IPC pair outside the core operation contract, which fits because theme is GUI-only.
- B. Renderer only, `localStorage`. Native parts would keep following the OS (light scrollbars/dialogs in dark mode), and avoiding the startup flash needs a separate pre-React script because the CSP forbids inline scripts.
- C. `settings` table in SQLite (from the i18n design). Forces that table in before i18n, breaks its "no rows until onboarding" rule, and puts a GUI-only preference where MCP/CLI see it.

## Design

**Shared** — `src/shared/theme.ts`: `type ThemeSource = 'system' | 'light' | 'dark'` and a guard/zod schema.

**Main** — `src/main/theme.ts`:

- `loadTheme()` reads `theme.json` from `app.getPath('userData')`; missing, unreadable or invalid → `'system'`.
- `saveTheme(source)` writes it.
- At startup, before `createWindow()`: `nativeTheme.themeSource = loadTheme()`.
- `BrowserWindow` gets `backgroundColor` from `nativeTheme.shouldUseDarkColors`, matching `--background` in `index.css` for each theme, so the empty window is already the right color.
- IPC: `theme:get` → `ThemeSource`; `theme:set` validates input, sets `nativeTheme.themeSource`, saves. Invalid input is rejected and changes nothing.

**Preload** — adds `window.api.theme = { get(), set(source) }` (and its type in `index.d.ts`).

**Renderer**

- `useTheme` stays as is: it already listens to `prefers-color-scheme`, which Electron updates when `themeSource` changes. Sonner and the green/red amounts follow for free.
- New `ThemeToggle` in a `SidebarFooter` of `AppSidebar`: shadcn `DropdownMenu` with a radio group "Sistema / Claro / Escuro"; trigger icon shows the current state, with tooltip/aria-label "Tema". Reads the current value with `theme.get()` on mount; `theme.set()` on pick.

**Tests**

- `theme.ts` (main): load returns `system` for missing/invalid file; save + load round-trips.
- `ThemeToggle`: with a mocked `window.api.theme`, shows the current state and calls `set` with the picked value.

## Left to the builder

File and component names, exact icons and spacing within the sketch, how `theme.json` I/O is injected for tests.
