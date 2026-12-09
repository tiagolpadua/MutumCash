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
- **Rotas:** **TanStack Router** ou **React Router**, no modo _hash_ ou _memory_, porque o histórico normal do navegador não funciona com `file://`.

## 2. Bibliotecas da interface (renderer)

| Função               | Recomendação                                                                                                                     | Observação                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Componentes          | **shadcn/ui** (Radix + Tailwind)                                                                                                 | O código dos componentes fica no projeto e pode ser personalizado à vontade. Traz Calendar, Dialog, Sheet, Command e Data Table. |
| Estilo               | **Tailwind CSS v4** (`@tailwindcss/vite`)                                                                                        |                                                                                                                                  |
| Tabelas (extratos)   | **TanStack Table** + **TanStack Virtual**                                                                                        | A virtualização mantém a lista leve mesmo com milhares de lançamentos.                                                           |
| Gráficos             | **Recharts** (via shadcn/charts)                                                                                                 | Pizza por categoria, evolução do saldo, receita vs. despesa.                                                                     |
| Formulários          | **react-hook-form** + **zod**                                                                                                    | Os mesmos schemas zod validam no main (ver seção 4).                                                                             |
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
│ chama window.api.transactions.list(...)  │
└───────────────┬──────────────────────────┘
                │ contextBridge (preload)
                │ API tipada, um canal por operação
┌───────────────▼──────────── main ────────┐
│ ipcMain.handle → valida (zod) → service  │
│ services (regras: fatura, parcelas,      │
│           recorrência, saldo)            │
│ repositories (Drizzle) → better-sqlite3  │
└──────────────────────────────────────────┘
```

- **O renderer nunca acessa o banco diretamente.** Mantenha `contextIsolation: true` e `nodeIntegration: false`. Ative `sandbox: true` quando a API do preload estiver definida; o template veio com `sandbox: false`.
- O **preload** expõe uma API pequena e tipada. Os tipos e schemas zod ficam em `src/shared/`, usados pelos dois lados.
- Opcionalmente, **electron-trpc** dá tipagem de ponta a ponta sem escrever cada canal de IPC à mão.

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
  main/        index.ts, ipc/, services/, db/ (schema.ts, client.ts, migrations/)
  preload/     index.ts, index.d.ts
  renderer/    index.html
    src/       main.tsx, App.tsx, routes/, components/ (ui/ = shadcn), features/, lib/
  shared/      types.ts, schemas/ (zod), money.ts
```

`src/main/`, `src/preload/` e `src/renderer/` já existem (vindos do template do electron-vite). `src/shared/` e as subpastas do main ainda serão criadas; ao criar `src/shared/`, inclua essa pasta nos `include` do `tsconfig.node.json` e do `tsconfig.web.json`.

## Resumo

electron-vite + electron-builder como base. No renderer: React 19, shadcn/ui + Tailwind, TanStack Query/Table/Router, react-hook-form + zod e Recharts. No main: services e um banco **SQLite via better-sqlite3 + Drizzle** em `userData`, acessado pelo renderer apenas por IPC tipado através do preload.
