# MCP integrado (IA local) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O próprio executável do MutumCash serve MCP por stdio (`--mcp`) e uma CLI (`--cli`), expondo toda operação do contrato como ferramenta, mais três operações novas para lançar em lote e analisar o histórico.

**Architecture:** O servidor MCP e a CLI moram em `src/core` (Node puro) e são geradas por iteração sobre `api` → `invoke`. O main lê `process.argv`: sem flags abre o app como hoje; com `--mcp`/`--cli` não cria janela, abre o banco, adquire uma trava de agente e roda o canal. O restore do backup recusa enquanto houver trava viva.

**Tech Stack:** Electron 45 (main), TypeScript 6, zod 4 (`z.toJSONSchema`), `@modelcontextprotocol/sdk` 1.x (`Server` de baixo nível, `StdioServerTransport`, `InMemoryTransport`), better-sqlite3 + Drizzle, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-mcp-ia-local-design.md`

## Global Constraints

- Parte de um `main` que **já contém o `feat/i18n` e o backup** (Task 0 confere). Nomes de dinheiro `*Minor`; descrições do contrato e `.describe()` em inglês, sem acentos (teste existente em `tests/shared/contract.test.ts`); erros do core `AppError(code, key, params)`; `Result` de erro `{ code, key, params, message }`.
- `src/core` e `src/shared` nunca importam `electron` (teste `tests/core/no-electron.test.ts`).
- Não mudar o fuse `runAsNode: false`.
- Nome de ferramenta MCP: `^[a-zA-Z0-9_-]{1,64}$` (operação com `.` → `_`).
- No modo `--mcp`, nada além do protocolo no stdout; logs no stderr.
- Nenhuma porta de rede. Restore continua fora do contrato.
- Toda chave i18n nova existe em `en`, `pt-BR` e `es`.
- `npm run verify` passa ao fim de cada task (typecheck + `oxlint --deny-warnings` + oxfmt + cobertura ≥ 80%). Arquivos novos de `src/main` testados entram na cobertura; `src/main/index.ts` e `paths.ts` continuam excluídos.
- Mensagens de commit terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A IA manda valor em reais com casas decimais (`45.9`) ou como string (`"4590"`) → erro de validação com `params.field = 'amountMinor'`, nunca crash nem arredondamento silencioso. Teste na Task 6.
2. Texto de busca com `%` ou `_` (ex.: "50% off") → casa literalmente, não como curinga do `LIKE`. Teste na Task 3.
3. Período invertido (`from` > `to`) em `search` e `groupBy` → `VALIDATION` com chave `validation.rangeInverted`, não lista vazia silenciosa. Testes nas Tasks 3 e 4.
4. Ferramenta inexistente chamada pela IA (`foo_bar`) → `isError: true` com `errors.unknownOperation`, sem derrubar o servidor. Teste na Task 6.
5. Cliente de IA fecha (stdin termina) → banco fechado e trava removida; um restore logo depois é permitido. Teste na Task 9.

---

### Task 0: Pré-condições

**Files:** nenhum.

- [ ] **Step 1:** `git fetch && git rebase main` neste branch. Confirmar que existem `src/shared/i18n.ts`, `src/core/services/settings.ts`, `src/core/context.ts`, `src/core/services/backup.ts`, `src/main/backup.ts`.
- [ ] **Step 2:** Se o backup **não** estiver no `main`: seguir sem ele; pular a Task 8 e os trechos de `HandlerContext`/restore pendente da Task 9 (marcados "(backup)"), e anotar no PR que entram com o backup. Se o i18n não estiver: parar e avisar o Tiago (o plano depende dele).
- [ ] **Step 3:** `npm ci && npm run verify` → PASS antes de qualquer mudança.

---

### Task 1: Pré-requisitos de concorrência (watch + transações imediatas)

**Files:**

- Modify: `src/core/watch.ts`, `src/core/services/accounts.ts`, `src/core/services/transactions.ts`
- Test: `tests/core/watch.test.ts`, `tests/core/accounts.test.ts`, `tests/core/transactions.test.ts`

**Interfaces:**

- Produces: `watchExternalChanges(db, onChange, intervalMs?)` com a mesma assinatura; agora robusta.

- [ ] **Step 1: Testes que falham**
  - `watch`: com fake timers e um `db` falso cujo `$client` tem `open: true` e `pragma` que lança `Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' })` uma vez e depois devolve valores crescentes → `onChange` ainda é chamado no tique seguinte à mudança.
  - `watch`: `onChange` que lança na primeira mudança → a segunda mudança ainda chama `onChange`; o erro vai para `console.error` (spy).
  - `watch`: `pragma` lança e `$client.open === false` → timer para (nenhuma chamada a `pragma` depois de avançar 5 s).
  - Para cada um de `updateAccount`, `setAccountArchived`, `deleteAccount`, `updateTransaction`, `toggleTransactionPaid`, `deleteTransaction`: `vi.spyOn(db, 'transaction')`, chamar o service, `expect(spy).toHaveBeenCalledWith(expect.any(Function), { behavior: 'immediate' })`.
