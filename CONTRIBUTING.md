# Contributing to MutumCash

## Setup

```bash
npm install
npm run dev      # app in development mode (unset ELECTRON_RUN_AS_NODE if it does not open)
npm run verify   # typecheck + lint + tests with coverage (>= 80%)
```

## Project structure

See [ARCHITECTURE.md](docs/ARCHITECTURE.md) for the layers (`src/shared`, `src/core`, `src/main`, `src/preload`, `src/renderer`) and the rules of each one.

## Commits and pull requests

- Add or update tests for every change; keep coverage at 80% or above.
- `npm run verify` must pass (CI runs it on every pull request; a pre-commit hook runs oxlint and oxfmt).
- Use conventional commit prefixes (`feat:`, `fix:`, `docs:`, ...).
- No hard-coded UI text: every user-facing string lives in `src/shared/locales/*.json`.

## Adding a language

1. Copy `src/shared/locales/en.json` to `src/shared/locales/<code>.json` (for example `fr.json`, or `pt-PT.json`).
2. Translate every value. Keep the keys and the `{{placeholders}}` unchanged.
3. In `src/shared/i18n.ts`:
   - import the file and add it to `resources`;
   - add `{ code, name }` to `SUPPORTED_LANGUAGES` (`name` is written in that language). The `Language` type, the settings validation schema and the language picker derive from this list, so nothing else needs editing;
   - add a prefix rule to `matchLanguage` so system locales starting with your language subtag select it (like `pt` -> `pt-BR`).
4. In `src/renderer/src/lib/format.ts`, add the date-fns locale (import it from `date-fns/locale`) to `DATE_FNS_LOCALES`. It is typed `Record<Language, Locale>`, so forgetting it fails `npm run typecheck`; `resources` is typed the same way.
5. Run `npm test`. The completeness test (it iterates over every language in `resources`) fails if a locale has missing or extra keys or empty values, and the hard-coded-text test guards the UI.

Number, currency and date formatting use the platform `Intl` with the locale `<language subtag>-<region>`, so no extra work is needed for formatting. Default category names are translated through the `categories.*` keys of your file.
