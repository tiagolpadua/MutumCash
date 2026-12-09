# Fundação + Contas e Lançamentos — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Colocar de pé a arquitetura do MutumCash (núcleo sem Electron + SQLite + contrato tipado + React) com contas e lançamentos funcionando de ponta a ponta.

**Architecture:** `src/shared/` tem o contrato de operações (zod + descrições), dinheiro, datas e erros. `src/core/` (Node puro) tem banco Drizzle/better-sqlite3, services, `handlers` e `invoke`. O main só conecta `core/invoke` ao IPC e avisa o renderer de mudanças externas. O renderer (React 19 + shadcn/Tailwind + TanStack Query) fala apenas com `window.api`.

**Tech Stack:** Electron 45.6.2, electron-vite 6, Vite 8, React 19, TypeScript 6, better-sqlite3 13, drizzle-orm 0.45 + drizzle-kit 0.31, zod 4, Vitest 5, Tailwind v4, shadcn/ui, React Router 8 (HashRouter), TanStack Query 5 / Table, react-hook-form, Zustand 5, date-fns 4, lucide-react, sonner.

**Spec:** [docs/superpowers/specs/archived/2026-12-08-fundacao-contas-lancamentos-design.md](../../specs/archived/2026-12-08-fundacao-contas-lancamentos-design.md)

## Global Constraints

- Dinheiro é sempre inteiro em centavos em todas as camadas; nunca `float`.
- `src/core/` e `src/shared/` nunca importam `electron`. `src/shared/` também não importa Node (`fs`, `path`…). O renderer nunca importa `src/core/`.
- Regras de negócio só em `src/core/services/`. Handlers de IPC e componentes React não decidem regra.
- Saldo é sempre calculado com `SUM` em SQL; nada de saldo armazenado.
- Mensagens de erro e textos da UI em português.
- TypeScript 6: sem `baseUrl`; usar `paths` relativos (`./src/...`).
- Lint/format: `npm run lint` (oxlint + oxfmt). Sem ESLint/Prettier.
- Testes: `npm test` = `ELECTRON_RUN_AS_NODE=1 electron ./node_modules/vitest/vitest.mjs run` (o better-sqlite3 é compilado para o ABI do Electron).
- `npm run dev` não pode rodar com `ELECTRON_RUN_AS_NODE` definido.
- Limite de valor: `MAX_CENTS = 99_999_999_999` (R$ 999.999.999,99). `amountCents` ∈ [1, MAX_CENTS]; `initialBalanceCents` ∈ [−MAX_CENTS, MAX_CENTS].
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Fuso horário:** datas `YYYY-MM-DD` tratadas como texto; nunca `new Date('2026-12-01')` (vira 30/11 em BRT). Hoje = data **local**. → testes em Task 2 (`dates.test.ts`).
2. **Datas e meses impossíveis:** `2026-02-30`, `2026-13`, `26-1-5` → `VALIDATION`, não erro do SQLite. → testes em Task 4 (contrato) e Task 7 (invoke).
3. **Textos vazios ou só espaços** em nome de conta e descrição → `VALIDATION` (aplicar `trim` antes de `min(1)`). → testes em Task 4.
4. **Ids inexistentes** (`accountId`, `categoryId`, `id` de update/delete) → `NOT_FOUND` com mensagem em português, nunca `FOREIGN KEY constraint failed`. → testes em Tasks 5 e 6.
5. **Valores fora do limite** (0, negativo em lançamento, acima de `MAX_CENTS`, não inteiro) → `VALIDATION`; `MoneyInput` não deixa digitar além do limite. → testes em Tasks 2 e 4.

---

## Mapa de arquivos

```
src/shared/  money.ts · dates.ts · errors.ts · schemas/account.ts · schemas/transaction.ts · schemas/common.ts · api.ts
src/core/    db/schema.ts · db/client.ts · db/seed.ts · services/{accounts,categories,transactions,summary}.ts
             handlers.ts · invoke.ts · watch.ts
src/main/    index.ts · ipc.ts · paths.ts
src/preload/ index.ts · index.d.ts
src/renderer/src/  main.tsx · App.tsx · index.css · lib/{api,utils,format}.ts · stores/ui.ts · hooks/useTheme.ts
             components/{AppSidebar,MonthPicker,MoneyInput,AccountForm,TransactionForm,ConfirmDialog}.tsx · components/ui/*
             routes/{overview,accounts,transactions}.tsx
tests/       helpers/db.ts · shared/{money,dates,contract}.test.ts · core/{db,accounts,transactions,summary,invoke,watch,no-electron}.test.ts · main/ipc.test.ts
drizzle/ · drizzle.config.ts · vitest.config.ts · components.json
```

---

### Task 1: Ferramentas: dependências do núcleo, aliases e Vitest via Electron

**Files:**

- Modify: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `electron-builder.yml`
- Create: `vitest.config.ts`, `tests/core/no-electron.test.ts`, `tests/core/sqlite-smoke.test.ts`

**Interfaces:**

- Produces: alias `@shared/*` → `src/shared/*` (main, preload, renderer, vitest); alias `@core/*` → `src/core/*` (main e vitest apenas); script `npm test`.

- [ ] **Step 1: Instalar dependências**

```bash
npm install better-sqlite3 drizzle-orm zod
npm install -D drizzle-kit vitest @types/better-sqlite3
```

Expected: o `postinstall` (`install-app-deps`) recompila o better-sqlite3 para o Electron 45 sem erro. Se compilar do código-fonte e falhar, instalar as Xcode Command Line Tools (`xcode-select --install`) e rodar `npm run postinstall`.