- [ ] **Step 2:** `npm test -- tests/core/watch.test.ts tests/core/accounts.test.ts tests/core/transactions.test.ts` → FAIL.
- [ ] **Step 3:** Implementar. Watch: no `catch`, só `clearInterval` se `db.$client.open === false`; senão retorna e tenta no próximo tique; `onChange` em `try/catch` com `console.error`. Services: envolver o corpo (leitura + escrita) em `db.transaction((tx) => …, { behavior: 'immediate' })`, usando `tx` nas consultas internas (seguir o padrão de `src/core/services/settings.ts`).
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `fix(core): resilient watcher and immediate transactions for read-then-write ops`

---

### Task 2: Flag `readOnly` no contrato e `settings.update` destrutiva

**Files:**

- Modify: `src/shared/api.ts`, `tests/shared/contract.test.ts`

**Interfaces:**

- Produces: `OperationDef` com `readOnly: boolean` obrigatório em toda operação. Tasks 3–7 declaram `readOnly` nas operações que criam.

- [ ] **Step 1: Teste que falha** em `contract.test.ts`:
  - `const READ_ONLY = ['accounts.list','categories.list','transactions.list','summary.month','settings.get','backup.list']`; para toda operação, `op.readOnly === READ_ONLY.includes(nome)` (as Tasks 3–4 acrescentam `transactions.search` e `summary.groupBy` à lista).
  - `api['settings.update'].destructive === true`; nenhuma operação é `readOnly && destructive`.
- [ ] **Step 2:** `npm test -- tests/shared/contract.test.ts` → FAIL.
- [ ] **Step 3:** Acrescentar `readOnly: boolean` em `OperationDef` e em cada `defineOp`; `settings.update` → `destructive: true`. Ajustar o teste de contagem de operações existente para o número atual.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(shared): readOnly flag on operations; settings.update is destructive`

---

### Task 3: `transactions.search`

**Files:**

- Modify: `src/shared/api.ts`, `src/shared/schemas/transaction.ts`, `src/core/services/transactions.ts`, `src/core/handlers.ts`, `src/shared/locales/{en,pt-BR,es}.json`
- Test: `tests/core/transactions-search.test.ts`, `tests/shared/contract.test.ts`

**Interfaces:**

- Produces:
  - `transactionSearchSchema` (em `schemas/transaction.ts`): `{ from?: isoDate; to?: isoDate; accountId?: id; categoryId?: id | null; kind?; paid?: boolean; text?: nonEmptyText(200); minMinor?: amountMinor; maxMinor?: amountMinor; limit: int 1..1000 default 200; offset: int ≥ 0 default 0 }` com refine `from <= to` (quando ambos) → mensagem `validation.rangeInverted`, path `['to']`.
  - `interface TransactionSearchResult { items: TransactionRow[]; total: number }`
  - `searchTransactions(db: Db, input: OpParsed<'transactions.search'>): TransactionSearchResult`
  - `api['transactions.search']`: `readOnly: true`, `destructive: false`. Descrição (inglês): busca em qualquer período, filtros, paginação com `total`, valores em unidades menores.
  - Chave nova `validation.rangeInverted`: en "The start date must be on or before the end date"; pt-BR "A data inicial deve ser igual ou anterior à data final"; es "La fecha inicial debe ser igual o anterior a la fecha final".

- [ ] **Step 1: Testes que falham** (`createTestDb()` + `insertTx`), via `invoke(db, 'transactions.search', …)`:
  - sem filtros → todos, ordem `date desc, id desc`, `total` = quantidade;
  - `from`/`to` inclusivos nos dois extremos;
  - `accountId`, `kind`, `paid`, `minMinor`/`maxMinor` (inclusivos) filtram;
  - `categoryId: null` → só sem categoria; `categoryId: 3` → só a 3;
  - `text: 'merc'` casa "Mercado" e um lançamento com `notes: 'mercado livre'` (sem diferenciar maiúsculas);
  - `text: '50%'` casa "Cupom 50% off" e **não** casa "Cupom 500 off" (Review Focus 2);
  - 5 lançamentos, `limit: 2, offset: 2` → 2 itens (3º e 4º), `total: 5`;
  - `limit: 1001` → `VALIDATION`; `from: '2026-12-10', to: '2026-12-01'` → `VALIDATION`, key `validation.rangeInverted` (Review Focus 3);
  - itens trazem `accountName` e `categoryName` como em `transactions.list`.
- [ ] **Step 2:** `npm test -- tests/core/transactions-search.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `searchTransactions` reaproveitando o `select` com joins de `listTransactions` (extrair um helper comum). Texto: `LIKE ? ESCAPE '\'` em `lower(description)` e `lower(coalesce(notes,''))`, escapando `\`, `%` e `_` do termo. `total` com `count(*)` sobre as mesmas condições. Acrescentar `transactions.search` ao `READ_ONLY` do teste de contrato.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(core): transactions.search operation`

