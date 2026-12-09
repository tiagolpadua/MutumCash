# Theme Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pin Light or Dark (or follow the OS) from a sidebar control, applied to the whole app and persisted across restarts.

**Architecture:** The main process owns the choice: it sets Electron's `nativeTheme.themeSource`, which drives native UI and the renderer's `prefers-color-scheme` (so the existing `useTheme` keeps working). The choice lives in `theme.json` in `userData` and is applied before the window opens. The renderer reads/writes it through `window.api.theme` (two IPC channels outside the core operation contract).

**Tech Stack:** Electron, React 19, shadcn/ui (Radix DropdownMenu), lucide-react, Vitest (node + jsdom projects), Testing Library + user-event.

**Spec:** [docs/superpowers/specs/2026-12-08-theme-toggle-design.md](../specs/2026-12-08-theme-toggle-design.md)

## Global Constraints

- Three states only: `'system' | 'light' | 'dark'`; default `'system'`.
- UI labels in Portuguese: menu items "Sistema", "Claro", "Escuro"; control label "Tema".
- Icons (lucide): `Monitor` = system, `Sun` = light, `Moon` = dark.
- Theme is **not** part of `@shared/api` / core operations; IPC channels are `theme:get` and `theme:set`.
- `src/main/theme.ts` must not import `electron` (keeps it unit-testable in the node project); Electron objects are injected.
- Window background colors: light `#ffffff` (`--background: oklch(1 0 0)`), dark `#0a0a0a` (`--background: oklch(0.145 0 0)`).
- No new dependencies. Work stays on `main` (user's choice). `npm run verify` must pass (coverage ≥ 80%).

## Review Focus

- `theme.json` missing, empty, non-JSON or with an unknown value → app starts in `'system'`, no crash. (Task 1 tests)
- `userData` not writable when saving → theme still applies for the session, error logged, `theme:set` resolves. (Task 1 test)
- Invalid value sent to `theme:set` → rejected, `themeSource` unchanged, nothing saved. (Task 1 test)
- `theme.set` rejects in the renderer → toggle reverts to the previous choice and shows an error toast. (Task 3 test)
- OS switches light↔dark while pinned to Dark → app stays dark; while on System → app follows live. (Task 4 manual check; Electron behavior, not unit-testable)

---

### Task 1: Shared type and main-process theme module

**Files:**

- Create: `src/shared/theme.ts`
- Create: `src/main/theme.ts`
- Test: `tests/main/theme.test.ts`

**Interfaces:**

- Produces (`@shared/theme`):
  - `export const THEME_SOURCES = ['system', 'light', 'dark'] as const`
  - `export type ThemeSource = (typeof THEME_SOURCES)[number]`
  - `export function isThemeSource(v: unknown): v is ThemeSource`
- Produces (`src/main/theme.ts`):
  - `export const THEME_GET_CHANNEL = 'theme:get'`, `export const THEME_SET_CHANNEL = 'theme:set'`
  - `export function loadTheme(file: string): ThemeSource`
  - `export function saveTheme(file: string, source: ThemeSource): void` — writes `{"source":"<value>"}`
  - `export function windowBackground(dark: boolean): string`
  - `export function registerThemeIpc(ipcMain: Pick<IpcMain, 'handle'>, deps: { native: { themeSource: ThemeSource }; save: (s: ThemeSource) => void }): void` (`IpcMain` as a type-only import is fine)

- [ ] **Step 1: Write the failing tests** in `tests/main/theme.test.ts` (use a temp dir from `fs.mkdtempSync(join(os.tmpdir(), 'mutum-theme-'))`):

```ts
test('loadTheme devolve system quando o arquivo não existe', () => {
  expect(loadTheme(join(dir, 'nope.json'))).toBe('system');
});
test.each(['', 'not json', '{"source":"blue"}', '{"source":1}', '[]'])(
  'loadTheme devolve system para conteúdo inválido: %s',
  (content) => {
    writeFileSync(file, content);
    expect(loadTheme(file)).toBe('system');
  },
);
test.each(['system', 'light', 'dark'] as const)(
  'saveTheme + loadTheme ida e volta: %s',
  (s) => {
    saveTheme(file, s);
    expect(loadTheme(file)).toBe(s);
  },
);
test('windowBackground', () => {
  expect(windowBackground(false)).toBe('#ffffff');
  expect(windowBackground(true)).toBe('#0a0a0a');
});
test('theme:get devolve o themeSource atual', async () => {
  const { handlers } = setupIpc('dark');
  expect(await handlers.get('theme:get')!({})).toBe('dark');
});
test('theme:set aplica e salva', async () => {
  const { handlers, native, save } = setupIpc('system');
  await handlers.get('theme:set')!({}, 'light');
  expect(native.themeSource).toBe('light');
  expect(save).toHaveBeenCalledWith('light');
});
test('theme:set rejeita valor inválido sem mudar nada', async () => {
  const { handlers, native, save } = setupIpc('dark');
  await expect(async () =>
    handlers.get('theme:set')!({}, 'blue'),
  ).rejects.toThrow();
  expect(native.themeSource).toBe('dark');
  expect(save).not.toHaveBeenCalled();
});
test('theme:set mantém o tema aplicado se salvar falhar', async () => {
  const { handlers, native } = setupIpc('system', () => {
    throw new Error('EACCES');
  });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(handlers.get('theme:set')!({}, 'dark')).resolves.toBeUndefined();
  expect(native.themeSource).toBe('dark');
  expect(err).toHaveBeenCalled();
});
```

`setupIpc(initial, save = vi.fn())` builds a `handlers` Map like `tests/main/ipc.test.ts`, a `native = { themeSource: initial }`, calls `registerThemeIpc`, and returns all three.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/main/theme.test.ts`
Expected: FAIL (cannot resolve `../../src/main/theme`)

- [ ] **Step 3: Implement `src/shared/theme.ts` and `src/main/theme.ts`** per the Interfaces block. Both IPC handlers are `async` functions (the tests rely on them returning promises). `loadTheme` uses `readFileSync` + `JSON.parse` in a try/catch and `isThemeSource` on `.source`. `theme:set` validates first (throw `Error('invalid theme source')`), then sets `native.themeSource`, then calls `save` inside try/catch that logs with `console.error`.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -- tests/main/theme.test.ts`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add src/shared/theme.ts src/main/theme.ts tests/main/theme.test.ts
git commit -m "feat(main): theme source persistence and IPC handlers"
```

### Task 2: Wire theme into main startup and preload

**Files:**

- Modify: `src/main/paths.ts` (add `themePath()`)
- Modify: `src/main/index.ts` (`createWindow` and `whenReady`)
- Modify: `src/preload/index.ts`, `src/preload/index.d.ts`

**Interfaces:**

- Consumes: everything Task 1 produces.
- Produces: `window.api.theme: { get(): Promise<ThemeSource>; set(source: ThemeSource): Promise<void> }`

- [ ] **Step 1: Add `export function themePath(): string`** in `paths.ts` → `join(app.getPath('userData'), 'theme.json')`.

- [ ] **Step 2: Wire `index.ts`.** In `whenReady`, before `createWindow()`: `nativeTheme.themeSource = loadTheme(themePath())` and `registerThemeIpc(ipcMain, { native: nativeTheme, save: (s) => saveTheme(themePath(), s) })`. In `createWindow`, add `backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors)` to the `BrowserWindow` options. Import `nativeTheme` from `electron`.

- [ ] **Step 3: Expose in preload.** Add to `api`: `theme: { get: () => ipcRenderer.invoke('theme:get'), set: (source: ThemeSource) => ipcRenderer.invoke('theme:set', source) }` (type the returns as in Interfaces; import the type from `@shared/theme`). Add the matching `theme` member to `Window['api']` in `index.d.ts`. Use the literal channel strings: preload must not import from `src/main`.

- [ ] **Step 4: Verify**

Run: `npm run typecheck && npm test`
Expected: both succeed, no failing tests.

- [ ] **Step 5: Commit**

```bash
git add src/main/paths.ts src/main/index.ts src/preload/index.ts src/preload/index.d.ts
git commit -m "feat(main): apply saved theme at startup and expose theme API"
```

### Task 3: ThemeToggle in the sidebar footer

**Files:**

- Create: `src/renderer/src/components/ThemeToggle.tsx`
- Modify: `src/renderer/src/components/AppSidebar.tsx` (add `<SidebarFooter><ThemeToggle /></SidebarFooter>` after `SidebarContent`)
- Modify: `vitest.config.mts` (add `'src/renderer/src/components/ThemeToggle.tsx'` to `coverage.include`)
- Possibly modify: `tests/renderer/setup.ts` (see Step 2)
- Test: `tests/renderer/ThemeToggle.test.tsx`

**Interfaces:**

- Consumes: `window.api.theme` (Task 2), `ThemeSource` (Task 1).
- Produces: `export function ThemeToggle(): React.JSX.Element`

Behavior: state starts at `'system'`, then `theme.get()` on mount replaces it. Trigger is a ghost icon `Button` with `aria-label={`Tema: ${label}`}` (label = Sistema/Claro/Escuro) and the matching icon. Content is a `DropdownMenuRadioGroup` with three `DropdownMenuRadioItem`s. On pick: set state optimistically, call `theme.set(value)`; on rejection restore the previous value and `toast.error('Não foi possível mudar o tema')`.

- [ ] **Step 1: Write the failing tests** (mock `window.api` like `tests/renderer/api.test.tsx`, with `theme: { get, set }`; mock `sonner` like that file; use `userEvent.setup()`):

```tsx
test('mostra o tema atual vindo do main', async () => {
  get.mockResolvedValue('dark');
  render(<ThemeToggle />);
  expect(
    await screen.findByRole('button', { name: 'Tema: Escuro' }),
  ).toBeInTheDocument();
});
test('escolher Claro chama set e atualiza o rótulo', async () => {
  get.mockResolvedValue('system');
  set.mockResolvedValue(undefined);
  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Tema: Sistema' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Claro' }));
  expect(set).toHaveBeenCalledWith('light');
  expect(
    await screen.findByRole('button', { name: 'Tema: Claro' }),
  ).toBeInTheDocument();
});
test('se set falhar, volta ao tema anterior e avisa', async () => {
  get.mockResolvedValue('system');
  set.mockRejectedValue(new Error('x'));
  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Tema: Sistema' }),
  );
  await user.click(
    await screen.findByRole('menuitemradio', { name: 'Escuro' }),
  );
  expect(
    await screen.findByRole('button', { name: 'Tema: Sistema' }),
  ).toBeInTheDocument();
  expect(toast.error).toHaveBeenCalledWith('Não foi possível mudar o tema');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/renderer/ThemeToggle.test.tsx`
Expected: FAIL (cannot resolve `ThemeToggle`). Once the component exists, if Radix fails in jsdom (errors about `hasPointerCapture`, `scrollIntoView` or `ResizeObserver`), add no-op shims for exactly those to `tests/renderer/setup.ts`.

- [ ] **Step 3: Implement `ThemeToggle.tsx`** and add it to `AppSidebar` and to `coverage.include`.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -- tests/renderer/ThemeToggle.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/components/ThemeToggle.tsx src/renderer/src/components/AppSidebar.tsx vitest.config.mts tests/renderer/ThemeToggle.test.tsx tests/renderer/setup.ts
git commit -m "feat(renderer): theme toggle in sidebar footer"
```

### Task 4: Full verification

- [ ] **Step 1: Automated checks**

Run: `npm run verify`
Expected: typecheck, lint and tests pass; coverage ≥ 80% on every metric.

- [ ] **Step 2: Manual check in the app** (`npm run dev`):
  1. First start (no `theme.json`): toggle shows Monitor; app matches the OS.
  2. Pick Escuro with the OS in light: UI, scrollbars and toasts are dark. Switch the OS theme: the app stays dark.
  3. Pick Sistema: the app follows the OS again, live, when the OS switches.
  4. Pick Claro, quit, reopen: it opens light with no dark flash.
  5. Break `theme.json` by hand (e.g. `{"source":"blue"}`), reopen: starts in Sistema.

Report any step that does not behave as written; do not mark the task done until all five pass.