- [ ] **Step 2: Configurar**

- `package.json`: `"test": "ELECTRON_RUN_AS_NODE=1 electron ./node_modules/vitest/vitest.mjs run"`, `"db:generate": "drizzle-kit generate"`.
- `electron.vite.config.ts`: alias `@shared` em main/preload/renderer, `@core` em main.
- `tsconfig.node.json`: `include` += `src/shared/**/*`, `src/core/**/*`, `tests/**/*`, `vitest.config.ts`, `drizzle.config.ts`; `paths` `@shared/*`, `@core/*`.
- `tsconfig.web.json`: `include` += `src/shared/**/*`; `paths` `@shared/*`.
- `vitest.config.ts`: `environment: 'node'`, `include: ['tests/**/*.test.ts']`, mesmos aliases.
- `electron-builder.yml` `files`: excluir `tests/*`, `docs/*`, `vitest.config.ts`, `drizzle.config.ts`, `components.json`.

- [ ] **Step 3: Escrever os testes**

```ts
// tests/core/sqlite-smoke.test.ts
test('better-sqlite3 abre banco em memória', () => {
  const db = new Database(':memory:');
  expect(db.prepare('select 1 as x').get()).toEqual({ x: 1 });
});

// tests/core/no-electron.test.ts — varre src/core e src/shared recursivamente
test('núcleo e shared não importam electron', () => {
  const offenders = filesUnder(['src/core', 'src/shared']).filter((f) =>
    /from ['"]electron['"]|require\(['"]electron['"]\)/.test(
      readFileSync(f, 'utf8'),
    ),
  );
  expect(offenders).toEqual([]);
});
```

- [ ] **Step 4: Rodar**

Run: `npm test` → Expected: 2 testes PASS. Run: `npm run typecheck` → sem erros.

- [ ] **Step 5: Commit** — `chore: add core deps, aliases and vitest via electron`

---

### Task 2: `shared`: dinheiro, datas e erros

**Files:**

- Create: `src/shared/money.ts`, `src/shared/dates.ts`, `src/shared/errors.ts`
- Test: `tests/shared/money.test.ts`, `tests/shared/dates.test.ts`

**Interfaces:**

- Produces:
  - `MAX_CENTS = 99_999_999_999`
  - `formatCents(cents: number): string` → `'R$ 1.234,56'`, `'-R$ 1.234,56'`, `'R$ 0,00'` (Intl pt-BR BRL; normalizar o espaço não separável para espaço comum)
  - `digitsToCents(digits: string, negative?: boolean): number` → só dígitos contam; satura em `MAX_CENTS`
  - `centsToDigits(cents: number): string` → `1234` → `'1234'` (valor absoluto, para inicializar o MoneyInput)
  - `todayISO(now?: Date): string` (data local `YYYY-MM-DD`)
  - `isValidISODate(s: string): boolean`, `isValidMonth(s: string): boolean`
  - `monthOf(date: string): string`, `monthBounds(month: string): { first: string; last: string }`, `addMonths(month: string, n: number): string`, `currentMonth(now?: Date): string`
  - `type ErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL'`; `class AppError extends Error { code: ErrorCode }`; `type Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } }`

- [ ] **Step 1: Escrever os testes**

```ts
// money
expect(formatCents(123456)).toBe('R$ 1.234,56');
expect(formatCents(-123456)).toBe('-R$ 1.234,56');
expect(formatCents(0)).toBe('R$ 0,00');
expect(formatCents(MAX_CENTS)).toBe('R$ 999.999.999,99');
expect(digitsToCents('1')).toBe(1);
expect(digitsToCents('1234')).toBe(1234);
expect(digitsToCents('R$ 12,34')).toBe(1234);
expect(digitsToCents('1234', true)).toBe(-1234);
expect(digitsToCents('')).toBe(0);
expect(digitsToCents('9'.repeat(20))).toBe(MAX_CENTS);

// dates (Review Focus 1)
expect(todayISO(new Date(2026, 11, 8, 23, 30))).toBe('2026-12-08'); // 23:30 local não vira dia 9
expect(isValidISODate('2026-02-30')).toBe(false);
expect(isValidISODate('2024-02-29')).toBe(true);
expect(isValidISODate('26-1-5')).toBe(false);
expect(isValidMonth('2026-13')).toBe(false);
expect(monthBounds('2026-02')).toEqual({
  first: '2026-02-01',
  last: '2026-02-28',
});
expect(monthBounds('2024-02').last).toBe('2024-02-29');
expect(addMonths('2026-12', 1)).toBe('2027-01');
expect(addMonths('2026-01', -1)).toBe('2025-12');
expect(monthOf('2026-12-08')).toBe('2026-12');
```

- [ ] **Step 2: Rodar e ver falhar** — `npm test -- tests/shared` → FAIL (módulos inexistentes)
- [ ] **Step 3: Implementar** os três arquivos. Datas manipuladas por string e aritmética de inteiros; `new Date(y, m, d)` só para validar e montar a data local.
- [ ] **Step 4: Rodar** — `npm test -- tests/shared` → PASS
- [ ] **Step 5: Commit** — `feat(shared): money, dates and error types`

---

### Task 3: Banco: schema, migração, client e seed

**Files:**

