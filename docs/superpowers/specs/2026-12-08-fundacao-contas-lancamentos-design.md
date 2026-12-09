# Design — Fundação + Contas e Lançamentos

Data: 2026-12-08 · Base: [ARCHITECTURE.md](../../../ARCHITECTURE.md)

## Intenção

O MutumCash é um app desktop de finanças pessoais no estilo Organizze que roda 100% local. Hoje o repositório tem só o template de demonstração do electron-vite (React 19 + TS, electron-builder).

Esta entrega coloca de pé a arquitetura descrita no `ARCHITECTURE.md` e prova que ela funciona com **um fluxo completo de ponta a ponta: contas e lançamentos**. O objetivo é validar a stack (renderer → preload → IPC → service → SQLite) antes de entrar nas regras de negócio difíceis (cartões/faturas, parcelamento, recorrência).

## Objetivos

1. Instalar e configurar toda a stack do renderer: Tailwind v4, shadcn/ui, React Router (HashRouter), TanStack Query, TanStack Table, react-hook-form + zod, Zustand, date-fns (ptBR), lucide-react.
2. Banco SQLite local (`better-sqlite3` + Drizzle) em `userData/mutumcash.db`, com migrações geradas pelo drizzle-kit e aplicadas na inicialização.
3. Schema completo do modelo de dados do `ARCHITECTURE.md` (seção 5), mesmo para as tabelas que ainda não têm tela.
4. Contrato de IPC tipado em `src/shared/`, com validação zod no main.
5. Layout do app (menu lateral) e três telas: **Visão geral**, **Contas** e **Lançamentos**.
6. CRUD de contas e de lançamentos (receita/despesa), com saldos calculados.
7. Testes: services e repositories com Vitest em SQLite `:memory:`; utilitários de dinheiro.

## Fora do escopo (não fazer agora)

- Telas e regras de cartões de crédito, faturas, parcelamento, recorrência, orçamentos, tags e transferências. **As tabelas existem no schema, mas nada as usa.**
- Gráficos (Recharts), importação OFX/CSV, backup/exportação, criptografia do banco.
- Testes E2E com Playwright.
- Multi-moeda: tudo em BRL.
- Internacionalização: a UI é só em português.

## Anti-objetivos (seria um fracasso mesmo funcionando)

- Valores em ponto flutuante em qualquer camada. Dinheiro é sempre **inteiro em centavos**, do banco até a formatação.
- O renderer acessando Node, o banco ou o `ipcRenderer` genérico. Ele só vê `window.api` com as operações do contrato.
- Saldo armazenado como valor pronto que pode divergir dos lançamentos. Saldo é sempre `SUM` em SQL.

## Restrições

- Electron 45.6.2 (ABI 150), TypeScript 6, electron-vite 6, Vite 8, React 19. Lint e formatação com oxlint/oxfmt (`npm run lint`), sem ESLint/Prettier.
- `better-sqlite3` (13.x) é nativo e compilado para o ABI do Electron pelo `postinstall` (`electron-builder install-app-deps`). Se não houver binário pronto para o Electron 45, ele compila localmente (exige Xcode Command Line Tools no macOS).
- **Testes:** pelo mesmo motivo, o `better-sqlite3` não carrega no Node comum. O Vitest roda com o binário do Electron em modo Node:
  `ELECTRON_RUN_AS_NODE=1 electron ./node_modules/vitest/vitest.mjs run` (script `npm test`).
- TypeScript 6 não aceita `baseUrl`; use `paths` relativos.
- O `ELECTRON_RUN_AS_NODE` **não** pode estar definido ao rodar `npm run dev` (problema conhecido de terminais dentro do VS Code).

## Abordagens consideradas

**IPC tipado**

- **Escolhida: contrato próprio.** `src/shared/api.ts` declara cada operação com seu schema zod de entrada e o tipo de saída. O preload gera `window.api` a partir dessa lista; o main registra um `ipcMain.handle` por operação e valida a entrada. Pequeno, sem dependência extra, tipado de ponta a ponta.
- Descartada: **electron-trpc**. Traz o tRPC inteiro para cerca de 10 operações, e o adaptador historicamente demora a acompanhar as versões do tRPC.

**Rotas**

- **Escolhida: React Router (v8) com HashRouter.** Simples e suficiente para três telas; o hash funciona com `file://` em produção.
- Descartada: **TanStack Router**. As rotas tipadas por arquivo exigem plugin de geração de código, e só compensam com muitas telas.