---

### Task 4: `summary.groupBy`

**Files:**

- Modify: `src/shared/api.ts`, `src/shared/schemas/transaction.ts`, `src/core/services/summary.ts`, `src/core/handlers.ts`
- Test: `tests/core/summary-groupby.test.ts`, `tests/shared/contract.test.ts`

**Interfaces:**

- Consumes: `validation.rangeInverted` (Task 3).
- Produces:
  - `summaryGroupBySchema`: `{ from: isoDate; to: isoDate; by: 'category' | 'month' | 'account'; kind?; accountId?: id; paid?: boolean }`, mesmo refine de período.
  - `interface GroupTotal { key: number | string | null; label: string | null; incomeMinor: number; expenseMinor: number; resultMinor: number; count: number }`
  - `groupSummary(db: Db, input: OpParsed<'summary.groupBy'>): GroupTotal[]`
  - `api['summary.groupBy']`: `readOnly: true`, `destructive: false`.

- [ ] **Step 1: Testes que falham** (`invoke`):
  - `by: 'category'`: duas despesas em "food" (1000 + 500) e uma sem categoria (300) → `[{ key: <id food>, label: <nome traduzido de food em pt-BR>, expenseMinor: 1500, incomeMinor: 0, resultMinor: -1500, count: 2 }, { key: null, label: null, expenseMinor: 300, … }]` (ordem por despesas desc);
  - `by: 'month'` de 2026-10-01 a 2026-12-31 com lançamentos em out e dez → só `'2026-10'` e `'2026-12'`, em ordem asc, `label` igual ao `key`;
  - `by: 'account'` → `key` = id da conta, `label` = nome;
  - filtros `kind`, `accountId`, `paid` respeitados; sem `paid`, conta pagos e pendentes;
  - lançamento fora do período não entra;
  - período invertido → `validation.rangeInverted`.