- Create: `src/core/db/schema.ts`, `src/core/db/client.ts`, `src/core/db/seed.ts`, `drizzle.config.ts`, `drizzle/` (gerado), `tests/helpers/db.ts`
- Modify: `electron-builder.yml` (`extraResources: [{ from: drizzle, to: drizzle }]`, `asarUnpack` += `node_modules/better-sqlite3/**`)
- Test: `tests/core/db.test.ts`

**Interfaces:**

- Produces:
  - `schema.ts`: tabelas exatamente como na seção "Schema" do spec (`accounts`, `categories`, `credit_cards`, `invoices`, `recurrences`, `transactions`, `transfers`, `budgets`, `tags`, `transaction_tags`). Colunas em snake_case no SQL e camelCase no TS. Booleanos com `integer({ mode: 'boolean' })`. `created_at`/`updated_at` texto ISO com default `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`. `CHECK ((account_id IS NULL) <> (invoice_id IS NULL))` em `transactions`. Índices `transactions(account_id, date)` e `transactions(date)`. Único `budgets(category_id, month)`, `tags(name)`, PK composta em `transaction_tags`.
  - `type Db = BetterSQLite3Database<typeof schema>` (o handle cru fica em `db.$client`)
  - `openDb(path: string, migrationsFolder: string): Db`: PRAGMAs `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`; `migrate()`; `seedCategories(db)`
  - `seedCategories(db: Db): void`: insere as categorias padrão só se `categories` estiver vazia. Despesa: Alimentação, Moradia, Transporte, Saúde, Educação, Lazer, Compras, Contas e serviços, Outros. Receita: Salário, Investimentos, Outros.
  - `tests/helpers/db.ts`: `createTestDb(): Db` = `openDb(':memory:', 'drizzle')`

- [ ] **Step 1: Escrever os testes**

```ts
test('cria todas as tabelas', () => {
  const names = tableNames(createTestDb()); // sqlite_master
  expect(names).toEqual(
    expect.arrayContaining([
      'accounts',
      'categories',
      'credit_cards',
      'invoices',
      'recurrences',
      'transactions',
      'transfers',
      'budgets',
      'tags',
      'transaction_tags',
    ]),
  );
});
test('foreign_keys ligado', () =>
  expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1));
test('seed cria 9 despesas e 3 receitas e é idempotente', () => {
  const db = createTestDb();
  seedCategories(db);
  expect(countBy(db, 'expense')).toBe(9);
  expect(countBy(db, 'income')).toBe(3);
});
test('CHECK rejeita lançamento sem conta e sem fatura', () => {
  expect(() =>
    db.$client
      .prepare(
        "insert into transactions (kind, description, amount_cents, date, paid) values ('expense','x',1,'2026-12-01',0)",
      )
      .run(),
  ).toThrow(/CHECK/);
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npm test -- tests/core/db.test.ts` → FAIL
- [ ] **Step 3: Implementar** `schema.ts`, `drizzle.config.ts` (`dialect: 'sqlite'`, `schema: './src/core/db/schema.ts'`, `out: './drizzle'`), rodar `npm run db:generate`, implementar `client.ts` e `seed.ts`
- [ ] **Step 4: Rodar** — `npm test -- tests/core/db.test.ts` → PASS
- [ ] **Step 5: Commit** — `feat(core): sqlite schema, migrations, client and seed` (incluir `drizzle/`)

---

### Task 4: Contrato de operações e schemas zod

**Files:**

- Create: `src/shared/schemas/common.ts`, `src/shared/schemas/account.ts`, `src/shared/schemas/transaction.ts`, `src/shared/api.ts`
- Test: `tests/shared/contract.test.ts`

**Interfaces:**

- Consumes: `MAX_CENTS`, `isValidISODate`, `isValidMonth` (Task 2)
- Produces:
  - `common.ts`: `idSchema` (int > 0), `isoDateSchema`, `monthSchema`, `nonEmptyText(max)` (`z.string().trim().min(1).max(max)`), `amountCentsSchema` (int 1..MAX_CENTS), `balanceCentsSchema` (int −MAX..MAX). Mensagens em português.
  - `account.ts`: `accountTypeSchema = z.enum(['checking','savings','wallet','investment','other'])`, `accountCreateSchema`, `accountUpdateSchema` (id + parcial), tipos `Account`, `AccountWithBalance` (`+ currentBalanceCents`)
  - `transaction.ts`: `transactionKindSchema = z.enum(['income','expense'])`, `transactionCreateSchema` (`kind, description(200), amountCents, date, paid, accountId, categoryId?, notes?(1000)`), `transactionUpdateSchema` (id + parcial), tipos `Transaction`, `TransactionRow` (`+ accountName, accountArchived, categoryName | null`), `Category`, `MonthSummary` (`incomeCents, expenseCents, resultCents, totalBalanceCents, projectedBalanceCents`)
  - `api.ts`:

    ```ts
    export interface OperationDef<I extends z.ZodType, O> { description: string; input: I; destructive: boolean; readonly __output?: O }
    export const defineOp = <O>() => <I extends z.ZodType>(def: Omit<OperationDef<I, O>, '__output'>): OperationDef<I, O> => def
    export const api = { 'accounts.list': defineOp<AccountWithBalance[]>()({ … }), … } as const
    export type OpName = keyof typeof api
    export type OpInput<K extends OpName> = z.input<(typeof api)[K]['input']>
    export type OpParsed<K extends OpName> = z.output<(typeof api)[K]['input']>
    export type OpOutput<K extends OpName> = NonNullable<(typeof api)[K]['__output']>
    ```

    As 12 operações e entradas da tabela "Contrato de operações" do spec, com `description` em português escrita para uma IA, `.describe()` em `amountCents`, `initialBalanceCents`, `date`, `month` e `paid`, e `destructive: true` só em `accounts.delete` e `transactions.delete`. Operações sem retorno usam `defineOp<null>()`.

