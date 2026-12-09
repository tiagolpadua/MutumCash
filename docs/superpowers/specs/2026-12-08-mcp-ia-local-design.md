# MCP integrado — operar o MutumCash por IA local

> Etapa 3 do roadmap (fundação → backup → IA). Feita antes dos cartões, por decisão do Tiago. **Construída depois que o `feat/i18n` for mesclado no `main`** (decisão do Tiago): este design já usa os nomes, descrições e erros do i18n.
>
> Base: [fundação](archived/2026-12-08-fundacao-contas-lancamentos-design.md), [i18n](archived/2026-12-08-i18n-design.md), [backup](2026-12-08-backup-restore-design.md), [ARCHITECTURE.md](../../../ARCHITECTURE.md).

## Intenção e porquê

Tudo o que dá para fazer na tela do MutumCash deve poder ser feito por uma **IA rodando localmente** (Claude Code, Codex CLI, LM Studio, Grok CLI…). Os dois usos que motivam a etapa:

1. **Lançar conversando:** "gastei 45 no mercado ontem no Nubank", ou entregar um PDF de extrato ao Claude e pedir para ele inserir os lançamentos.
2. **Analisar o histórico:** "quanto gastei com alimentação em 2026?", "qual mês fechou no vermelho?".

O núcleo já foi desenhado para isso: o contrato `src/shared/api.ts` (nome, schema zod, descrição, `destructive`) e `invoke(db, nome, entrada)` do `src/core` rodam sem Electron. O MCP e a CLI são **mais um canal** sobre o mesmo contrato, como o IPC.

## Objetivos

1. `MutumCash --mcp`: o próprio executável do app vira um servidor MCP via **stdio**, sem abrir janela, funcionando com o app aberto ou fechado.
2. **Toda operação do contrato vira uma ferramenta MCP automaticamente**: as de hoje, as do i18n (`settings.*`), as do backup (`backup.create`, `backup.list`) e as futuras (cartões, faturas) aparecem sem trabalho extra no canal.
3. `MutumCash --cli <operação> [json]`: mesma coisa para scripts e clientes sem MCP.
4. Operações novas no contrato, voltadas para os dois usos acima:
   - `transactions.search`: busca por período livre com filtros.
   - `summary.groupBy`: totais agrupados por categoria, mês ou conta num período.
   - `transactions.createMany`: lote de lançamentos, tudo-ou-nada, com modo simulação e aviso de possíveis duplicados.
5. Corrigir o que vira bug real com dois processos no mesmo banco (ver Pré-requisitos) e cumprir o "Stage 3 hook" do backup: **restore recusa enquanto um processo MCP/CLI tiver o banco aberto**.
6. Documentar no README como ligar o Claude Code (e clientes equivalentes) ao MutumCash.

## Não-objetivos

- **Clientes remotos** (ChatGPT web/app, grok.com, API da xAI): exigiriam servidor HTTP exposto à internet. Fora, por decisão do Tiago.
- **Servidor HTTP local** (Streamable HTTP em 127.0.0.1): só faria sentido para clientes que não falam stdio; nenhum dos alvos precisa.
- **SQL livre (mesmo só leitura)** para a IA: prende a IA ao schema interno, abre espaço para errar a regra de saldo e as unidades menores, e quebra a cada migração. Reavaliar só se as consultas estruturadas se mostrarem insuficientes.
- **Cartões, faturas, parcelamento**: etapa própria, depois. Até lá, um extrato de cartão só pode ser lançado como despesas numa conta.
- **Telas novas** para busca/agrupamento/lote: as operações ficam no contrato e a tela pode usá-las depois, mas não nesta etapa.
- **Importador de PDF/OFX dentro do app**: a leitura do PDF é trabalho da IA; o app só recebe lançamentos estruturados.
- **Tradução das mensagens no canal MCP/CLI**: a IA recebe a mensagem em inglês que o `Result` já traz (mais `code`, `key`, `params`) e fala com o usuário no idioma dele.
- **Restore pela IA**: continua fora do contrato, como decidido no design do backup.

