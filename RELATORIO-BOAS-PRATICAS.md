# Relatório de boas práticas: MutumCash

Data: 08/12/2026 · Commit analisado: `31016f5` (branch `main`) · Nenhum código foi alterado.

## Status da implementação (09/12/2026)

| #     | Recomendação                    | Status                                                                                                                                                                                                        |
| ----- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | CI                              | ✅ `.github/workflows/ci.yml`: `npm ci`, typecheck, lint e `test:coverage` em push na `main` e em PRs                                                                                                         |
| 2     | Hooks de git                    | ✅ `simple-git-hooks`: `pre-commit` (oxlint + oxfmt) e `pre-push` (typecheck + testes)                                                                                                                        |
| 3     | `noImplicitAny`                 | ✅ Ligado, junto com `noFallthroughCasesInSwitch` e `noImplicitOverride`                                                                                                                                      |
| 4     | Lint ampliado                   | ✅ Plugins react, react-hooks, jsx-a11y, import, vitest, typescript, promise e node; `correctness` como erro, `suspicious`/`perf` como aviso, `--deny-warnings` no script. Avisos corrigidos                  |
| 5     | Dependências                    | ⚠️ Parcial: `oxfmt` 0.82 eliminou os 2 críticos e o Dependabot foi configurado. Restam 16 alertas (1 alto em `tar`, 15 moderados) dentro de `electron-builder` e `drizzle-kit`, sem correção compatível ainda |
| 6     | Cobertura                       | ✅ `@vitest/coverage-v8` com limite de 80% nas quatro métricas                                                                                                                                                |
| 7     | Testes do renderer              | ✅ Projeto `renderer` no Vitest (jsdom + Testing Library) com testes de `lib/format`, `lib/api`, `Amount` e `MoneyInput`                                                                                      |
| 8     | Tipos mais rígidos              | ✅ `noUncheckedIndexedAccess` ligado; `exactOptionalPropertyTypes` adiado (exige ajustar handlers/schemas)                                                                                                    |
| 9     | Versão de Node                  | ✅ `.nvmrc` (26) e `engines.node >= 22`                                                                                                                                                                       |
| 10    | Scripts                         | ✅ `test:watch`, `test:coverage` e `verify`                                                                                                                                                                   |
| 11–13 | README, `.editorconfig`, `lang` | ✅                                                                                                                                                                                                            |
| 14    | Regras de teste                 | ✅ `toSorted`, `expect` sem condicional, mocks tipados                                                                                                                                                        |
| 15    | Componentes grandes             | ⏸️ Não feito (refatoração, sem urgência)                                                                                                                                                                      |
| 16    | commitlint                      | ⏸️ Não feito (opcional)                                                                                                                                                                                       |

O texto abaixo é a análise original, mantida como referência.

## Resumo

O projeto está em bom estado para o tamanho que tem. Typecheck, lint, formatação e os 90 testes passam, a camada de domínio (`src/core`, `src/shared`) tem testes reais contra SQLite com as migrações de verdade, e a configuração de segurança do Electron está correta. As lacunas principais são de **automação e rigor**: não há CI nem hooks de git, o oxlint roda só com a categoria mínima, `noImplicitAny` está desligado (herdado do preset), não existe medição de cobertura e o renderer não tem nenhum teste.

| Área               | Situação                      | Nota                                                           |
| ------------------ | ----------------------------- | -------------------------------------------------------------- |
| TypeScript         | Bom, com uma brecha           | `noImplicitAny: false` herdado do preset                       |
| Lint (oxlint)      | Fraco                         | Só `correctness`, sem plugins de React/hooks/a11y              |
| Formatação (oxfmt) | Bom                           | Configurado e verificado no `npm run lint`                     |
| Testes             | Bom no domínio, ausente na UI | 12 arquivos, 90 testes, sem cobertura medida                   |
| CI                 | Ausente                       | Nenhum `.github/workflows`                                     |
| Hooks de git       | Ausente                       | Nenhum hook ativo                                              |
| Dependências       | Atenção                       | `npm audit`: 18 alertas (2 críticos), todos em devDependencies |
| Segurança Electron | Muito bom                     | sandbox, contextIsolation, CSP, validação Zod no IPC           |
| Documentação       | Bom                           | README e ARCHITECTURE completos (README ainda não versionado)  |