- [ ] **Step 1: Escrever os testes**

```ts
test('12 operações, todas com descrição', () => {
  expect(Object.keys(api)).toHaveLength(12);
  for (const op of Object.values(api))
    expect(op.description.trim().length).toBeGreaterThan(20);
});
test('toda entrada converte para JSON Schema', () => {
  for (const op of Object.values(api))
    expect(() => z.toJSONSchema(op.input)).not.toThrow();
});
test('destrutivas', () =>
  expect(
    Object.entries(api)
      .filter(([, o]) => o.destructive)
      .map(([k]) => k)
      .sort(),
  ).toEqual(['accounts.delete', 'transactions.delete']));
// Review Focus 2, 3, 5
test.each([
  ['transactions.list', { month: '2026-13' }],
  ['transactions.create', { ...validTx, date: '2026-02-30' }],
  ['transactions.create', { ...validTx, description: '   ' }],
  ['transactions.create', { ...validTx, amountCents: 0 }],
  ['transactions.create', { ...validTx, amountCents: -5 }],
  ['transactions.create', { ...validTx, amountCents: 1.5 }],
  ['transactions.create', { ...validTx, amountCents: MAX_CENTS + 1 }],
  ['accounts.create', { name: '  ', type: 'checking', initialBalanceCents: 0 }],
])('%s rejeita entrada inválida', (name, input) => {
  expect(api[name].input.safeParse(input).success).toBe(false);
});
test('saldo inicial negativo é aceito', () => {
  expect(
    api['accounts.create'].input.safeParse({
      name: 'Conta',
      type: 'checking',
      initialBalanceCents: -5000,
    }).success,
  ).toBe(true);
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npm test -- tests/shared/contract.test.ts` → FAIL
- [ ] **Step 3: Implementar** os quatro arquivos
- [ ] **Step 4: Rodar** — PASS; `npm run typecheck` sem erros
- [ ] **Step 5: Commit** — `feat(shared): operation contract and zod schemas`

---

### Task 5: Services de contas e categorias

**Files:**

- Create: `src/core/services/accounts.ts`, `src/core/services/categories.ts`
- Test: `tests/core/accounts.test.ts`

**Interfaces:**

- Consumes: `Db` (Task 3); tipos e `OpParsed` (Task 4); `AppError` (Task 2)
- Produces:
  - `listAccounts(db, { includeArchived?: boolean }): AccountWithBalance[]`: ordenado por nome; `currentBalanceCents` = inicial + Σ receitas pagas − Σ despesas pagas (todas as datas), via SQL
  - `getAccountOrThrow(db, id): Account`: `NOT_FOUND` "Conta não encontrada"
  - `createAccount(db, input): Account`, `updateAccount(db, input): Account`, `setAccountArchived(db, { id, archived }): Account`
  - `deleteAccount(db, { id }): null`: `CONFLICT` "Esta conta tem lançamentos. Arquive-a em vez de excluir." se houver lançamentos
  - `listCategories(db, { kind? }): Category[]`: ordenadas por nome; `getCategoryOrThrow(db, id): Category`
  - Helper exportado (para Task 6): `signedSumSql`, a expressão SQL `sum(case when kind='income' then amount_cents else -amount_cents end)`

- [ ] **Step 1: Escrever os testes**

```ts
test('saldo atual considera só pagos, inclusive com data futura', () => {
  const a = createAccount(db, { name: 'Nubank', type: 'checking', initialBalanceCents: 10_000 })
  insertTx(db, { accountId: a.id, kind: 'income', amountCents: 5_000, paid: true, date: '2026-12-01' })
  insertTx(db, { accountId: a.id, kind: 'expense', amountCents: 2_000, paid: true, date: '2027-03-01' })
  insertTx(db, { accountId: a.id, kind: 'expense', amountCents: 9_999, paid: false, date: '2026-12-02' })
  expect(listAccounts(db, {})[0].currentBalanceCents).toBe(13_000)
})
test('saldo inicial negativo', () => …toBe(-5_000))
test('arquivadas ficam fora por padrão e aparecem com includeArchived', …)
test('excluir conta com lançamentos → CONFLICT', () => expect(() => deleteAccount(db, { id })).toThrow(expect.objectContaining({ code: 'CONFLICT' })))
test('excluir conta sem lançamentos funciona', …)
test('update/archive/delete de id inexistente → NOT_FOUND', …) // Review Focus 4
test('listCategories filtra por kind', () => expect(listCategories(db, { kind: 'income' })).toHaveLength(3))
```

(`insertTx` é um helper de teste em `tests/helpers/db.ts` que insere direto via Drizzle, para não depender da Task 6.)

- [ ] **Step 2: Rodar e ver falhar** — `npm test -- tests/core/accounts.test.ts` → FAIL
- [ ] **Step 3: Implementar**
- [ ] **Step 4: Rodar** — PASS
- [ ] **Step 5: Commit** — `feat(core): accounts and categories services`

---

### Task 6: Services de lançamentos e resumo do mês

**Files:**

- Create: `src/core/services/transactions.ts`, `src/core/services/summary.ts`
- Test: `tests/core/transactions.test.ts`, `tests/core/summary.test.ts`