## Anti-objetivos (seria fracasso mesmo funcionando)

- Regra de negócio dentro da camada MCP/CLI. Ela só traduz contrato ↔ protocolo; validação e regras ficam em `src/core`, senão IA e tela divergem.
- Qualquer porta de rede aberta.
- Qualquer coisa além do protocolo escrita no **stdout** no modo `--mcp` (corrompe o JSON-RPC). Logs vão para stderr.
- Lote que grava pela metade quando um item falha.
- Restore trocando o arquivo do banco enquanto um processo MCP/CLI está conectado (corrompe em WAL).
- Valores em ponto flutuante na interface com a IA. Dinheiro continua inteiro em unidades menores da moeda configurada.

## Restrições

- Tudo do i18n vale: descrições do contrato e `.describe()` em **inglês**; dinheiro em **unidades menores** (`*Minor`) da moeda da instalação (0, 2 ou 3 casas); erros do core como `AppError(code, key, params)` e `Result` de erro `{ code, key, params, message }`, com `message` em inglês.
- **Fuse `runAsNode: false`** no `electron-builder.yml`: o binário empacotado não roda como Node comum (`ELECTRON_RUN_AS_NODE` não funciona). O modo MCP/CLI precisa ser tratado pelo **main do Electron** lendo `process.argv`. Não mudar o fuse.
- `better-sqlite3` está compilado para o ABI do Electron: o servidor tem que rodar dentro do binário do app (por isso pacote Node separado foi descartado).
- `src/core` nunca importa `electron` (há teste). O servidor MCP e a CLI moram em `src/core` e recebem o `Db` pronto; o main só decide o modo e abre o banco.
- Qualidade: `npm run verify` (typecheck + lint com warnings falhando + cobertura ≥ 80%).
- Clientes de IA (API da Anthropic, entre outros) só aceitam nomes de ferramenta `^[a-zA-Z0-9_-]{1,64}$`: **sem ponto**.

## Abordagens consideradas

- **A) O app é o servidor MCP via stdio (`MutumCash --mcp`) — escolhida pelo Tiago.** O cliente de IA executa o binário do app com `--mcp`; o main detecta a flag, não cria janela, abre o banco pelo core e serve MCP em stdin/stdout. Funciona com o app fechado; se aberto, o `watch` existente atualiza a tela. CLI sai quase de graça pelo mesmo caminho. Custo: dois processos gravando no mesmo arquivo (resolvido por WAL + `busy_timeout` + os pré-requisitos abaixo) e stdio de executável GUI no Windows a verificar.
- **B) App aberto expõe HTTP local com token.** Um só processo, sem concorrência, mas só funciona com o app aberto e acrescenta porta + token por cliente sem ganho para clientes locais.
- **C) Pacote Node separado (`npx mutumcash-mcp`).** Descartado: outro binário do `better-sqlite3` (ABI do Node) e risco de versão de schema diferente da do app instalado.

Ordem: **depois do i18n** (escolha do Tiago), para o MCP nascer com nomes, descrições e erros definitivos em vez de o i18n ter que ser refeito por cima das operações novas, da CLI e do MCP.

## Desenho

### Modos de execução (main)

`src/main/index.ts` lê `process.argv` antes de qualquer janela:

| Argumentos                     | Comportamento                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| (nenhum)                       | app normal, como hoje                                                                                      |
| `--mcp`                        | sem janela; no macOS `app.dock?.hide()`; abre o banco; serve MCP por stdio até o stdin fechar; encerra     |
| `--cli <op> [json]`            | sem janela; executa uma operação; imprime o `Result` em JSON no stdout; exit 0 se `ok`, 1 se erro          |
| `--cli --list`                 | lista as operações (nome, descrição, destrutiva, só leitura) em JSON                                       |
| `--db <caminho>` (com os dois) | usa outro arquivo de banco (dev e testes); sem ela, o mesmo caminho que o app usa (ver "Caminho do banco") |

