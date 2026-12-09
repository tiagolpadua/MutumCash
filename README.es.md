# MutumCash

[English](README.md) | [Português](README.pt-BR.md) | **Español**

App de escritorio de finanzas personales que funciona **100% en local**, disponible en **inglés, portugués (Brasil) y español**, con **cualquier moneda** (una por instalación). Tus datos viven en un archivo SQLite en tu computadora: sin cuenta, sin servidor y sin sincronización en la nube.

## Estado

**Etapa 2 de 3 completada:** base, cuentas y movimientos, además de copia de seguridad y restauración.

| Etapa | Alcance                                                                         | Estado     |
| ----- | ------------------------------------------------------------------------------- | ---------- |
| 1     | Base, cuentas, movimientos (ingreso/gasto), saldos y resumen mensual            | Completada |
| 2     | Copia de seguridad y restauración (`.zip` con una copia consistente de la base) | Completada |
| 3     | Operar la app con IA: servidor MCP (stdio y HTTP local) y CLI                   | Planeada   |

Las tarjetas de crédito, facturas, cuotas, recurrencia, transferencias, presupuestos y etiquetas ya tienen tablas en el esquema, pero todavía no tienen pantallas ni reglas.

## Funcionalidades (etapas 1–2)

- **Resumen:** ingresos, gastos y resultado del mes; saldo actual y proyectado a fin de mes; saldo por cuenta; movimientos recientes.
- **Cuentas:** crear, editar, archivar y eliminar (solo sin movimientos). Se permite un saldo inicial negativo.
- **Movimientos:** ingresos y gastos por cuenta, con categoría, fecha, notas y marca de pagado. Filtro por cuenta y navegación por mes.
- **Primera ejecución:** una pantalla de bienvenida pide idioma, región y moneda, y crea las categorías predeterminadas en ese idioma.
- **Ajustes:** cambia idioma, región y moneda cuando quieras, y gestiona las copias de seguridad.
- **Copia de seguridad y restauración:** copias manuales en `.zip`, copias automáticas diarias por carpeta de datos (conservando las 10 más recientes en una carpeta configurable) y restauración sin reiniciar, con validación y copia de seguridad preventiva automática.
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

Archivo `mutumcash.db` en la carpeta de datos de la app (`~/Library/Application Support/MutumCash/` en macOS, `%APPDATA%\MutumCash\` en Windows, `~/.config/MutumCash/` en Linux). Hasta la etapa 2, haz la copia de seguridad manualmente con la app **cerrada**, copiando `mutumcash.db` junto con los archivos `-wal` y `-shm`, si existen.

## Documentación

- [ARCHITECTURE.md](ARCHITECTURE.md): arquitectura (en inglés).
- [CONTRIBUTING.md](CONTRIBUTING.md): cómo contribuir y cómo añadir un idioma (en inglés).
- Para scripts, stack y convenciones, consulta el [README en inglés](README.md).

## Licencia

MIT.