**Interfaces:**

- Consumes: Task 5 (`getAccountOrThrow`, `getCategoryOrThrow`, `signedSumSql`); `monthBounds` (Task 2)
- Produces:
  - `listTransactions(db, { month, accountId? }): TransactionRow[]`: `date` dentro do mês; ordem `date desc, id desc`; inclui lançamentos de contas arquivadas
  - `createTransaction(db, input): Transaction`
  - `updateTransaction(db, input): Transaction` (parcial; `kind` pode mudar)
  - `toggleTransactionPaid(db, { id }): Transaction`
  - `deleteTransaction(db, { id }): null`
  - `monthSummary(db, { month, accountId? }): MonthSummary`
- Regras (do spec):
  - conta inexistente → `NOT_FOUND`; categoria inexistente → `NOT_FOUND` "Categoria não encontrada"
  - categoria com `kind` diferente do lançamento (após aplicar o update) → `VALIDATION` "A categoria não corresponde ao tipo do lançamento"
  - create em conta arquivada → `VALIDATION` "Esta conta está arquivada"
  - update: manter a mesma conta arquivada é aceito; mudar para outra conta arquivada → `VALIDATION`
  - `updated_at` atualizado em update/toggle
  - resumo: `income/expense/result` = lançamentos do mês (pagos ou não), incluindo contas arquivadas. **Sem** `accountId`: `totalBalanceCents` = Σ saldo atual das contas não arquivadas, e `projectedBalanceCents` = Σ (inicial + Σ com sinal de todos os lançamentos com `date ≤ last`) das contas não arquivadas. **Com** `accountId`: os mesmos cálculos só daquela conta, arquivada ou não.

- [ ] **Step 1: Escrever os testes**

```ts
// transactions
test('cria e lista no mês, ordem date desc', …)
test('lista não inclui outro mês', …)
test('filtra por conta', …)
test('categoria de outro kind → VALIDATION', …)
test('mudar kind no update valida a categoria existente', …)
test('conta/categoria inexistente → NOT_FOUND', …) // Review Focus 4
test('create em conta arquivada → VALIDATION', …)
test('update mantendo a conta arquivada é aceito', …)
test('update movendo para outra conta arquivada → VALIDATION', …)
test('togglePaid inverte e atualiza updated_at', …)
test('delete remove; id inexistente → NOT_FOUND', …)

// summary — conta A (inicial 100_00), conta B arquivada (inicial 50_00), mês 2026-12
//   A: receita 1000_00 paga 2026-12-05; despesa 200_00 não paga 2026-12-20; despesa 50_00 paga 2027-01-10
//   B: despesa 30_00 paga 2026-12-03
test('resumo geral do mês', () => expect(monthSummary(db, { month: '2026-12' })).toEqual({
  incomeCents: 1000_00, expenseCents: 230_00, resultCents: 770_00,
  totalBalanceCents: 1050_00,      // A: 100 + 1000 − 50 (pagos, qualquer data); B fora
  projectedBalanceCents: 900_00,   // A: 100 + 1000 − 200 (date ≤ 2026-12-31); B fora
}))
test('resumo de mês passado = saldo ao fim daquele mês', () =>
  expect(monthSummary(db, { month: '2026-11' }).projectedBalanceCents).toBe(100_00))
test('resumo filtrado pela conta arquivada usa só ela', () =>
  expect(monthSummary(db, { month: '2026-12', accountId: b.id })).toMatchObject({ expenseCents: 30_00, totalBalanceCents: 20_00 }))
```

- [ ] **Step 2: Rodar e ver falhar** — `npm test -- tests/core/transactions.test.ts tests/core/summary.test.ts` → FAIL
- [ ] **Step 3: Implementar**
- [ ] **Step 4: Rodar** — PASS
- [ ] **Step 5: Commit** — `feat(core): transactions and month summary services`

---

### Task 7: `handlers` e `invoke`

**Files:**

- Create: `src/core/handlers.ts`, `src/core/invoke.ts`
- Test: `tests/core/invoke.test.ts`

**Interfaces:**

- Consumes: `api`, `OpName`, `OpParsed`, `OpOutput` (Task 4); services (Tasks 5–6); `Result`, `AppError` (Task 2)
- Produces:
  - `handlers: { [K in OpName]: (db: Db, input: OpParsed<K>) => OpOutput<K> }`: mapeamento direto para os services, sem regra
  - `invoke(db: Db, name: string, rawInput: unknown): Result<unknown>`:
    - nome desconhecido → `VALIDATION` "Operação desconhecida: x"
    - `safeParse` falho → `VALIDATION` com a primeira mensagem do zod, prefixada pelo caminho do campo
    - `AppError` → seu `code`
    - qualquer outro erro → `INTERNAL` "Erro inesperado" (logar com `console.error`)
  - `invokeTyped<K extends OpName>(db, name: K, input: OpInput<K>): Result<OpOutput<K>>`: wrapper tipado

- [ ] **Step 1: Escrever os testes**

```ts
test('sucesso', () => expect(invoke(db, 'categories.list', {})).toMatchObject({ ok: true }))
test('operação desconhecida', () => expect(invoke(db, 'foo.bar', {})).toEqual({ ok: false, error: { code: 'VALIDATION', message: 'Operação desconhecida: foo.bar' } }))
test('entrada inválida', () => expect(invoke(db, 'transactions.list', { month: '2026-13' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } }))
test('erro de regra', () => expect(invoke(db, 'accounts.delete', { id: 999 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } }))
test('erro inesperado vira INTERNAL', …) // db fechado
```