A análise dos argumentos fica numa função pura (`parseMode(argv)`) testável; em dev o Electron injeta argumentos próprios em `argv`, então a função procura as flags em vez de posições fixas. No modo MCP/CLI, `console.log` é redirecionado para stderr antes de abrir o banco. Erro ao abrir o banco: mensagem em stderr e exit 1 (nada de `dialog.showErrorBox`).

Os modos MCP/CLI **não** pegam lock de instância única e não interferem com uma janela do app já aberta. Só o app aplica um restore pendente (design do backup); MCP/CLI não. Se houver um restore pendente, MCP/CLI recusam com mensagem em stderr e exit 1 ("um restore está aguardando o app ser reaberto"), para não abrir um banco que está para ser trocado. _(decisão minha)_

### Caminho do banco

Uma única função no main, usada pelo app e pelos modos MCP/CLI, resolve o caminho do banco (hoje `userData/mutumcash.db`). Se no futuro o local dos dados se tornar configurável, a preferência tem de ficar num arquivo fixo dentro de `userData`, legível sem janela, e ser lida por essa mesma função — senão a IA grava num banco diferente e vazio. _(decisão minha)_

### Trava de uso pelo MCP/CLI (Stage 3 hook do backup)

- Enquanto tiverem o banco aberto, os processos `--mcp` e `--cli` mantêm um arquivo de trava ao lado do banco (`mutumcash.db.agents/<pid>.lock`, com pid e horário), criado ao abrir e removido ao fechar (stdin fechado, SIGTERM, SIGINT, `exit`).
- O ponto de checagem que o design do backup deixou em `backup:restore` lista as travas e ignora as de processos que não existem mais (pid morto → apaga o arquivo). Havendo trava viva, o restore recusa com `CONFLICT` e uma chave i18n nova (`errors.restoreBlockedByAgent`, en/pt-BR/es) dizendo para fechar o cliente de IA.
- Um processo `--mcp` aberto enquanto o restore já está em andamento é coberto pela regra do restore pendente acima. _(decisões minhas; mecanismo exato de trava fica com o builder desde que passe nesses testes)_

### Servidor MCP (`src/core/mcp/`)

- SDK oficial `@modelcontextprotocol/sdk` (1.x). Usar o `Server` de baixo nível com handlers de `tools/list` e `tools/call`, gerando o JSON Schema de cada operação com `z.toJSONSchema()` do zod 4 (evita depender da integração zod do SDK). _(decisão minha, recomendada)_
- `createMcpServer(db)` devolve o servidor; o main conecta um `StdioServerTransport`. Testes usam o `InMemoryTransport` do SDK com banco `:memory:`.
- **Uma ferramenta por operação do contrato**, gerada por iteração sobre `api`:
  - nome: o nome da operação com `.` trocado por `_` (`transactions.create` → `transactions_create`); o mapeamento reverso é uma tabela, não `replace`;
  - `description`: a do contrato;
  - `inputSchema`: JSON Schema do schema zod de entrada;
  - `annotations`: `readOnlyHint` (nova flag `readOnly` do contrato, abaixo), `destructiveHint` (flag `destructive`), `openWorldHint: false`.
- `tools/call` → `invoke(db, nome, argumentos)`.
  - Sucesso: `content` com o JSON do resultado em texto e `structuredContent` com o mesmo objeto (envolvido em `{ result }` quando for array ou `null`).
  - Erro: `isError: true`, `content` em texto `CODE (key): message` (mensagem em inglês do `Result`) e `structuredContent` com o objeto de erro inteiro. Erros de regra são resposta normal para a IA corrigir, não exceção de protocolo.