- [ ] **Step 2:** `npm test -- tests/core/summary-groupby.test.ts` → FAIL.
- [ ] **Step 3:** Implementar com `GROUP BY` em SQL (`substr(date,1,7)` para mês; left join em categorias/contas para o rótulo). Rótulo de categoria via `displayName(language, name, seedKey)` de `services/categories.ts`, como `listCategories`. Acrescentar ao `READ_ONLY`.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(core): summary.groupBy operation`

---

### Task 5: `transactions.createMany`

**Files:**

- Modify: `src/shared/api.ts`, `src/shared/schemas/transaction.ts`, `src/core/services/transactions.ts`, `src/core/handlers.ts`
- Test: `tests/core/transactions-createmany.test.ts`

**Interfaces:**

- Produces:
  - `transactionCreateManySchema`: `{ items: z.array(transactionCreateSchema).min(1).max(500); dryRun: z.boolean() }` (`dryRun` sem default).
  - `interface CreateManyResult { created: Transaction[]; duplicates: Array<{ index: number; existingIds: number[]; batchIndexes: number[] }> }`
  - `createManyTransactions(db: Db, input: OpParsed<'transactions.createMany'>): CreateManyResult`
  - `api['transactions.createMany']`: `readOnly: false`, `destructive: false`. Descrição deve dizer: tudo-ou-nada, `dryRun: true` não grava, `duplicates` é só aviso.

- [ ] **Step 1: Testes que falham** (`invoke`):
  - 3 itens válidos, `dryRun: false` → `created.length === 3`, banco com 3 lançamentos novos;
  - mesmos itens, `dryRun: true` → `created: []`, banco inalterado;
  - item 1 numa conta arquivada (itens 0 e 2 válidos), `dryRun: false` → `ok: false` e **nenhum** lançamento gravado;
  - item 2 com `amountMinor: 0` → `VALIDATION`, `params.field === 'items.2.amountMinor'`;
  - item com categoria de tipo diferente → erro de regra, nada gravado;
  - lançamento existente (conta 1, expense, 4590, 2026-12-05) e itens `[igual ao existente, novo, cópia do novo]` → `duplicates` = `[{ index: 0, existingIds: [id], batchIndexes: [] }, { index: 1, existingIds: [], batchIndexes: [2] }, { index: 2, existingIds: [], batchIndexes: [1] }]`, nos dois modos; com `dryRun: false` os 3 são gravados mesmo assim;
  - sem `dryRun` → `VALIDATION`; `items: []` e 501 itens → `VALIDATION`.
- [ ] **Step 2:** `npm test -- tests/core/transactions-createmany.test.ts` → FAIL.
- [ ] **Step 3:** Implementar dentro de `db.transaction(…, { behavior: 'immediate' })`: calcular duplicados (consulta por `(accountId, kind, amountMinor, date)` + comparação dentro do lote), depois, se não for `dryRun`, aplicar a mesma validação/inserção de `createTransaction` item a item (extrair o corpo de `createTransaction` para uma função que recebe `tx`). Erro de regra em um item aborta a transação inteira.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(core): transactions.createMany with dry run and duplicate hints`

---

### Task 6: Servidor MCP no core

**Files:**

- Create: `src/core/mcp/tools.ts`, `src/core/mcp/server.ts`, `src/core/mcp/instructions.ts`
- Modify: `package.json` (dependência `@modelcontextprotocol/sdk` em `dependencies`, versão 1.x atual)
- Test: `tests/core/mcp.test.ts`

**Interfaces:**

- Consumes: `invoke(db, name, rawInput, ctx?)`, `HandlerContext` (`src/core/context.ts`, do backup), `api` com `readOnly`.
- Produces:
  - `toolName(op: OpName): string` e `opFromTool(tool: string): OpName | undefined` (`tools.ts`; reverso por tabela construída de `Object.keys(api)`).
  - `listTools(): Tool[]` (tipo `Tool` do SDK) — uma por operação: `name`, `description`, `inputSchema: z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'any' })`, `annotations: { readOnlyHint, destructiveHint, openWorldHint: false }`.
  - `callTool(db: Db, tool: string, args: unknown, ctx?: HandlerContext): CallToolResult` — sucesso: `content: [{ type: 'text', text: JSON.stringify(data) }]`, `structuredContent: isPlainObject(data) ? data : { result: data }`; erro: `isError: true`, `content: [{ type:'text', text: \`${code} (${key}): ${message}\` }]`, `structuredContent: { error }`. Ferramenta desconhecida → `invoke`com nome inexistente (devolve`errors.unknownOperation`).
  - `MCP_INSTRUCTIONS: string` (`instructions.ts`, inglês) cobrindo os 5 pontos da spec (settings_get primeiro e settings_initialize se `null`; unidades menores com `minorDigits` e exemplo 45,90 → 4590; formatos de data/mês e origem dos IDs; roteiro dryRun → prévia → confirmação → gravação; destrutivas pedem confirmação).
  - `createMcpServer(db: Db, getContext?: () => HandlerContext): Server` — `new Server({ name: 'mutumcash', version: <package version> }, { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS })` com handlers de `ListToolsRequestSchema` e `CallToolRequestSchema`.