- [ ] **Step 2: Rodar e ver falhar** — FAIL
- [ ] **Step 3: Implementar**
- [ ] **Step 4: Rodar** — PASS; `npm run typecheck` (o tipo de `handlers` garante cobertura das 12 operações)
- [ ] **Step 5: Commit** — `feat(core): operation handlers and invoke`

---

### Task 8: Detecção de escritas externas

**Files:**

- Create: `src/core/watch.ts`
- Test: `tests/core/watch.test.ts`

**Interfaces:**

- Produces: `watchExternalChanges(db: Db, onChange: () => void, intervalMs = 1000): () => void` (devolve `stop`). Lê `PRAGMA data_version` em `setInterval`; chama `onChange` quando o valor muda.

- [ ] **Step 1: Escrever os testes** (arquivo temporário em `os.tmpdir()`, `vi.useFakeTimers()`)

```ts
test('escrita de outra conexão dispara', () => {
  const a = openDb(tmp, 'drizzle'); const b = openDb(tmp, 'drizzle'); const spy = vi.fn()
  const stop = watchExternalChanges(a, spy, 100)
  createAccount(b, { name: 'X', type: 'wallet', initialBalanceCents: 0 })
  vi.advanceTimersByTime(150); expect(spy).toHaveBeenCalledTimes(1); stop()
})
test('escrita da própria conexão não dispara', …)
test('stop interrompe', …)
```

- [ ] **Step 2: Rodar e ver falhar** — FAIL
- [ ] **Step 3: Implementar**
- [ ] **Step 4: Rodar** — PASS
- [ ] **Step 5: Commit** — `feat(core): detect external database writes`

---

### Task 9: Main e preload: banco real, IPC, sandbox e remoção da demo

**Files:**