## O que foi executado

| Comando                                                                                            | Resultado                                                                                 |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run typecheck`                                                                                | Passa (node e web)                                                                        |
| `npm run lint` (`oxlint && oxfmt --check`)                                                         | Passa, 0 avisos, 94 arquivos formatados                                                   |
| `npm test`                                                                                         | 12 arquivos, **90 testes passando**, ~1 s                                                 |
| `tsc --noImplicitAny` (experimento)                                                                | Passa, sem erros                                                                          |
| `tsc --noUncheckedIndexedAccess --exactOptionalPropertyTypes` (experimento)                        | 9 erros (node) e 6 erros (web)                                                            |
| `oxlint` com `suspicious`, `perf`, `pedantic` e plugins react/import/jsx-a11y/vitest (experimento) | ~380 avisos, dos quais 293 são `react-in-jsx-scope` (falso positivo com o JSX automático) |
| `npm audit`                                                                                        | 18 vulnerabilidades (15 moderadas, 1 alta, 2 críticas), 0 em produção (`--omit=dev`)      |
| `npm outdated`                                                                                     | `typescript` 6→7, `oxfmt` 0.41→0.82, `@types/node` 24→26                                  |
| Cobertura                                                                                          | Não medida: `@vitest/coverage-v8` não está instalado                                      |

Ambiente: Node 26.13.1, npm 11.20.0, macOS.

## Achados e recomendações, por prioridade

### P1: alta (fazer primeiro)

**1. Não há CI.** Nada garante que `typecheck`, `lint` e `test` rodem a cada push. O README pede para rodar os três antes de commitar, mas isso depende de memória.
Recomendação: um workflow do GitHub Actions (`.github/workflows/ci.yml`) que rode `npm ci`, `npm run typecheck`, `npm run lint` e `npm test` em push e PR. Atenção: os testes rodam dentro do binário do Electron (`ELECTRON_RUN_AS_NODE=1`) por causa do ABI do `better-sqlite3`; o `postinstall` já baixa o Electron e recompila o módulo, então em `ubuntu-latest` deve funcionar, mas vale confirmar. Opcionalmente, uma matriz macOS/Windows/Linux para `build:unpack`, já que o app é multiplataforma.

**2. Não há hooks de git.** Nenhum hook ativo em `.git/hooks` e nenhuma ferramenta configurada (husky, lefthook, simple-git-hooks).
Recomendação: `simple-git-hooks` ou `lefthook` com `pre-commit` rodando `oxlint` e `oxfmt --check` só nos arquivos alterados (rápido), e deixar `typecheck` + `test` para o CI (ou `pre-push`, já que os testes levam ~1 s).

**3. `noImplicitAny` está desligado.** O `@electron-toolkit/tsconfig` define `"strict": true` mas sobrescreve com `"noImplicitAny": false`, e os `tsconfig.node.json`/`tsconfig.web.json` herdam isso. O código hoje compila sem erros com `--noImplicitAny`, então ligar custa zero e evita regressões.
Recomendação: adicionar `"noImplicitAny": true` em `compilerOptions` dos dois tsconfigs.

**4. Lint mínimo.** O `.oxlintrc.json` liga só `correctness` como `warn`, sem plugins. Com regras mais amplas aparecem problemas reais, por exemplo:

- `react-hooks/exhaustive-deps` em [transactions.tsx:136-169](src/renderer/src/routes/transactions.tsx:136): o `useMemo` das colunas declara `[toggle]` mas usa `togglePaid.mutate`. Funciona hoje porque `mutate` é estável, mas a variável `toggle` (linha 97) ficou sem uso real e a intenção não está clara.
- `eqeqeq` em `lib/api.ts` (linhas 43 e 54) e `TransactionForm.tsx` (164, 261): se for o idioma `!= null`, vale configurar a regra como `["error", "smart"]` ou `null: "ignore"`.
- `jsx-a11y`: `onClick` em `<div>` sem handler de teclado (células de tabela em `transactions.tsx`) e `autoFocus` em formulários.

Além disso, sendo `warn`, um aviso novo **não** faz o `npm run lint` falhar.
Recomendação: ligar os plugins `react`, `react-hooks`, `jsx-a11y`, `import`, `vitest` e `typescript`; categorias `correctness` como `error` e `suspicious` como `warn`; desligar `react/react-in-jsx-scope` (JSX automático) e ignorar `src/renderer/src/components/ui/**` (código gerado pelo shadcn). Rodar `oxlint --deny-warnings` no CI.

**5. Vulnerabilidades em dependências de desenvolvimento.** `npm audit` aponta 2 críticas (`tinypool`, via `oxfmt`), 1 alta (`tar`, via `electron-builder`) e 15 moderadas (`esbuild` antigo via `drizzle-kit`/`@esbuild-kit`, `minimatch`, `glob`). Nenhuma chega ao app empacotado (`npm audit --omit=dev` = 0), mas `tar` e `tinypool` rodam na máquina de quem builda.
Recomendação: atualizar `oxfmt` (0.41 → 0.82, deve resolver o `tinypool`) e acompanhar `electron-builder` e `drizzle-kit`. Usar `overrides` no `package.json` para `tar`/`minimatch` se não houver release logo. Ligar Dependabot ou Renovate.

### P2: média

**6. Sem medição de cobertura.** Não há `@vitest/coverage-v8` nem bloco `coverage` no `vitest.config.mts`. Pela leitura dos testes, a cobertura de `src/core` e `src/shared` parece alta (services, invoke, contrato, watch, money, dates, IPC), e a de `src/renderer` e `src/preload` é zero.
Recomendação: instalar `@vitest/coverage-v8`, configurar `coverage.include: ['src/core/**', 'src/shared/**', 'src/main/**']` com `thresholds` (por exemplo 80% de linhas) e um script `test:coverage`. Medir antes de escolher o limite.

**7. Renderer sem testes.** São ~1.500 linhas em rotas e componentes próprios (`TransactionForm.tsx` com 346, `transactions.tsx` com 335) sem nenhum teste. Há lógica delicada ali, como o `MoneyInput` (o commit `7065eca` corrigiu um bug de sinal nele) e o `lib/format.ts`.
Recomendação: um segundo projeto no Vitest (`test.projects`) com `environment: 'jsdom'` e Testing Library para os componentes com lógica (`MoneyInput`, `TransactionForm`, `lib/format.ts`, `lib/api.ts`), mockando `window.api`. Esse projeto pode rodar no Node comum, sem o Electron. Testes E2E (Playwright com Electron) podem vir depois.

**8. Rigor extra de tipos.** `noUncheckedIndexedAccess` gera 15 erros, quase todos do tipo `const [y, m] = s.split('-')` em `lib/format.ts`, `TransactionForm.tsx` e testes, que hoje assumem que o índice existe. `exactOptionalPropertyTypes` gera 4 erros em `core/handlers.ts` por diferença entre o tipo inferido do Zod e a assinatura dos services.
Recomendação: ligar `noUncheckedIndexedAccess` (custo baixo, pega bugs reais em parsing de datas) e avaliar `exactOptionalPropertyTypes` depois. Também vale `noFallthroughCasesInSwitch` e `noImplicitOverride`.

**9. Versão de Node não fixada.** Não há `engines` no `package.json` nem `.nvmrc`/`.node-version`. O ambiente local usa Node 26.
Recomendação: `.nvmrc` com a versão usada e `"engines": { "node": ">=24" }` (ou a que o time escolher), e usar a mesma versão no CI.

**10. Script de teste com dependência implícita.** `npm test` chama `electron ./node_modules/vitest/vitest.mjs run`, e não existe `test:watch`. Se o `postinstall` falhar silenciosamente (ABI errado), os testes quebram com erro pouco claro.
Recomendação: adicionar `test:watch` (mesmo comando sem `run`) e `test:coverage`; considerar um script `verify` (`typecheck && lint && test`) para usar no hook e no CI com um só comando.

### P3: baixa (melhorias)

**11. `README.md` não está versionado** (aparece como `??` no `git status`). Fazer commit dele.

**12. Sem `.editorconfig`.** Útil para editores que não usam o oxfmt (YAML, Markdown, SQL).

**13. `lang` ausente no HTML.** `src/renderer/index.html` não tem `<html lang="pt-BR">`, o que afeta leitores de tela e hifenização.

**14. Regras de teste.** No modo amplo do oxlint aparecem `expect` condicional em `tests/core/invoke.test.ts:43` e `Array#sort()` mutando arrays nos testes. Inofensivo hoje, mas vale corrigir quando o plugin `vitest` for ligado.

**15. Componentes grandes.** `TransactionForm.tsx` (346 linhas, 21 imports) e `transactions.tsx` (335 linhas, 20 imports) concentram muita coisa. As definições de `cell` dentro do `useMemo` são o padrão do TanStack Table (o aviso `no-unstable-nested-components` é falso positivo aqui), mas extrair as colunas para um módulo próprio facilitaria testes.

**16. Mensagem de commit.** O histórico já segue Conventional Commits (`feat(renderer):`, `fix:`, `chore:`). Se quiser garantir, `commitlint` no hook `commit-msg`.

## Pontos fortes

- **Segurança do Electron bem feita:** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, CSP restritiva no HTML, navegação bloqueada (`will-navigate`), `window.open` negado e só `https:` vai para o navegador externo, e fuses do Electron endurecidos no `electron-builder.yml` (`runAsNode: false`, integridade do asar, etc.).
- **IPC com contrato único e validado:** `src/shared/api.ts` define as operações com schema Zod, o `invoke` valida toda entrada antes de chamar o handler, erros viram `Result` tipado, e há teste garantindo que toda operação tem descrição e schema convertível em JSON Schema (bom para o estágio de MCP/CLI).
- **Domínio isolado do Electron:** teste `no-electron.test.ts` garante que `src/core` e `src/shared` não importam `electron`.
- **Testes de integração reais:** SQLite em memória com as migrações do Drizzle aplicadas, em vez de mocks.
- **TypeScript `strict`** (exceto o `noImplicitAny`), com typecheck separado para main/preload e renderer, e um único cast justificado em comentário no `invoke`.
- **Formatação automatizada** e verificada no script de lint.
- **Documentação** clara, com README de scripts e ARCHITECTURE.md atualizado.

## Plano sugerido

1. Ligar `noImplicitAny`, versionar o README e adicionar `.nvmrc`/`engines` (minutos).
2. Criar o workflow de CI com `typecheck`, `lint` e `test`.
3. Ampliar a configuração do oxlint, corrigir os avisos relevantes e rodar com `--deny-warnings`.
4. Adicionar hooks de pre-commit.
5. Atualizar `oxfmt` e tratar o `npm audit`; ligar Dependabot/Renovate.
6. Configurar cobertura com limites para `core`/`shared`/`main`.
7. Criar o projeto de testes do renderer (jsdom + Testing Library), começando por `MoneyInput` e `lib/format.ts`.
8. Ligar `noUncheckedIndexedAccess` e corrigir os 15 pontos.