- **`instructions` do servidor** (texto curto, em inglês) com o que a IA precisa saber antes de chamar qualquer coisa:
  - chamar `settings_get` primeiro; se vier `null`, o app não foi inicializado: perguntar ao usuário idioma, região e moeda e chamar `settings_initialize`;
  - valores são inteiros em unidades menores da moeda configurada (`minorDigits` vem do `settings_get`; ex.: R$ 45,90 com 2 casas = 4590), sempre positivos nos lançamentos (o `kind` define o sinal);
  - datas `YYYY-MM-DD`, meses `YYYY-MM`; IDs vêm de `accounts_list`/`categories_list`;
  - roteiro de importação de extrato: listar contas e categorias → montar os itens → `transactions_createMany` com `dryRun: true` → mostrar a prévia e os possíveis duplicados ao usuário → só então `dryRun: false`;
  - ferramentas destrutivas exigem confirmação explícita do usuário.
- Sem resources/prompts nesta etapa.

### CLI (`src/core/cli.ts`)

`runCli(db, argv, out)` sem efeitos globais (recebe onde escrever), para ser testável. JSON de entrada como segundo argumento; ausente = `{}`. Saída sempre o `Result` em JSON. Operações destrutivas rodam sem pedir confirmação (quem chama a CLI é quem decide).

### Mudanças no contrato (`src/shared/api.ts`)

- `OperationDef` ganha `readOnly: boolean`, declarado **em cada operação** (não inferido do nome). `true` para `accounts.list`, `categories.list`, `transactions.list`, `transactions.search`, `summary.month`, `summary.groupBy`, `settings.get`, `backup.list`; `false` para o resto (inclusive `backup.create`, que grava um arquivo).
- **`settings.update` passa a `destructive: true`**: trocar a moeda com `confirmRelabel` muda o significado de todos os valores gravados. A tela já confirma antes; a flag faz o cliente de IA confirmar também. `settings.initialize` fica exposto (não destrutivo) para a IA poder configurar um banco novo conversando. _(decisões minhas)_
- `transactions.search` (readOnly):
  - entrada: `from?`, `to?` (`YYYY-MM-DD`, inclusivos), `accountId?`, `categoryId?` (aceita `null` = sem categoria), `kind?`, `paid?`, `text?` (contém, sem diferenciar maiúsculas, em descrição e observações), `minMinor?`, `maxMinor?`, `limit` (padrão 200, máximo 1000), `offset` (padrão 0);
  - saída: `{ items: TransactionRow[]; total: number }` — `total` é a contagem sem paginação, para a IA saber se precisa pedir mais;
  - ordem: data desc, id desc (igual a `transactions.list`).
- `summary.groupBy` (readOnly):
  - entrada: `from`, `to` (obrigatórios), `by: 'category' | 'month' | 'account'`, `kind?`, `accountId?`, `paid?`;
  - saída: `Array<{ key: number | string | null; label: string | null; incomeMinor; expenseMinor; resultMinor; count }>` — `key` é o id (categoria/conta) ou `YYYY-MM`; `null` para "sem categoria"; ordenado por mês asc em `month` e por despesas desc nos demais; grupos sem lançamento não aparecem;
  - mesmo critério do resumo do mês: lançamentos pagos e pendentes, salvo filtro `paid`.
- `transactions.createMany` (não destrutiva, não readOnly):
  - entrada: `items` (1 a 500 itens no formato de `transactions.create`), `dryRun: boolean` (obrigatório, para a IA ter que decidir);
  - todas as regras do `createTransaction` valem para cada item (conta existe e não está arquivada, categoria do mesmo tipo); erro de validação de um item aponta o índice no campo (`items.12.amountMinor`), via `params.field` como os erros atuais;
  - gravação numa transação SQL **imediata** (`{ behavior: 'immediate' }`, como o i18n já faz): ou tudo, ou nada;
  - saída: `{ created: Transaction[]; duplicates: Array<{ index: number; existingIds: number[]; batchIndexes: number[] }> }` — em `dryRun`, `created` vem vazio e nada é gravado; `duplicates` vem nos dois modos;
  - **possível duplicado** = mesma conta, mesmo tipo, mesmo valor e mesma data que um lançamento já existente (`existingIds`) ou que outro item do mesmo lote (`batchIndexes`). Só aviso: não bloqueia a gravação. A IA mostra ao usuário e remove os itens que ele não quiser.