- Create: `src/main/ipc.ts`, `src/main/paths.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `electron.vite.config.ts`
- Delete: `src/renderer/src/components/Versions.tsx`, `src/renderer/src/assets/*`
- Test: `tests/main/ipc.test.ts`

**Interfaces:**

- Consumes: `openDb`, `invoke`, `watchExternalChanges`, `api`
- Produces:
  - `paths.ts`: `dbPath(): string` = `join(app.getPath('userData'), 'mutumcash.db')`; `migrationsPath(): string` = `is.dev ? join(app.getAppPath(), 'drizzle') : join(process.resourcesPath, 'drizzle')`
  - `ipc.ts`: `registerIpc(ipcMain: Pick<IpcMain, 'handle'>, db: Db): void`: um `handle('api:' + name, (_e, input) => invoke(db, name, input))` por chave de `api`. Constante exportada `DATA_CHANGED_CHANNEL = 'data:changed'`.
  - `window.api` (preload, via `contextBridge`): `invoke<K extends OpName>(name: K, input: OpInput<K>): Promise<Result<OpOutput<K>>>` e `onDataChanged(cb: () => void): () => void`. O preload importa `type`s de `@shared/api` (sem runtime de zod) e a lista de nomes não é necessária: canal sem handler simplesmente falha no main.
  - `index.d.ts`: declara `window.api` com esses tipos.
- Configuração:
  - `BrowserWindow`: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `title: 'MutumCash'`, `width: 1200`, `height: 800`.
  - Preload no electron-vite: não externalizar dependências (bundle completo); remover o uso de `@electron-toolkit/preload` e desinstalar o pacote.
  - Remover o handler `ping`. `setAppUserModelId('com.mutumcash.app')` já existe.
  - Ao iniciar: `openDb(dbPath(), migrationsPath())` → `registerIpc` → `watchExternalChanges(db, () => mainWindow.webContents.send(DATA_CHANGED_CHANNEL))`. Em `before-quit`, parar o watch e chamar `db.$client.close()`.
  - Renderer temporário: `App.tsx` com só um `<h1>MutumCash</h1>` (a UI vem na Task 10).

- [ ] **Step 1: Escrever o teste**

```ts
test('registra um handler por operação e delega ao invoke', async () => {
  const handlers = new Map<string, Function>();
  registerIpc({ handle: (ch, fn) => handlers.set(ch, fn) }, createTestDb());
  expect([...handlers.keys()].sort()).toEqual(
    Object.keys(api)
      .map((k) => `api:${k}`)
      .sort(),
  );
  expect(await handlers.get('api:categories.list')!({}, {})).toMatchObject({
    ok: true,
  });
});
```

(`ipc.ts` importa só **tipos** de `electron`, para o teste rodar sem o runtime do Electron.)

- [ ] **Step 2: Rodar e ver falhar** — FAIL
- [ ] **Step 3: Implementar** e remover a demo
- [ ] **Step 4: Verificar**

Run: `npm test` → PASS. `npm run typecheck && npm run lint` → OK. `env -u ELECTRON_RUN_AS_NODE npm run dev` → a janela abre com "MutumCash"; `~/Library/Application Support/MutumCash/mutumcash.db` passa a existir. No DevTools: `await window.api.invoke('categories.list', {})` devolve `{ ok: true, data: [12 itens] }`, e `typeof require === 'undefined'`.

- [ ] **Step 5: Commit** — `feat(main): wire core to IPC with sandboxed preload`

---

### Task 10: Base do renderer: Tailwind, shadcn, rotas, layout e dados

**Files:**

- Create: `components.json`, `src/renderer/src/index.css`, `src/renderer/src/lib/{utils,api,format}.ts`, `src/renderer/src/stores/ui.ts`, `src/renderer/src/hooks/useTheme.ts`, `src/renderer/src/components/{AppSidebar,MonthPicker}.tsx`, `src/renderer/src/routes/{overview,accounts,transactions}.tsx` (placeholders), `src/renderer/src/components/ui/*` (via CLI)
- Modify: `package.json`, `electron.vite.config.ts` (`@tailwindcss/vite` no renderer), `tsconfig.json` (`compilerOptions.paths` `@renderer/*`, exigido pela CLI do shadcn), `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`

**Interfaces:**

- Consumes: `window.api` (Task 9); `formatCents`, `currentMonth`, `addMonths` (Task 2)
- Produces:
  - `lib/api.ts`:
    - `call<K extends OpName>(name: K, input: OpInput<K>): Promise<OpOutput<K>>`: desembrulha `Result` e lança `AppError` quando `ok: false`
    - hooks `useAccounts(includeArchived)`, `useCategories(kind?)`, `useTransactions(month, accountId?)`, `useMonthSummary(month, accountId?)` com query keys `['accounts', …]`, `['categories', …]`, `['transactions', …]`, `['summary', …]`
    - `useApiMutation(name)`: chama `call` e, no sucesso, invalida `accounts`, `transactions` e `summary`; no erro, mostra `toast.error(err.message)`
    - `useDataChangedInvalidation()`: assina `window.api.onDataChanged` e invalida tudo
  - `stores/ui.ts` (Zustand): `{ month: string; setMonth(m); shiftMonth(n); accountFilter: number | null; setAccountFilter(id) }`, com `month` inicial = `currentMonth()`
  - `lib/format.ts`: `formatMonthLabel('2026-12')` → `'dezembro de 2026'`, `formatDateBR('2026-12-08')` → `'08/12/2026'` (date-fns + ptBR, montando a data por partes); `accountTypeLabel` (`checking` → 'Conta corrente', `savings` → 'Poupança', `wallet` → 'Carteira', `investment` → 'Investimentos', `other` → 'Outra')
  - Rotas (HashRouter): `/` → Visão geral, `/contas`, `/lancamentos`
  - `useTheme`: aplica/remove a classe `dark` em `<html>` conforme `matchMedia('(prefers-color-scheme: dark)')`, ouvindo mudanças

- [ ] **Step 1: Instalar**

```bash
npm install react-router @tanstack/react-query @tanstack/react-table zustand date-fns lucide-react react-hook-form @hookform/resolvers sonner
npm install -D tailwindcss @tailwindcss/vite
npx shadcn@latest init   # base color neutral; aliases @renderer/components, @renderer/lib/utils, @renderer/components/ui
npx shadcn@latest add sidebar button card dialog sheet alert-dialog input label select checkbox table popover calendar dropdown-menu badge sonner switch textarea separator skeleton
```

- [ ] **Step 2: Implementar** os providers (`QueryClientProvider`, `HashRouter`, `Toaster`, `SidebarProvider`), o `AppSidebar` (Visão geral / Contas / Lançamentos, com ícones lucide e destaque da rota ativa), o `MonthPicker` (`‹ dezembro de 2026 ›` + botão "Hoje"), os placeholders das rotas, `useTheme` e `useDataChangedInvalidation` no `App`.
- [ ] **Step 3: Verificar** — `npm run typecheck && npm run lint && npm test` → OK. `env -u ELECTRON_RUN_AS_NODE npm run dev`: o menu navega entre as três rotas; o seletor troca de mês e atravessa a virada de ano; o tema escuro acompanha o sistema; o console não mostra violação de CSP.
- [ ] **Step 4: Commit** — `feat(renderer): tailwind, shadcn, routing, layout and data hooks`

---

### Task 11: Tela de Contas e MoneyInput

**Files:**

- Create: `src/renderer/src/components/{MoneyInput,AccountForm,ConfirmDialog}.tsx`
- Modify: `src/renderer/src/routes/accounts.tsx`

**Interfaces:**

- Consumes: hooks e `useApiMutation` (Task 10); `digitsToCents`, `centsToDigits`, `formatCents` (Task 2); `accountCreateSchema` (Task 4)
- Produces:
  - `MoneyInput({ value: number; onChange(cents: number): void; allowNegative?: boolean; id?: string })`: mostra `formatCents(value)`; cada tecla recalcula com `digitsToCents`; Backspace remove o último dígito; com `allowNegative`, um botão −/+ ao lado inverte o sinal
  - `ConfirmDialog({ open, title, description, confirmLabel, onConfirm, onOpenChange })` (AlertDialog, botão destrutivo)
  - `AccountForm({ account?: Account; onDone(): void })`: campos nome, tipo (Select com `accountTypeLabel`), saldo inicial (`MoneyInput allowNegative`); react-hook-form + `zodResolver(accountCreateSchema)`
- Tela:
  - tabela com nome, tipo, saldo atual (vermelho se negativo) e badge "Arquivada"
  - menu da linha: Editar, Arquivar/Desarquivar, Excluir (com `ConfirmDialog`; um `CONFLICT` aparece no toast)
  - switch "Mostrar arquivadas"
  - botão "Nova conta" abre um Dialog com `AccountForm`
  - estado vazio: "Nenhuma conta ainda — crie a primeira" + botão

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar no app** (`env -u ELECTRON_RUN_AS_NODE npm run dev`):
  - criar "Nubank" com saldo inicial R$ 1.000,00: digitar `100000` mostra R$ 1.000,00
  - criar "Cheque" com −R$ 50,00 usando o botão de sinal
  - editar o nome; arquivar e ver sumir; ligar "Mostrar arquivadas" e ver voltar
  - excluir uma conta sem lançamentos; o toast confirma
  - fechar e reabrir o app: os dados continuam lá
- [ ] **Step 3: `npm run typecheck && npm run lint`** → OK
- [ ] **Step 4: Commit** — `feat(renderer): accounts screen and money input`

---

### Task 12: Tela de Lançamentos

**Files:**

- Create: `src/renderer/src/components/TransactionForm.tsx`
- Modify: `src/renderer/src/routes/transactions.tsx`

**Interfaces:**

- Consumes: Tasks 10–11 (`MoneyInput`, `ConfirmDialog`, hooks); `todayISO`, `isValidISODate` (Task 2); `transactionCreateSchema` (Task 4)
- Produces:
  - `TransactionForm({ kind: 'income' | 'expense'; transaction?: TransactionRow; onDone(): void })`
    - campos: descrição; valor (`MoneyInput`, sem sinal); data (Popover + Calendar ptBR, padrão hoje, mas o primeiro dia do mês selecionado se ele não for o mês atual); conta; categoria filtrada pelo `kind`; pago; observações
    - "pago" vem marcado quando a data ≤ hoje e acompanha a mudança de data até o usuário mexer nele
    - o seletor de conta lista as não arquivadas e, na edição, a conta arquivada atual com o sufixo "(arquivada)"
- Tela:
  - Select de conta ("Todas" + contas não arquivadas), ligado a `accountFilter`
  - TanStack Table com Data (`formatDateBR`), Descrição, Categoria, Conta, Valor (verde receita / vermelho despesa, com `+`/`−`) e Pago (checkbox que chama `transactions.togglePaid`)
  - clicar na linha abre o Sheet de edição; menu da linha "Excluir" com `ConfirmDialog`
  - rodapé com Receitas, Despesas e Resultado do mês (de `useMonthSummary`)
  - botões "Nova receita" e "Nova despesa" (desabilitados, com dica "Crie uma conta primeiro", se não houver conta ativa)
  - estado vazio: "Nenhum lançamento neste mês"

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar no app:**
  - lançar receita R$ 5.000,00 e despesa R$ 120,50 no mês atual; os totais do rodapé batem
  - desmarcar "pago" na despesa; o saldo da conta em Contas muda
  - editar a categoria; ao trocar o tipo, a lista de categorias muda
  - excluir com confirmação
  - trocar de mês e ver a lista vazia; voltar e ver os lançamentos
  - filtrar por conta
- [ ] **Step 3: `npm run typecheck && npm run lint`** → OK
- [ ] **Step 4: Commit** — `feat(renderer): transactions screen`

---

### Task 13: Visão geral

**Files:**

- Modify: `src/renderer/src/routes/overview.tsx`

**Interfaces:**

- Consumes: `useMonthSummary(month)`, `useAccounts(false)`, `useTransactions(month)` (Task 10)
- Tela, conforme o esboço do spec:
  - três cards: Receitas, Despesas e Resultado do mês
  - linha "Saldo atual R$ … · Previsto ao fim do mês R$ …"
  - lista de contas não arquivadas com o saldo de cada uma (link para `/contas`)
  - os 5 primeiros itens de `useTransactions(month)` (link "Ver todos" para `/lancamentos`)
  - estado vazio sem contas: o mesmo convite da tela de Contas
  - skeletons enquanto carrega

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar no app:**
  - os números batem com as telas de Contas e Lançamentos
  - trocar para um mês passado mostra o previsto daquele mês
  - escrita externa: com o app aberto, rodar `ELECTRON_RUN_AS_NODE=1 npx electron -e "const D=require('better-sqlite3');const d=new D(process.env.HOME+'/Library/Application Support/MutumCash/mutumcash.db');d.prepare(\"insert into accounts (name,type,initial_balance_cents,archived) values ('Externa','wallet',100,0)\").run()"`; em até ~1 s a conta "Externa" aparece sem recarregar
- [ ] **Step 3: `npm run typecheck && npm run lint && npm test`** → OK
- [ ] **Step 4: Commit** — `feat(renderer): overview screen`

---

### Task 14: Empacotamento e documentação

**Files:**

- Modify: `electron-builder.yml` (se necessário), `ARCHITECTURE.md` (seções 4 e 7: `src/core/`, contrato com descrições, `data:changed`)

- [ ] **Step 1: Gerar o app** — `npm run build:unpack` → sem erros; `dist/mac-arm64/MutumCash.app` existe
- [ ] **Step 2: Testar o empacotado** — apagar (ou renomear) `~/Library/Application Support/MutumCash/`, abrir `dist/mac-arm64/MutumCash.app`. Expected: o app abre, cria o banco, aplica as migrações (as 12 categorias aparecem no formulário de lançamento) e permite criar conta e lançamento. Se falhar ao carregar o better-sqlite3 ou não encontrar `drizzle/`, corrigir `asarUnpack`/`extraResources`.
- [ ] **Step 3: Atualizar o `ARCHITECTURE.md`** para refletir o núcleo `src/core/`, o contrato com descrições e a detecção de escritas externas
- [ ] **Step 4: Verificação final** — `npm run typecheck && npm run lint && npm test` → tudo OK
- [ ] **Step 5: Commit** — `chore: verify packaging and update architecture doc`
