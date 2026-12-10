# MutumCash

[English](README.md) | **Português** | [Español](README.es.md)

App desktop de finanças pessoais que roda **100% local**, disponível em **inglês, português (Brasil) e espanhol**, com **qualquer moeda** (uma por instalação). Seus dados ficam em uma pasta que você escolhe no seu computador (por exemplo, uma pasta local ou sincronizada na nuvem): sem conta, sem servidor e sem sincronização na nuvem embutida.

## Status

**Etapa 3 de 3 concluída:** base, contas e lançamentos, backup e restauração, e acesso por IA local via MCP (stdio) e CLI.

| Etapa | Escopo                                                              | Status    |
| ----- | ------------------------------------------------------------------- | --------- |
| 1     | Base, contas, lançamentos (receita/despesa), saldos e resumo mensal | Concluída |
| 2     | Backup e restauração (`.zip` com cópia consistente do banco)        | Concluída |
| 3     | Operar o app por IA: servidor MCP (stdio) e CLI                     | Concluída |

Cartões de crédito, faturas, parcelamentos, recorrência, transferências, orçamentos e tags já têm tabelas no schema, mas ainda não têm telas nem regras.

## Funcionalidades (etapas 1–3)

- **Visão geral:** receitas, despesas e resultado do mês; saldo atual e projetado para o fim do mês; saldo por conta; lançamentos recentes.
- **Contas:** criar, editar, arquivar e excluir (só sem lançamentos). Saldo inicial negativo é permitido.
- **Lançamentos:** receitas e despesas por conta, com categoria, data, observações e flag de pago. Filtro por conta e navegação por mês.
- **Pasta de dados:** escolha onde seus dados ficam. A tela inicial permite criar uma pasta de dados, abrir uma existente, reabrir pastas recentes ou mover dados antigos para uma pasta. Uma cópia de trabalho local mantém a interface rápida, enquanto cópias consistentes são publicadas automaticamente na pasta (com proteção por lock e conflito ao usar em vários computadores).
- **Menu Arquivo e status de sincronização:** menu nativo **Arquivo** e um indicador na barra lateral mostrando quando a pasta foi salva pela última vez.
- **Primeira execução:** ao abrir uma pasta pela primeira vez, uma tela de boas-vindas pede idioma, região e moeda, e cria as categorias padrão nesse idioma.
- **Configurações:** altere idioma, região e moeda quando quiser, e gerencie backups.
- **Backup e restauração:** backups manuais em `.zip`, backups automáticos diários por pasta de dados (mantendo os 10 mais recentes em uma pasta configurável) e restauração sem reiniciar, com validação e backup de segurança automático.
- **IA local:** servidor MCP (`--mcp`) e CLI (`--cli`) usando as mesmas operações da interface.
- A tela se atualiza sozinha quando outro processo grava no banco.
- Tema claro/escuro seguindo o sistema.

## Primeiros passos

Requisitos: Node.js (versão em `.nvmrc`) e npm. O `better-sqlite3` é um módulo nativo, compilado para o Electron no `postinstall` (no macOS, pode ser preciso `xcode-select --install`).

```bash
npm install
npm run dev
```

> `npm run dev` **não** funciona com a variável `ELECTRON_RUN_AS_NODE` definida (acontece em alguns terminais do VS Code). Se o app não abrir, rode `unset ELECTRON_RUN_AS_NODE`.

Antes de commitar: `npm run verify` (typecheck + lint + testes com cobertura mínima de 80%). A CI roda o mesmo.

## Banco de dados

- **Pasta de dados (escolhida por você):** guarda a cópia publicada `mutumcash.db`, o manifesto `mutumcash.json`, o lock `mutumcash.lock.json` e `backups/` (cópias de conflito).
- **Cópia de trabalho local:** com uma pasta aberta, o app usa `folders/<folderId>/work.db` dentro da pasta `userData` do Electron (`~/Library/Application Support/MutumCash/` no macOS, `%APPDATA%\MutumCash\` no Windows, `~/.config/MutumCash/` no Linux).
- **Backups:** use **Configurações → Backup** para backups manuais, automáticos e restauração. Não é preciso copiar arquivos à mão.

## Uso com IA local

O MutumCash inclui um **servidor MCP (`--mcp`)** via stdio e uma **CLI (`--cli`)**. Exemplo no macOS com o Claude Code:

```bash
claude mcp add mutumcash -- /Applications/MutumCash.app/Contents/MacOS/MutumCash --mcp
```

- Sem `--db`, a IA trabalha na cópia de trabalho local da pasta de dados aberta mais recentemente. Abra o MutumCash e escolha uma pasta de dados antes; caso contrário, `--mcp`/`--cli` terminam com erro.
- Com o app fechado, as gravações da IA vão para a cópia de trabalho local e chegam à pasta de dados sincronizada na próxima vez que o app abrir essa pasta.
- A restauração de backup fica bloqueada enquanto um cliente de IA estiver conectado, e `--mcp`/`--cli` se recusam a iniciar durante uma restauração.
- Em desenvolvimento, `ELECTRON_RUN_AS_NODE` **não** pode estar definida ao lançar o binário do Electron com `--mcp`.
- **Limitação conhecida (Windows):** o `mutumcash.exe` é um aplicativo de interface gráfica; os modos headless ainda não foram verificados no Windows.

Detalhes, caminhos em outras plataformas e configuração genérica no [README em inglês](README.md#use-with-local-ai).

## Documentação

- [ARCHITECTURE.md](docs/ARCHITECTURE.md): arquitetura (em inglês).
- [CONTRIBUTING.md](CONTRIBUTING.md): como contribuir e como adicionar um idioma (em inglês).
- Para scripts, stack e convenções, veja o [README em inglês](README.md).

## Licença

MIT.