- As operações novas precisam de handlers e services em `src/core/services/` com testes, como as atuais, e chaves i18n novas (en/pt-BR/es) para os erros que introduzirem.

### Pré-requisitos (o que vira bug com dois processos)

O i18n já resolve a corrida no seed (agora dentro de `settings.initialize`, em transação imediata). Falta:

1. **Watch robusto:** `core/watch.ts` só encerra quando o banco estiver de fato fechado (`db.$client.open === false`); outros erros do pragma (ex.: `SQLITE_BUSY`) são ignorados e o próximo tique tenta de novo; exceção lançada por `onChange` é capturada e logada sem derrubar o timer.
2. **Escritas concorrentes:** operações que leem e depois gravam e ainda não usam transação imediata (`transactions.update`, `transactions.togglePaid`, `accounts.update`, `accounts.archive`, `accounts.delete`, `transactions.delete`) passam a usar, para não falhar com `SQLITE_BUSY` na promoção de leitura para escrita. O builder confere quais o i18n já cobriu.

As outras pendências registradas (resumo sem conta contando linhas sem conta, assinatura do pacote) ficam fora desta etapa.

### Configuração nos clientes (README)

Seção nova no README com:

- Claude Code (macOS, app instalado): `claude mcp add mutumcash -- /Applications/MutumCash.app/Contents/MacOS/MutumCash --mcp`
- Equivalentes para Windows/Linux (caminho do executável) e o bloco JSON genérico `{"command": "...", "args": ["--mcp"]}` usado por Codex CLI, LM Studio etc.
- Em desenvolvimento: script `npm run mcp:dev` que compila (`electron-vite build`) e roda `electron . --mcp --db <arquivo de dev>`, e o comando `claude mcp add` correspondente.
- Exemplo de uso da CLI.
- Aviso: restore pela tela fica bloqueado enquanto um cliente de IA estiver conectado.

### Testes

- `parseMode` (main): todas as combinações da tabela, inclusive argumentos extras do Electron em dev.
- Servidor MCP com `InMemoryTransport` + `:memory:`: lista uma ferramenta por operação do contrato (teste que falha se uma operação nova não virar ferramenta), nomes válidos pela regex, annotations corretas (`settings.update` destrutiva, `settings.get` só leitura), chamada com sucesso, erro de validação e erro de regra viram `isError` com `code`/`key`.
- CLI: `--list`, sucesso, erro (exit code), JSON malformado.
- Services novos: filtros e paginação do search; agrupamentos (inclusive "sem categoria"); createMany tudo-ou-nada, dryRun sem gravar, duplicados contra o banco e dentro do lote, índice do item no erro.
- Trava: criada ao abrir e removida ao fechar; restore recusa com trava viva e ignora (e apaga) trava de pid morto; MCP/CLI recusam com restore pendente.
- Pré-requisitos: watch sobrevive a erro de pragma e a `onChange` que lança; update concorrente de duas conexões no mesmo arquivo não falha com `SQLITE_BUSY`.
- Fumaça manual (registrada no relatório da entrega): `npm run mcp:dev` ligado ao Claude Code; criar lançamento pela IA com o app aberto e ver a tela atualizar.

## Deixado para o builder

- Estrutura interna de `src/core/mcp/` e como gerar a tabela nome-de-ferramenta ↔ operação.
- Texto exato das `instructions` e das descrições das operações novas (inglês, no estilo das atuais).
- Como redirecionar `console.log` e o encerramento limpo (stdin fechado, SIGTERM) fechando o banco e removendo a trava.
- Busca por texto sem diferenciar acentos: desejável, não obrigatória.
- Verificar stdio no Windows (executável GUI) se houver ambiente; se não funcionar, registrar como limitação conhecida no README em vez de mudar a abordagem.
- Se a primeira abertura simultânea de um banco novo pelos dois processos causar problema nas migrações, proteger o `migrate` com transação imediata.
- Se o backup ainda não estiver mesclado quando esta etapa começar: a trava e o teste do restore entram junto com o backup, e o resto não depende dele.