- [ ] **Step 1: Testes que falham** (cliente do SDK ligado por `InMemoryTransport.createLinkedPair()` a `createMcpServer(createTestDb())`):
  - `listTools` devolve exatamente `Object.keys(api).length` ferramentas e o conjunto de nomes é `Object.keys(api).map(toolName)`;
  - todo nome casa `/^[a-zA-Z0-9_-]{1,64}$/`; `opFromTool(toolName(op)) === op` para todas;
  - annotations: `transactions_delete` e `settings_update` têm `destructiveHint: true`; `settings_get` e `transactions_search` têm `readOnlyHint: true`; `transactions_create` tem os dois `false`;
  - `client.getInstructions()` contém `settings_get` e `dryRun`;
  - `callTool('accounts_create', { name:'Nubank', type:'checking', initialBalanceMinor: 0 })` → sem `isError`, `structuredContent.id` numérico; `accounts_list` → `structuredContent.result` com 1 conta;
  - `transactions_create` com `amountMinor: 45.9` e com `amountMinor: '4590'` → `isError: true`, `structuredContent.error.params.field === 'amountMinor'` (Review Focus 1);
  - `accounts_delete` com id inexistente → `isError`, `error.code === 'NOT_FOUND'`;
  - `callTool('foo_bar', {})` → `isError`, `error.key === 'errors.unknownOperation'`, e uma chamada seguinte a `accounts_list` funciona (Review Focus 4);
  - `backup_list` com `getContext` de um temp dir (backup) → sem `isError`.
- [ ] **Step 2:** `npm test -- tests/core/mcp.test.ts` → FAIL.
- [ ] **Step 3:** `npm install @modelcontextprotocol/sdk@^1` e implementar. Confirmar que `tests/core/no-electron.test.ts` continua passando.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(core): MCP server generated from the operation contract`

---

### Task 7: CLI no core

**Files:**

- Create: `src/core/cli.ts`
- Test: `tests/core/cli.test.ts`

**Interfaces:**

- Consumes: `invoke`, `api`, `HandlerContext`.
- Produces: `runCli(db: Db, args: string[], out: (line: string) => void, ctx?: HandlerContext): number` — devolve o exit code. `args` são os argumentos depois de `--cli` (sem `--db`).
  - `['--list']` → escreve `JSON.stringify([{ name, description, destructive, readOnly }])`, retorna 0.
  - `[op]` ou `[op, json]` → `invoke(db, op, json ? JSON.parse(json) : {}, ctx)`; escreve o `Result` em JSON; 0 se `ok`, 1 se não.
  - JSON inválido ou `args` vazio → escreve `Result` de erro `VALIDATION` com key `validation.invalidInput`, retorna 1 (usa a mensagem em inglês do i18n como `invoke` faz).

- [ ] **Step 1: Testes que falham:** `--list` contém `transactions.createMany` com `readOnly: false`; `accounts.create` válido → 0 e `ok: true`; `accounts.delete` com id inexistente → 1 e `code: 'NOT_FOUND'`; `['accounts.create', '{nope']` → 1 e `key: 'validation.invalidInput'`; `[]` → 1.
- [ ] **Step 2:** `npm test -- tests/core/cli.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat(core): CLI channel over the operation contract`

---

### Task 8: Trava de agente e bloqueio do restore (backup)

**Files:**

- Create: `src/core/agent-lock.ts`
- Modify: `src/main/backup.ts` (ponto de checagem "Stage 3" em `restore`, nova dependência em `BackupDeps`), `src/main/index.ts` (passar a dependência), `src/shared/locales/{en,pt-BR,es}.json`
- Test: `tests/core/agent-lock.test.ts`, `tests/main/backup.test.ts`

**Interfaces:**

- Produces:
  - `agentLockDir(dbPath: string): string` → `${dbPath}.agents`
  - `acquireAgentLock(dbPath: string, pid = process.pid): () => void` — cria a pasta se preciso e `<pid>.lock` com `{ pid, startedAt: ISO }`; devolve `release`, idempotente.
  - `liveAgentLocks(dbPath: string, isAlive: (pid: number) => boolean = pidIsAlive): number[]` — lista pids das travas; apaga as de pid morto; pasta inexistente → `[]`.
  - `pidIsAlive(pid)`: `process.kill(pid, 0)`; `ESRCH` → false; `EPERM` → true.
  - `BackupDeps.liveAgents: () => number[]`; em `index.ts`: `() => liveAgentLocks(dbPath())`.
  - Chave `errors.restoreBlockedByAgent`: en "Close the AI client connected to MutumCash before restoring"; pt-BR "Feche o cliente de IA conectado ao MutumCash antes de restaurar"; es "Cierra el cliente de IA conectado a MutumCash antes de restaurar".

- [ ] **Step 1: Testes que falham:**
  - temp dir: `acquireAgentLock(db, 111)` → `liveAgentLocks(db, () => true)` = `[111]`; `release()` duas vezes não lança e depois a lista é `[]`;
  - trava de pid 222 com `isAlive = (p) => p !== 222` → `[]` e o arquivo foi apagado;
  - `pidIsAlive(process.pid) === true`;
  - controller do backup: `liveAgents: () => [999]` → `restore(token)` devolve `CONFLICT`, key `errors.restoreBlockedByAgent`, nenhum `pre-restore` criado, `relaunch` não chamado; `liveAgents: () => []` → fluxo atual passa.
- [ ] **Step 2:** `npm test -- tests/core/agent-lock.test.ts tests/main/backup.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; substituir o comentário `// Stage 3: refuse here…` pela checagem, antes do backup de segurança.
- [ ] **Step 4:** `npm run verify` → PASS.
- [ ] **Step 5:** Commit `feat: agent lock file; restore refuses while an AI client is connected`