**Escopo dos lançamentos**

- **Escolhido:** receita e despesa por conta, sem transferências.
- Descartado por ora: incluir transferências (é a primeira regra de negócio de verdade e aumenta o escopo).

## Design

### Estrutura de pastas

```
src/
  shared/                  usado por main, preload e renderer
    api.ts                 contrato: nome da operação → { input: zod, output: tipo }
    schemas/               account.ts, transaction.ts (zod)
    money.ts               parse/format de centavos
  main/
    index.ts               cria a janela; abre o banco; roda migrações; registra o IPC
    db/
      schema.ts            tabelas Drizzle (modelo completo)
      client.ts            openDb(path) → instância Drizzle; PRAGMAs
      migrate.ts           aplica as migrações a partir da pasta drizzle/
    services/              accounts.ts, transactions.ts, categories.ts (regras + consultas)
    ipc/register.ts        liga o contrato aos services
  preload/
    index.ts               expõe window.api gerada do contrato
    index.d.ts             declara window.api com os tipos do contrato
  renderer/src/
    main.tsx, App.tsx      providers (QueryClient, Router) + layout
    routes/                overview.tsx, accounts.tsx, transactions.tsx
    components/ui/         componentes do shadcn
    components/            AppSidebar, MonthPicker, MoneyInput, AccountForm, TransactionForm
    lib/api.ts             hooks do TanStack Query sobre window.api
    lib/utils.ts           cn() do shadcn
    stores/ui.ts           Zustand: mês selecionado, conta filtrada
drizzle/                   migrações SQL geradas (versionadas)
drizzle.config.ts
```

Remover a demo do template (`Versions.tsx`, `electron.svg`, `wavy-lines.svg`, `base.css`, `main.css`), o handler `ping` e a `electronAPI` genérica exposta no preload.

O `@shared/*` vira alias (`electron.vite.config.ts` para main, preload e renderer; `paths` nos dois tsconfigs, e `src/shared/**/*` nos `include`).

### Banco de dados

`client.ts` abre o arquivo com `better-sqlite3`, aplica `journal_mode = WAL` e `foreign_keys = ON` e devolve a instância Drizzle. Em testes, abre `:memory:`.

**Migrações:** `drizzle-kit generate` grava SQL em `drizzle/`. Na inicialização, `migrate(db, { migrationsFolder })`, onde a pasta é `join(app.getAppPath(), 'drizzle')` em dev e `join(process.resourcesPath, 'drizzle')` empacotado (`extraResources` no `electron-builder.yml`). O `better-sqlite3` entra em `asarUnpack`.

**Schema** (ids `integer` autoincrement; datas de lançamento como texto `YYYY-MM-DD`; `created_at`/`updated_at` como texto ISO; valores em centavos `integer`):

