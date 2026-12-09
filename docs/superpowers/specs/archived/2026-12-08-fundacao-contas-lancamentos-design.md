# Design — Fundação + Contas e Lançamentos

Data: 2026-12-08 · Base: [ARCHITECTURE.md](../../../../ARCHITECTURE.md)

## Intenção

O MutumCash é um app desktop de finanças pessoais no estilo Organizze que roda 100% local. Hoje o repositório tem só o template de demonstração do electron-vite (React 19 + TS, electron-builder).

Esta entrega coloca de pé a arquitetura descrita no `ARCHITECTURE.md` e prova que ela funciona com **um fluxo completo de ponta a ponta: contas e lançamentos**. O objetivo é validar a stack (renderer → preload → IPC → service → SQLite) antes de entrar nas regras de negócio difíceis (cartões/faturas, parcelamento, recorrência).

Esta é a **etapa 1 de 3**. As etapas 2 (backup e restauração) e 3 (operar o app por IA via MCP + CLI) vêm depois, cada uma com design próprio (ver [Próximas etapas](#próximas-etapas)). Esta etapa já prepara o terreno para elas: **toda operação do usuário existe num único núcleo** (contrato + services sem dependência do Electron), do qual a tela, o MCP e a CLI são apenas canais.

## Objetivos

1. Instalar e configurar toda a stack do renderer: Tailwind v4, shadcn/ui, React Router (HashRouter), TanStack Query, TanStack Table, react-hook-form + zod, Zustand, date-fns (ptBR), lucide-react.
2. Banco SQLite local (`better-sqlite3` + Drizzle) em `userData/mutumcash.db`, com migrações geradas pelo drizzle-kit e aplicadas na inicialização.
3. Schema completo do modelo de dados do `ARCHITECTURE.md` (seção 5), mesmo para as tabelas que ainda não têm tela.
4. Contrato de IPC tipado em `src/shared/`, com validação zod no main.
5. Layout do app (menu lateral) e três telas: **Visão geral**, **Contas** e **Lançamentos**.
6. CRUD de contas e de lançamentos (receita/despesa), com saldos calculados.
7. Testes: services e repositories com Vitest em SQLite `:memory:`; utilitários de dinheiro.
8. **Núcleo independente do Electron** (`src/core/`): banco, services e o mapa operação → handler não importam `electron`. O main só conecta esse núcleo ao IPC. As etapas 2 e 3 reutilizam o núcleo sem mudanças.
9. **Cada operação do contrato tem descrição em português e marcação de destrutiva**, prontas para virar ferramentas MCP e comandos CLI.
10. **A tela se atualiza quando os dados mudam por fora** (por outro processo, como o futuro `MutumCash --mcp`).

## Fora do escopo (não fazer agora)

- Telas e regras de cartões de crédito, faturas, parcelamento, recorrência, orçamentos, tags e transferências. **As tabelas existem no schema, mas nada as usa.**
- Backup e restauração (etapa 2) e MCP/CLI (etapa 3).
- Gráficos (Recharts), importação OFX/CSV, exportação CSV, criptografia do banco.
- Testes E2E com Playwright.
- Multi-moeda: tudo em BRL.
- Internacionalização: a UI é só em português.

## Anti-objetivos (seria um fracasso mesmo funcionando)

- Valores em ponto flutuante em qualquer camada. Dinheiro é sempre **inteiro em centavos**, do banco até a formatação.
- O renderer acessando Node, o banco ou o `ipcRenderer` genérico. Ele só vê `window.api` com as operações do contrato.
- Saldo armazenado como valor pronto que pode divergir dos lançamentos. Saldo é sempre `SUM` em SQL.
- Regra de negócio escrita dentro de handler de IPC ou de componente React. Se uma regra não está no núcleo, a IA não a respeita.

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
  shared/                  usado por core, main, preload e renderer (sem Node, sem Electron)
    api.ts                 contrato: nome → { description, input: zod, destructive, tipo de saída }
    schemas/               account.ts, transaction.ts (zod)
    money.ts               parse/format de centavos
    errors.ts              AppError { code, message }
  core/                    núcleo: Node puro, NUNCA importa 'electron'
    db/
      schema.ts            tabelas Drizzle (modelo completo)
      client.ts            openDb(path, migrationsFolder) → instância Drizzle; PRAGMAs; migrações; seed
    services/              accounts.ts, transactions.ts, categories.ts, summary.ts (regras + consultas)
    handlers.ts            mapa operação → (db, input validado) => saída; checado contra api.ts
    invoke.ts              invoke(db, nome, inputBruto): valida com zod, chama o handler, normaliza erros
    watch.ts               detecta escritas de outros processos (PRAGMA data_version)
  main/
    index.ts               cria a janela; abre o banco (caminhos do Electron); registra o IPC
    ipc.ts                 um ipcMain.handle por operação → core/invoke; repassa "dados mudaram"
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

O `@shared/*` vira alias (`electron.vite.config.ts` para main, preload e renderer; `paths` nos dois tsconfigs, e `src/shared/**/*` nos `include`). `src/core/**/*` entra só no `tsconfig.node.json`. O renderer nunca importa `core/`.

Para garantir que o núcleo não dependa do Electron, um teste (ou regra do oxlint) falha se algum arquivo em `src/core/` importar `electron`.

### Banco de dados

`core/db/client.ts` abre o arquivo com `better-sqlite3`, aplica `journal_mode = WAL`, `foreign_keys = ON` e `busy_timeout = 5000` (mais de um processo pode escrever: app e, na etapa 3, o MCP), roda as migrações e o seed, e devolve a instância Drizzle. Em testes, abre `:memory:`. Quem chama passa o caminho do banco e da pasta de migrações. O núcleo não sabe nada sobre `app.getPath`.

**Migrações:** `drizzle-kit generate` grava SQL em `drizzle/`. Na inicialização, `migrate(db, { migrationsFolder })`. O main passa como pasta `join(app.getAppPath(), 'drizzle')` em dev e `join(process.resourcesPath, 'drizzle')` empacotado (`extraResources` no `electron-builder.yml`). O `better-sqlite3` entra em `asarUnpack`.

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

### Contrato de operações (`src/shared/api.ts`)

Cada operação é declarada uma vez, com:

- `description`: frase em português sobre o que a operação faz, escrita para ser lida por uma IA. Exemplo: "Cria um lançamento de receita ou despesa numa conta. Valores em centavos."
- `input`: schema zod, com `.describe()` nos campos que não forem óbvios (por exemplo, `amountCents`: "valor em centavos, sempre positivo; o tipo define se soma ou subtrai").
- `destructive`: `true` para `accounts.delete` e `transactions.delete`.
- o tipo de saída (TypeScript).

`core/handlers.ts` precisa ter um handler para cada operação. O TypeScript acusa falta ou sobra. Hoje só o IPC consome isso; na etapa 3, o MCP e a CLI vão gerar ferramentas e comandos a partir dessa mesma lista (o zod 4 converte o `input` em JSON Schema com `z.toJSONSchema`).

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

**Erros:** `core/invoke.ts` captura exceções e devolve `{ ok: false, error: { code, message } }`. O wrapper do preload transforma isso em exceção no renderer, para o TanStack Query tratar. Códigos: `VALIDATION`, `NOT_FOUND`, `CONFLICT`. Mensagens em português, prontas para exibir (e para a IA ler, na etapa 3).

### Mudanças feitas por fora

`core/watch.ts` consulta `PRAGMA data_version` a cada ~1 s. Esse valor só muda quando **outra conexão** grava no banco. Quando muda, o main envia o evento `data:changed` ao renderer. O preload expõe `window.api.onDataChanged(cb)` (fora da lista de operações, só leitura), e o renderer invalida todas as queries. As mudanças feitas pela própria tela continuam invalidando as queries diretamente, sem esperar o evento.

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
- **invoke:** entrada inválida (`VALIDATION`), operação inexistente, erro de regra (`CONFLICT`/`NOT_FOUND`) e sucesso, sem Electron.
- **Contrato:** toda operação tem `description` não vazia e o `input` converte para JSON Schema sem erro.
- **watch:** com duas conexões no mesmo arquivo temporário, uma escrita pela segunda conexão dispara o aviso na primeira; escrita pela própria conexão não dispara.
- **Núcleo sem Electron:** nenhum arquivo em `src/core/` importa `electron`.
- Cada teste usa um banco `:memory:` novo com as migrações aplicadas (exceto o do watch, que usa arquivo temporário).

### Critérios de aceite

- `npm run typecheck`, `npm run lint` e `npm test` passam.
- `npm run dev` abre o app; é possível criar uma conta, lançar receitas e despesas, marcar como pago, trocar de mês e ver os saldos e totais corretos; os dados continuam lá depois de fechar e reabrir o app.
- `npm run build:unpack` gera um app que abre, cria o banco e aplica as migrações fora do modo dev.

## Próximas etapas

Registradas aqui para orientar a etapa 1. Cada uma terá design curto próprio antes de ser implementada.

### Etapa 2: backup e restauração

- **Backup:** um único `.zip` (lib `fflate`, JS puro) com uma cópia consistente do banco (`db.backup()` do better-sqlite3, segura com o app aberto) e um `manifest.json` (versão do app, versão do schema, data). Nome padrão: `mutumcash-backup-AAAA-MM-DD-HHmm.zip`, salvo onde o usuário escolher.
- **Restauração:** o usuário escolhe o `.zip`.
  - O app recusa backup de versão de schema mais nova que a sua; backup mais antigo é aceito e migrado.
  - Antes de substituir os dados, grava automaticamente um backup de segurança dos dados atuais.
  - Fecha o banco, troca o arquivo, reabre, aplica as migrações e atualiza a tela.
- Anexos futuros entram no mesmo zip.
- Backup vira uma operação do núcleo (disponível para a IA). Restauração **não** é exposta à IA.

### Etapa 3: operar o app por IA (MCP + CLI)

Um único servidor MCP, gerado a partir do contrato (SDK oficial `@modelcontextprotocol/sdk`), com cada operação virando uma ferramenta (`description`, JSON Schema do `input`, `destructiveHint` quando `destructive`). Dois transportes e uma CLI:

1. **stdio:** `MutumCash --mcp` roda o app sem janela e fala MCP pelo stdin/stdout. Funciona com o app aberto ou fechado. Atende Claude Desktop, Claude Code, Codex CLI, Cursor, VS Code, Gemini CLI, LM Studio, Jan etc. Usa o próprio binário, por isso funciona com o fuse `runAsNode: false`.
2. **HTTP local (Streamable HTTP):** ligado por uma opção nas configurações do app, escuta só em `127.0.0.1`, exige token gerado pelo app e mostra a URL e o token para copiar. Atende clientes que só aceitam URL, como o Open WebUI (sobre Ollama).
3. **CLI:** `MutumCash --cli <operação> --json '{...}'` (ou flags geradas do schema), para scripts e agentes de terminal.

Limite conhecido: o ChatGPT (app/web) só aceita servidores MCP acessíveis pela internet. Não haverá suporte oficial a túnel, por se tratar de dados financeiros; o Codex CLI é a alternativa local da OpenAI.

## Deixado para quem implementar

- Componentes shadcn exatos e detalhes visuais, dentro do layout acima.
- Organização interna dos services e queries Drizzle.
- Nomes dos arquivos de teste e helpers.