---

### Task 9: Modos `--mcp`/`--cli` no main, docs e fumaça

**Files:**

- Create: `src/main/mode.ts`, `src/main/headless.ts`
- Modify: `src/main/index.ts`, `src/main/backup.ts` (exportar o contexto sem controller), `README.md`, `ARCHITECTURE.md`, `.gitignore` (`.dev-data/`), `vitest.config.mts` (se a inclusão de cobertura for por lista)
- Test: `tests/main/mode.test.ts`, `tests/main/headless.test.ts`

**Interfaces:**

- Consumes: `createMcpServer` (Task 6), `runCli` (Task 7), `acquireAgentLock` (Task 8), `openDb`, `HandlerContext`.
- Produces:
  - `type Mode = { kind: 'app' } | { kind: 'mcp'; db?: string } | { kind: 'cli'; db?: string; args: string[] }`
  - `parseMode(argv: readonly string[]): Mode` — procura `--mcp`/`--cli` em qualquer posição; `--db <caminho>` opcional; `args` = tudo depois de `--cli` exceto `--db` e seu valor; sem flags → `app`.
  - (backup) `handlerContextFromConfig(p: { configFile: string; defaultBackupDir: string; appVersion: string }): HandlerContext` em `src/main/backup.ts`, usada também por `controller.context()`.
  - `interface HeadlessDeps { dbPath: string; migrationsPath: string; pendingRestoreFile?: string; context?: () => HandlerContext; stdin: Readable; stdout: Writable; stderr: (msg: string) => void }`
  - `runHeadless(mode: Exclude<Mode, { kind: 'app' }>, deps: HeadlessDeps): Promise<number>` — resolve com o exit code:
    1. (backup) se `pendingRestoreFile` existe → `stderr('A restore is waiting for MutumCash to be reopened; open the app first.')`, retorna 1 sem abrir o banco;
    2. `openDb` em try/catch → erro vai para `stderr`, retorna 1;
    3. `acquireAgentLock(dbPath)`;
    4. `cli`: `runCli(db, args, (l) => stdout.write(l + '\n'), context?.())` → fecha banco, `release()`, retorna o código;
    5. `mcp`: `createMcpServer(db, context)` conectado a `new StdioServerTransport(stdin, stdout)`; resolve com 0 quando o transporte fechar (stdin `end`/`close`), depois de fechar o banco e `release()`.
  - `index.ts`: `const mode = parseMode(process.argv)` no topo. Se não for `app`: `console.log = console.error`; `app.dock?.hide()`; em `app.whenReady()` chama `runHeadless(mode, { dbPath: mode.db ?? dbPath(), migrationsPath: migrationsPath(), pendingRestoreFile: join(pendingRestoreDir(), 'pending.json'), context, stdin: process.stdin, stdout: process.stdout, stderr: (m) => process.stderr.write(m + '\n') })` e `app.exit(code)`; SIGTERM/SIGINT → `app.exit(0)` (a trava é removida pelo `release` registrado também em `process.on('exit')`). Nada de janela, IPC, watcher ou auto-backup nesse caminho. Se for `app`: comportamento atual.