| Tabela                     | Colunas principais                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`                 | `name`, `type` (`checking`/`savings`/`wallet`/`investment`/`other`), `initial_balance_cents`, `color`, `archived` (bool)                                                                                                                                                                                                                          |
| `categories`               | `name`, `kind` (`income`/`expense`), `parent_id` → categories, `color`, `icon`                                                                                                                                                                                                                                                                    |
| `credit_cards`             | `name`, `limit_cents`, `closing_day`, `due_day`, `payment_account_id` → accounts, `archived`                                                                                                                                                                                                                                                      |
| `invoices`                 | `credit_card_id`, `reference_month` (`YYYY-MM`), `closing_date`, `due_date`, `paid`                                                                                                                                                                                                                                                               |
| `recurrences`              | `frequency` (`monthly`/`weekly`/`yearly`), `interval`, `start_date`, `end_date`                                                                                                                                                                                                                                                                   |
| `transactions`             | `kind` (`income`/`expense`), `description`, `amount_cents` (sempre positivo), `date`, `paid`, `account_id` → accounts (nullable), `invoice_id` → invoices (nullable), `category_id` → categories (nullable), `notes`, `installment_group_id`, `installment_number`, `installment_total`, `recurrence_id` → recurrences, `transfer_id` → transfers |
| `transfers`                | `created_at` (agrupa as duas pernas)                                                                                                                                                                                                                                                                                                              |
| `budgets`                  | `category_id`, `month` (`YYYY-MM`), `limit_cents`; único por (categoria, mês)                                                                                                                                                                                                                                                                     |
| `tags`, `transaction_tags` | `name` único; pares (transaction_id, tag_id)                                                                                                                                                                                                                                                                                                      |

Restrição `CHECK`: exatamente um entre `account_id` e `invoice_id` preenchido. Índices em `transactions(account_id, date)` e `transactions(date)`.

**Seed na primeira execução** (quando `categories` está vazia): categorias padrão.

- Despesa: Alimentação, Moradia, Transporte, Saúde, Educação, Lazer, Compras, Contas e serviços, Outros.
- Receita: Salário, Investimentos, Outros.

Não cria contas automaticamente.

### Regras de negócio

- **Sinal:** `amount_cents` é sempre positivo; o sinal vem de `kind` (receita soma, despesa subtrai).
- **Saldo atual da conta** = `initial_balance_cents` + Σ receitas pagas − Σ despesas pagas, considerando todos os lançamentos pagos da conta, inclusive os com data futura.
- **Saldo previsto ao fim do mês selecionado** _(decisão do builder-check)_ = `initial_balance_cents` + Σ (com sinal) de **todos** os lançamentos da conta, pagos ou não, com `date` ≤ último dia do mês selecionado. Para um mês passado, isso é o saldo ao fim daquele mês; para o mês atual, é o saldo esperado ao fechar o mês.
- **Resumo do mês** (por conta ou geral): total de receitas, total de despesas e resultado (receitas − despesas), considerando lançamentos com `date` dentro do mês, pagos ou não.
- **Contas arquivadas** _(decisões do builder-check)_:
  - Não aparecem nos seletores de conta e ficam **fora** do `totalBalanceCents` e do `projectedBalanceCents` gerais.
  - Seus lançamentos continuam listados em "Todas" e **entram** em `incomeCents`/`expenseCents`/`resultCents` do resumo do mês, para que os totais batam com as linhas exibidas.
  - `transactions.create` rejeita conta arquivada (`VALIDATION`, "Esta conta está arquivada"). `transactions.update` aceita manter a conta arquivada que o lançamento já tem, mas rejeita mover para outra conta arquivada.
  - No formulário de edição, o seletor de conta inclui a conta arquivada atual do lançamento, marcada como "(arquivada)".
- **Saldo inicial negativo é permitido** _(decisão do builder-check)_, para contas no cheque especial. O `MoneyInput` do formulário de conta tem uma alternância de sinal (−/+); o de lançamento não, porque `amount_cents` é sempre positivo (`> 0`). O `money.ts` formata e converte valores negativos (`-R$ 1.234,56`).
- **Excluir conta** só é permitido sem lançamentos; caso contrário, retorna erro sugerindo arquivar.
- **Categoria** do lançamento precisa ter o mesmo `kind` do lançamento (validado no service).

### Contrato de IPC (`src/shared/api.ts`)

| Operação                  | Entrada                                                                          | Saída                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `accounts.list`           | `{ includeArchived?: boolean }`                                                  | contas com `currentBalanceCents`                                                       |
| `accounts.create`         | `{ name, type, initialBalanceCents, color? }`                                    | conta                                                                                  |
| `accounts.update`         | `{ id, ...campos }`                                                              | conta                                                                                  |
| `accounts.archive`        | `{ id, archived }`                                                               | conta                                                                                  |
| `accounts.delete`         | `{ id }`                                                                         | `void` (erro se houver lançamentos)                                                    |
| `categories.list`         | `{ kind? }`                                                                      | categorias                                                                             |
| `transactions.list`       | `{ month: 'YYYY-MM', accountId? }`                                               | lançamentos do mês, ordenados por data desc, com nome da conta e categoria             |
| `transactions.create`     | `{ kind, description, amountCents, date, paid, accountId, categoryId?, notes? }` | lançamento                                                                             |
| `transactions.update`     | `{ id, ...campos }`                                                              | lançamento                                                                             |
| `transactions.togglePaid` | `{ id }`                                                                         | lançamento                                                                             |
| `transactions.delete`     | `{ id }`                                                                         | `void`                                                                                 |
| `summary.month`           | `{ month, accountId? }`                                                          | `{ incomeCents, expenseCents, resultCents, totalBalanceCents, projectedBalanceCents }` |

**Erros:** o handler captura exceções e devolve `{ ok: false, error: { code, message } }`. O wrapper do preload transforma isso em exceção no renderer, para o TanStack Query tratar. Códigos: `VALIDATION`, `NOT_FOUND`, `CONFLICT`. Mensagens em português, prontas para exibir.

### Interface

Layout: menu lateral fixo (shadcn Sidebar) com **Visão geral**, **Contas** e **Lançamentos**. No topo do conteúdo, um seletor de mês (`‹ dezembro de 2026 ›`) compartilhado via Zustand. O mês inicial é o atual.

```
┌────────────┬───────────────────────────────────────────────┐
│ MutumCash  │  ‹  dezembro de 2026  ›                       │
│            ├───────────────────────────────────────────────┤
│ ◉ Visão    │  Receitas      Despesas      Resultado        │
│   geral    │  R$ 8.500,00   R$ 3.210,45   R$ 5.289,55      │
│ ○ Contas   │                                               │
│ ○ Lança-   │  Saldo atual R$ 12.340,10 · Previsto R$ ...   │
│   mentos   │                                               │
│            │  Contas                                       │
│            │  Nubank ............... R$ 4.120,00           │
│            │  Carteira ............. R$   220,10           │
└────────────┴───────────────────────────────────────────────┘
```

- **Visão geral:** cards de receitas, despesas e resultado do mês; saldo atual e previsto ao fim do mês; lista de contas com o saldo de cada uma; os 5 lançamentos mais recentes **do mês selecionado** (reusa `transactions.list`, sem operação nova).
- **Contas:** tabela (nome, tipo, saldo atual) com ações editar, arquivar/desarquivar e excluir; botão "Nova conta" abre um Dialog com o formulário; alternância "mostrar arquivadas".
- **Lançamentos:** filtro por conta (Select com "Todas"); tabela TanStack (data, descrição, categoria, conta, valor colorido verde/vermelho, checkbox de pago); rodapé com os totais do mês; botões "Nova receita" e "Nova despesa" abrem um Sheet com o formulário; clicar na linha abre o mesmo Sheet para edição; excluir via menu da linha com AlertDialog de confirmação.
- **Formulário de lançamento:** descrição, valor (`MoneyInput`), data (Calendar em popover, ptBR), conta, categoria filtrada pelo `kind`, pago (padrão: marcado se a data ≤ hoje), observações.
- **MoneyInput:** o usuário digita só números e o valor preenche da direita (`1` → R$ 0,01; `1234` → R$ 12,34), guardado como inteiro em centavos.
- **Estados vazios:** "Nenhuma conta ainda — crie a primeira" com botão; "Nenhum lançamento neste mês".
- **Feedback:** toasts (shadcn Sonner) para salvar, excluir e erros vindos do IPC.
- **Tema:** claro/escuro seguindo o sistema (shadcn com `class` em `<html>`, atualizado via `matchMedia`).

Após cada mutação, invalidar as queries `accounts`, `transactions` e `summary`.

### Segurança

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Com sandbox, o preload não pode dar `require` em pacotes do `node_modules`, então o preload é empacotado (bundle) pelo electron-vite: configurar o preload para **não** externalizar dependências e não usar `@electron-toolkit/preload`.
- Manter a CSP do `index.html`.
- Só os canais do contrato são expostos.

### Testes

- `npm test` roda o Vitest via Electron em modo Node (ver Restrições).
- **Services:** criar, listar, editar e excluir contas e lançamentos; cálculo dos saldos atual e previsto e do resumo do mês, incluindo lançamentos não pagos, futuros e de contas arquivadas; exclusão bloqueada de conta com lançamentos; validação do `kind` da categoria; seed de categorias idempotente.
- **money.ts:** formatação pt-BR, parse de dígitos, valores negativos, valores grandes e zero.
- **Contas arquivadas:** fora do saldo total e do previsto; dentro do resumo do mês; criação de lançamento rejeitada; edição mantendo a mesma conta arquivada aceita.
- **IPC:** um teste do `register.ts` com um `ipcMain` falso, cobrindo entrada inválida (`VALIDATION`) e sucesso.
- Cada teste usa um banco `:memory:` novo com as migrações aplicadas.

### Critérios de aceite

- `npm run typecheck`, `npm run lint` e `npm test` passam.
- `npm run dev` abre o app; é possível criar uma conta, lançar receitas e despesas, marcar como pago, trocar de mês e ver os saldos e totais corretos; os dados continuam lá depois de fechar e reabrir o app.
- `npm run build:unpack` gera um app que abre, cria o banco e aplica as migrações fora do modo dev.

## Deixado para quem implementar

- Componentes shadcn exatos e detalhes visuais, dentro do layout acima.
- Organização interna dos services e queries Drizzle.
- Nomes dos arquivos de teste e helpers.
