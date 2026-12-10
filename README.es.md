# MutumCash

[English](README.md) | [Português](README.pt-BR.md) | **Español**

App de escritorio de finanzas personales que funciona **100% en local**, disponible en **inglés, portugués (Brasil) y español**, con **cualquier moneda** (una por instalación). Tus datos viven en una carpeta que eliges en tu computadora (por ejemplo, una carpeta local o sincronizada en la nube): sin cuenta, sin servidor y sin sincronización en la nube integrada.

## Estado

**Etapa 3 de 3 completada:** base, cuentas y movimientos, copia de seguridad y restauración, y acceso con IA local mediante MCP (stdio) y CLI.

| Etapa | Alcance                                                                         | Estado     |
| ----- | ------------------------------------------------------------------------------- | ---------- |
| 1     | Base, cuentas, movimientos (ingreso/gasto), saldos y resumen mensual            | Completada |
| 2     | Copia de seguridad y restauración (`.zip` con una copia consistente de la base) | Completada |
| 3     | Operar la app con IA: servidor MCP (stdio) y CLI                                | Completada |

Las tarjetas de crédito, facturas, cuotas, recurrencia, transferencias, presupuestos y etiquetas ya tienen tablas en el esquema, pero todavía no tienen pantallas ni reglas.

## Funcionalidades (etapas 1–3)

- **Resumen:** ingresos, gastos y resultado del mes; saldo actual y proyectado a fin de mes; saldo por cuenta; movimientos recientes.
- **Cuentas:** crear, editar, archivar y eliminar (solo sin movimientos). Se permite un saldo inicial negativo.
- **Movimientos:** ingresos y gastos por cuenta, con categoría, fecha, notas y marca de pagado. Filtro por cuenta y navegación por mes.
- **Carpeta de datos:** elige dónde viven tus datos. La pantalla inicial permite crear una carpeta de datos, abrir una existente, reabrir carpetas recientes o mover datos antiguos a una carpeta. Una copia de trabajo local mantiene la interfaz rápida mientras se publican automáticamente copias consistentes en la carpeta (con protección por bloqueo y conflictos al usarla en varias computadoras).
- **Menú Archivo y estado de sincronización:** menú nativo **Archivo** y un indicador en la barra lateral que muestra cuándo se guardó la carpeta por última vez.
- **Primera ejecución:** al abrir una carpeta por primera vez, una pantalla de bienvenida pide idioma, región y moneda, y crea las categorías predeterminadas en ese idioma.
- **Ajustes:** cambia idioma, región y moneda cuando quieras, y gestiona las copias de seguridad.
- **Copia de seguridad y restauración:** copias manuales en `.zip`, copias automáticas diarias por carpeta de datos (conservando las 10 más recientes en una carpeta configurable) y restauración sin reiniciar, con validación y copia de seguridad preventiva automática.
- **IA local:** servidor MCP (`--mcp`) y CLI (`--cli`) con las mismas operaciones que la interfaz.
- La pantalla se actualiza sola cuando otro proceso escribe en la base.
- Tema claro/oscuro según el sistema.

## Primeros pasos

Requisitos: Node.js (versión en `.nvmrc`) y npm. `better-sqlite3` es un módulo nativo, compilado para Electron en el `postinstall` (en macOS puede hacer falta `xcode-select --install`).

```bash
npm install
npm run dev
```

> `npm run dev` **no** funciona con la variable `ELECTRON_RUN_AS_NODE` definida (ocurre en algunas terminales de VS Code). Si la app no abre, ejecuta `unset ELECTRON_RUN_AS_NODE`.

Antes de hacer commit: `npm run verify` (typecheck + lint + pruebas con cobertura mínima del 80%). La CI ejecuta lo mismo.

## Base de datos

- **Carpeta de datos (elegida por ti):** guarda la copia publicada `mutumcash.db`, el manifiesto `mutumcash.json`, el bloqueo `mutumcash.lock.json` y `backups/` (copias de conflicto).
- **Copia de trabajo local:** con una carpeta abierta, la app usa `folders/<folderId>/work.db` dentro de la carpeta `userData` de Electron (`~/Library/Application Support/MutumCash/` en macOS, `%APPDATA%\MutumCash\` en Windows, `~/.config/MutumCash/` en Linux).
- **Copias de seguridad:** usa **Ajustes → Copia de seguridad** para copias manuales, automáticas y restauración. No hace falta copiar archivos a mano.

## Uso con IA local

MutumCash incluye un **servidor MCP (`--mcp`)** por stdio y una **CLI (`--cli`)**. Ejemplo en macOS con Claude Code:

```bash
claude mcp add mutumcash -- /Applications/MutumCash.app/Contents/MacOS/MutumCash --mcp
```

- Sin `--db`, la IA trabaja en la copia de trabajo local de la carpeta de datos abierta más recientemente. Abre MutumCash y elige una carpeta de datos antes; si no, `--mcp`/`--cli` terminan con un error.
- Con la app cerrada, las escrituras de la IA van a la copia de trabajo local y llegan a la carpeta de datos sincronizada la próxima vez que la app abra esa carpeta.
- La restauración de copias de seguridad queda bloqueada mientras haya un cliente de IA conectado, y `--mcp`/`--cli` se niegan a iniciar durante una restauración.
- En desarrollo, `ELECTRON_RUN_AS_NODE` **no** debe estar definida al lanzar el binario de Electron con `--mcp`.
- **Limitación conocida (Windows):** `mutumcash.exe` es una aplicación de interfaz gráfica; los modos headless todavía no se han verificado en Windows.

Detalles, rutas en otras plataformas y configuración genérica en el [README en inglés](README.md#use-with-local-ai).

## Documentación

- [ARCHITECTURE.md](docs/ARCHITECTURE.md): arquitectura (en inglés).
- [CONTRIBUTING.md](CONTRIBUTING.md): cómo contribuir y cómo añadir un idioma (en inglés).
- Para scripts, stack y convenciones, consulta el [README en inglés](README.md).

## Licencia

MIT.