- [ ] **Step 1: Testes que falham:**
  - `parseMode`: `['/x/electron', '.']` → app; `['/x/MutumCash', '--mcp']` → mcp; `['/x/electron', '.', '--mcp', '--db', '/t/a.db']` → `{ kind:'mcp', db:'/t/a.db' }`; `['/x/MutumCash', '--cli', 'accounts.list', '{}', '--db', '/t/a.db']` → `{ kind:'cli', db:'/t/a.db', args:['accounts.list','{}'] }`; `['/x/MutumCash', '--cli', '--list']` → `args: ['--list']`.
  - `runHeadless` cli com temp db: `accounts.create` → retorna 0, stdout tem `"ok":true`; durante a execução a trava existe (verificar via `out` callback chamando `liveAgentLocks`) e depois não existe.
  - `runHeadless` com `pendingRestoreFile` existente → 1, stderr contém "restore", o arquivo do banco não foi criado.
  - `runHeadless` mcp com `PassThrough` como stdin/stdout: escrever `initialize` + `tools/list` em JSON-RPC, ler a resposta com a lista de ferramentas; `stdin.end()` → promessa resolve 0, `liveAgentLocks(dbPath)` = `[]` e o `Db` foi fechado (Review Focus 5).
  - `runHeadless` com `dbPath` num diretório inexistente → 1 e stderr com a mensagem.
- [ ] **Step 2:** `npm test -- tests/main/mode.test.ts tests/main/headless.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `mode.ts`, `headless.ts`, a extração de `handlerContextFromConfig` e a ligação em `index.ts`.
- [ ] **Step 4:** Docs.
  - README, seção "Usar com IA local": comando `claude mcp add mutumcash -- /Applications/MutumCash.app/Contents/MacOS/MutumCash --mcp`; caminhos de Windows (`%LOCALAPPDATA%\Programs\MutumCash\mutumcash.exe`) e Linux; bloco JSON genérico `{"command": "<executável>", "args": ["--mcp"]}`; exemplo de CLI (`MutumCash --cli summary.month '{"month":"2026-12"}'`); aviso de que o restore fica bloqueado com um cliente de IA conectado; dev: `npm run build` e `claude mcp add mutumcash-dev -- <repo>/node_modules/.bin/electron <repo> --mcp --db <repo>/.dev-data/mcp.db`.
  - **Desvio da spec (decisão do plano):** sem script `npm run mcp:dev`, porque o `npm run` escreve o próprio cabeçalho no stdout e corromperia o protocolo; o README usa o comando `electron` direto.
  - ARCHITECTURE.md: na seção 4, os canais MCP/CLI deixam de ser "futuro": modos do main, `src/core/mcp/`, `src/core/cli.ts`, trava de agente.
- [ ] **Step 5:** `npm run verify` → PASS.
- [ ] **Step 6: Fumaça manual** (registrar o resultado no PR): `npm run build`; `env -u ELECTRON_RUN_AS_NODE npx electron . --cli --list --db .dev-data/mcp.db` imprime JSON; registrar o servidor dev no Claude Code, pedir "crie uma conta Teste com saldo 0" e conferir com `--cli accounts.list`; com `npm run dev` aberto no mesmo banco (`--db` não se aplica ao app, então usar o banco padrão para este passo), criar um lançamento pela IA e ver a tela atualizar em até ~1 s. Se houver Windows disponível, testar `--cli --list`; se não funcionar, registrar como limitação no README.
- [ ] **Step 7:** Commit `feat(main): --mcp and --cli headless modes; docs for local AI clients`
