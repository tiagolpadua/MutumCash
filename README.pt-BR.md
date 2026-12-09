# MutumCash

[English](README.md) | **Português** | [Español](README.es.md)

App desktop de finanças pessoais que roda **100% local**, disponível em **inglês, português (Brasil) e espanhol**, com **qualquer moeda** (uma por instalação). Seus dados ficam em um arquivo SQLite no seu computador: sem conta, sem servidor e sem sincronização na nuvem.

## Status

**Etapa 2 de 3 concluída:** base, contas e lançamentos, além de backup e restauração.

| Etapa | Escopo                                                              | Status    |
| ----- | ------------------------------------------------------------------- | --------- |
| 1     | Base, contas, lançamentos (receita/despesa), saldos e resumo mensal | Concluída |
| 2     | Backup e restauração (`.zip` com cópia consistente do banco)        | Concluída |
| 3     | Operar o app por IA: servidor MCP (stdio e HTTP local) e CLI        | Planejada |

Cartões de crédito, faturas, parcelamentos, recorrência, transferências, orçamentos e tags já têm tabelas no schema, mas ainda não têm telas nem regras.

## Funcionalidades (etapas 1–2)

- **Visão geral:** receitas, despesas e resultado do mês; saldo atual e projetado para o fim do mês; saldo por conta; lançamentos recentes.
- **Contas:** criar, editar, arquivar e excluir (só sem lançamentos). Saldo inicial negativo é permitido.
- **Lançamentos:** receitas e despesas por conta, com categoria, data, observações e flag de pago. Filtro por conta e navegação por mês.
- **Primeira execução:** uma tela de boas-vindas pede idioma, região e moeda, e cria as categorias padrão nesse idioma.
- **Configurações:** altere idioma, região e moeda quando quiser, e gerencie backups.
- **Backup e restauração:** backups manuais em `.zip`, backups automáticos diários por pasta de dados (mantendo os 10 mais recentes em uma pasta configurável) e restauração sem reiniciar, com validação e backup de segurança automático.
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

Arquivo `mutumcash.db` na pasta de dados do app (`~/Library/Application Support/MutumCash/` no macOS, `%APPDATA%\MutumCash\` no Windows, `~/.config/MutumCash/` no Linux). Até a etapa 2, faça backup manual com o app **fechado**, copiando `mutumcash.db` junto com os arquivos `-wal` e `-shm`, se existirem.

## Documentação

- [ARCHITECTURE.md](ARCHITECTURE.md): arquitetura (em inglês).
- [CONTRIBUTING.md](CONTRIBUTING.md): como contribuir e como adicionar um idioma (em inglês).
- Para scripts, stack e convenções, veja o [README em inglês](README.md).

## Licença

MIT.
