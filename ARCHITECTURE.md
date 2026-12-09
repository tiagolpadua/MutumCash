# Arquitetura — MutumCash

App desktop de finanças pessoais (inspirado no Organizze) que roda 100% local, com Electron.

## 1. Base: Electron + electron-vite + React (sem Next.js)

O Next.js não se encaixa aqui:

- Ele foi feito para ter um servidor (SSR, rotas de API, server actions), e no Electron nada disso tem uso.
- O app carrega arquivos estáticos e o papel de "servidor" já é do processo **main** do Electron.
- Para funcionar, exigiria `output: export` ou um servidor Node embutido: todo o peso do framework sem nenhum ganho.

**Stack adotada:**

- **Build e dev:** [electron-vite](https://electron-vite.org), com HMR e builds separados para main, preload e renderer.
- **Empacotamento:** **electron-builder** (dmg/zip no macOS, nsis no Windows, AppImage/deb/rpm no Linux), configurado em `electron-builder.yml`, incluindo os fuses de segurança.
- **Renderer:** app de página única com **React 19 + TypeScript**.
- **Rotas:** **React Router** com `HashRouter`, porque o histórico normal do navegador não funciona com `file://`.

## 2. Bibliotecas da interface (renderer)

| Função               | Recomendação                                                                                                                     | Observação                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Componentes          | **shadcn/ui** (Radix + Tailwind)                                                                                                 | O código dos componentes fica no projeto e pode ser personalizado à vontade. Traz Calendar, Dialog, Sheet, Command e Data Table. |
| Estilo               | **Tailwind CSS v4** (`@tailwindcss/vite`)                                                                                        |                                                                                                                                  |
| Tabelas (extratos)   | **TanStack Table** + **TanStack Virtual**                                                                                        | A virtualização mantém a lista leve mesmo com milhares de lançamentos.                                                           |
| Gráficos             | **Recharts** (via shadcn/charts)                                                                                                 | Pizza por categoria, evolução do saldo, receita vs. despesa.                                                                     |
| Formulários          | **react-hook-form** + **zod**                                                                                                    | Os mesmos schemas zod validam no núcleo (ver seção 4).                                                                           |
| Dados vindos do main | **TanStack Query**                                                                                                               | Cache, invalidação após cada alteração e estados de carregamento. Funciona com IPC no lugar de HTTP.                             |
| Estado de UI         | **Zustand**                                                                                                                      | Mês selecionado, filtros, tema.                                                                                                  |
| Datas                | **date-fns** + locale `ptBR`                                                                                                     |                                                                                                                                  |
| Dinheiro             | Guardar valores como **inteiro em centavos** e formatar com `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })` | Nunca use `float` para dinheiro. O `dinero.js` é opcional.                                                                       |
| Ícones               | **lucide-react**                                                                                                                 | É o padrão do shadcn.                                                                                                            |

**Alternativa ao shadcn:** o **Mantine** já vem completo, com datas, gráficos, formulários e notificações prontos. Ele acelera o começo, mas o visual é mais padronizado. A preferência é o shadcn, para ter mais controle sobre o visual.

## 3. Persistência: SQLite local

O SQLite guarda tudo num único arquivo, permite transações (importante para transferências e parcelamentos), faz consultas de relatório em SQL e o backup é simplesmente copiar o arquivo.

- **Driver: better-sqlite3.** É síncrono, muito rápido e maduro.
  - Por ser um módulo nativo, precisa ser recompilado para o Electron. O `postinstall` já roda `electron-builder install-app-deps`.
  - No empacotamento, pode ser preciso incluir o módulo em `asarUnpack` no `electron-builder.yml`.
  - Alternativa sem módulo nativo: o `node:sqlite` embutido no Node. Hoje ele é menos maduro e depende da versão do Node incluída no Electron.
- **ORM: Drizzle ORM + drizzle-kit.** O schema fica em TypeScript, as consultas são tipadas e as migrações são geradas em SQL.
  - As migrações rodam ao iniciar o app com `migrate(db, { migrationsFolder })`.
  - A pasta de migrações precisa entrar no pacote final (via `extraResources` do electron-builder).
  - **Kysely** é a alternativa se preferir um query builder puro. Evite o **Prisma**: ele exige um binário de engine e complica o empacotamento.
- **Arquivo:** `app.getPath('userData')/mutumcash.db`, com `PRAGMA journal_mode=WAL` e `PRAGMA foreign_keys=ON`.
- **Backup e exportação:** `db.backup()` do better-sqlite3 para um backup manual ou automático, além de exportação em CSV.
- **Criptografia (opcional):** `better-sqlite3-multiple-ciphers` (SQLCipher) para proteger o arquivo com senha.

## 4. Divisão entre os processos

```
┌──────────── renderer (React) ────────────┐
│ UI · TanStack Query · Zustand            │
│ window.api.invoke('transactions.list', …)│
│ window.api.onDataChanged(cb)             │
└───────────────┬──────────────────────────┘
                │ contextBridge (preload, sandboxed)
                │ um canal IPC por operação: api:<nome>
┌───────────────▼──────────── main ────────┐
│ ipc.ts: ipcMain.handle → invoke()        │
│ watch: avisa o renderer (data:changed)   │
└───────────────┬──────────────────────────┘
                │ chamada de função (sem Electron)
┌───────────────▼──────────── core ────────┐
│ invoke → valida (zod) → handlers →       │
│ services (regras) → Drizzle →            │
│ better-sqlite3                           │
└──────────────────────────────────────────┘
```

- **`src/core/` é o núcleo, só Node e nunca importa `electron`** (há um teste que garante isso). Contém o banco (`db/`), os `services/`, os `handlers`, o `invoke` e o `watch`. O main apenas injeta o caminho do banco e das migrações e liga o núcleo ao IPC.
- **O contrato fica em `src/shared/api.ts`:** cada operação tem nome (`accounts.list`, `transactions.create`…), schema zod de entrada, **descrição em português** e a flag `destructive`. Os tipos de entrada e saída são derivados dele (`OpInput`, `OpOutput`).
- O contrato foi pensado para ser reaproveitado por outros canais no futuro (servidor MCP, CLI): basta chamar `invoke(db, nome, entrada)` do núcleo. As descrições servem de documentação para as ferramentas e `destructive` marca as operações que pedem confirmação.
- `invoke` devolve sempre um `Result` (`{ ok: true, data }` ou `{ ok: false, error }`), com erros de validação e de regra de negócio tipados em `src/shared/errors.ts`; nada é lançado através do IPC.
- **Detecção de escritas externas:** o `watch` consulta `PRAGMA data_version` a cada segundo, valor que só muda quando **outra conexão** grava no mesmo arquivo. Nesse caso o main envia `data:changed` e o renderer invalida o cache do TanStack Query. Assim, uma escrita feita por CLI ou MCP aparece na tela sem reiniciar.
- **O renderer nunca acessa o banco diretamente.** `contextIsolation: true`, `nodeIntegration: false` e `sandbox: true`. Por isso o preload é **empacotado em um único arquivo** pelo electron-vite (`externalizeDeps: false`), já que um preload em sandbox não pode usar `require` de módulos arbitrários.
- O **preload** expõe só `invoke` e `onDataChanged`, tipados a partir de `src/shared/`.

## 5. Modelo de dados inicial

- `accounts`: conta corrente, poupança, carteira; com saldo inicial.
- `credit_cards`: dia de fechamento e dia de vencimento.
- `invoices`: fatura por cartão e mês.
- `categories`: hierárquicas (pai/filho), do tipo receita ou despesa.
- `transactions`: valor em centavos, data, `paid`, `account_id` **ou** `invoice_id`, `category_id`, `installment_group_id`, `installment_n/total`, `recurrence_id`.
- `transfers`: duas transações ligadas, gravadas numa única transação SQL.
- `recurrences`: regra de repetição (mensal etc.); as ocorrências são geradas sob demanda.
- `budgets`: limite por categoria e mês.
- `tags` + `transaction_tags`.

Calcule os saldos com SQL (`SUM`) em vez de guardar o valor pronto, pelo menos no começo.

## 6. Ferramentas

- **Vitest** para os services e repositories (SQLite em memória, `:memory:`).
- **Playwright** (`_electron`) para testes de ponta a ponta.
- **oxlint** e **oxfmt** para lint e formatação (`npm run lint`, `npm run lint:fix`).
- Para importar extratos **OFX/CSV**: um parser de OFX e o `papaparse` para CSV.

## 7. Estrutura de pastas

```
src/
  shared/      api.ts (contrato), errors.ts, money.ts, dates.ts, schemas/ (zod)
  core/        Node puro, sem electron
    db/        schema.ts, client.ts (openDb + migrate), seed.ts (categorias)
    services/  accounts, categories, transactions, summary
    handlers.ts, invoke.ts, watch.ts
  main/        index.ts, ipc.ts, paths.ts
  preload/     index.ts, index.d.ts
  renderer/    index.html
    src/       main.tsx, App.tsx, routes/ (accounts, transactions, overview),
               components/ (ui/ = shadcn), hooks/, stores/, lib/
drizzle/       migrações SQL geradas pelo drizzle-kit
tests/         core/, main/, shared/, helpers/ (Vitest)
```

Aliases: `@shared/*` (todos), `@core/*` (main e testes) e `@renderer/*` (renderer). O renderer nunca importa `@core`.

No pacote final, o `better-sqlite3` fica em `app.asar.unpacked` (`asarUnpack`) e a pasta `drizzle/` vai para `Resources/drizzle` (`extraResources`). `src/`, `tests/`, `docs/` e `.superpowers/` ficam de fora do `app.asar`.

## Resumo

electron-vite + electron-builder como base. No renderer: React 19, shadcn/ui + Tailwind, TanStack Query/Table/Router, react-hook-form + zod e Recharts. Um núcleo Node (`src/core/`) com services e **SQLite via better-sqlite3 + Drizzle** em `userData`, exposto por um contrato único (`src/shared/api.ts`) que o renderer acessa por IPC tipado através do preload e que outros canais (MCP, CLI) poderão reaproveitar.
