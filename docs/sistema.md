# Rapisys — repaso del sistema

> Documento base para explicar el sistema completo. Resume qué es, cómo fluye un proceso de venta, cómo está construido,
> en qué estado está y qué huecos conocidos quedan. Última actualización: 2026-12-01.

## 1. Qué es

Rapisys gestiona **procesos de venta de repuestos** (a contrato o a crédito), de punta a punta:

- qué se le vende al cliente,
- qué se compra a los proveedores,
- cómo pasa por la bodega,
- qué se entrega,
- cuánto se cobra y cuánto queda de utilidad.

Todo es **por organización**: cada tabla de negocio lleva `organization_id` y la base de datos hace cumplir los permisos
(roles `admin`, `operator` y lectura) con RLS. El dinero va siempre en **centavos enteros** (`*_cents`, `bigint`).

## 2. Módulos

| Módulo | Para qué sirve |
|---|---|
| **Procesos** (`/contratos`) | El corazón. Estados: Nuevo → En ejecución → Entregado → Facturado → Por cobrar → Cobrado. Cada proceso tiene listas de líneas, compras, abastecimiento, entregas, pagos, gastos, archivos y la revisión de utilidad. |
| **Bodega** (`/bodega`) | Items (existencias por lote, costos por proveedor, margen), activos (vehículos y maquinaria, con N.º de unidad) y proveedores. |
| **Directorio** (`/directorio`) | Clientes (empresas, instituciones, personas) y responsables de contrato. |
| **Bancos** (`/bancos`) | Cuentas, movimientos con saldo corriente, conciliación contra el estado de cuenta y transferencias entre cuentas propias. |
| **Ajustes** (`/ajustes`) | Datos de la organización y miembros (invitaciones y roles). |

## 3. El flujo de una venta

1. **Líneas.** Se cargan las líneas del proceso (a mano, por CSV o desde una factura de compra en procesos a crédito), con su precio referencial.
2. **Compras.** Se registra la factura del proveedor, a mano o desde el **XML del SRI**. Primero es un *borrador* (se puede dejar incompleto) y luego se *completa*.
   - Los productos que no existen se crean al completar.
   - **Transporte:** una línea de la factura marcada como transporte, o un monto aparte (con su IVA), se **reparte entre los productos por valor** y forma parte del costo de cada unidad.
3. **Abastecimiento.** Cada línea de factura se **asigna** a líneas del proceso. Lo que llega se **recibe** y entra a la bodega como un **lote** (con proveedor, costo y transporte de esa factura). Lo que no se asignó queda libre en bodega.
4. **Entregas.** Se arma la entrega con las líneas que tienen todo su stock asignado; sale el documento imprimible. Una entrega se puede anular.
5. **Pagos.** Las facturas se pagan (por una cuenta de Bancos o en efectivo), se dejan a crédito (con vencimiento) o se cubren con anticipos a proveedores. Una sola transferencia puede cubrir la factura y su transporte aparte.
6. **Revisión y cobro.** La utilidad se calcula sobre lo realmente pagado: costo **con IVA más el transporte** repartido. Los gastos del proceso restan utilidad.
7. **Bancos.** Cada pago, anticipo, gasto y cobro hecho desde una cuenta aparece en sus movimientos. Se concilian en lote contra el estado de cuenta; las transferencias entre cuentas propias dejan una salida y un ingreso, cada lado conciliable por separado.

### Cómo viaja el costo

```
línea de factura ──(costo, IVA, transporte por unidad)──▶ lote de bodega ──▶ tramo asignado a una línea del proceso
                                                                                      │
                                                          utilidad / cobro: cantidad × (costo × (1+IVA) + transporte por unidad)
```

El transporte por unidad se guarda ya con IVA. Si se cambia el transporte de una compra, se recalcula en lotes y asignaciones.

## 4. Cómo está construido

- **Next.js 16** (App Router) y **Supabase** (Auth, Postgres con RLS). UI con shadcn sobre Base UI, íconos Hugeicons.
- **Lógica de negocio en SQL:** compras, recepción, asignación, conciliación, transferencias y las vistas de utilidad son funciones de Postgres (`supabase/migrations/`). El navegador no calcula costos.
- **Listados paginados** (50 por página) y búsquedas en el servidor.
- **Interfaz:** celdas de borde a borde; barra de título, cifras y paginación en una **barra inferior** (escritorio); en móvil, una **barra de contexto** con las mismas cifras, la paginación y las acciones. Los formularios tienen los campos sueltos con aire, sin líneas entre celdas.
- **Pruebas:** Vitest (211). La del panel de conciliación de abastecimiento es inestable bajo carga.
- Reglas del proyecto: ver `README.md` y `AGENTS.md`.

## 5. Estado actual

- Último commit: `f488969`. Hay cambios sin commit de la **barra de contexto móvil**.
- **Migraciones recientes** (se aplican en orden; todas se pueden repetir sin error). **Todas aplicadas en la base** al 2026-12-01:
  `20261117100000` transporte · `…110000` movimientos del banco · `…120000` conciliación · `…130000` índices de Bancos ·
  `…140000` transferencias · `…150000` editar datos de factura · `…160000` vista `items_with_stock` · `…170000` N.º de unidad de activos ·
  `…180000` gastos con cuenta bancaria (y conciliación de gastos) · `…190000` cobro del proceso (`contract_collections`).
- Casi nada de lo reciente se probó en un navegador: se validó con `tsc`, `eslint` y los tests.

## 6. Huecos conocidos

1. ~~**Gastos del proceso sin cuenta bancaria**~~ — resuelto (migración `20261117180000`): un gasto no pagado en efectivo se asocia a una cuenta, aparece en sus movimientos como «Gasto» y se concilia.
2. ~~**Cobros a clientes**~~ — resuelto (migración `20261117190000`): el cobro es **total** y se registra al pasar el proceso a «Cobrado» (monto sugerido = monto del proceso o, en crédito, lo entregado; fecha, forma de pago, cuenta de Bancos y comprobante). Entra a la cuenta como ingreso conciliable. Volver a «Por cobrar» deshace el cobro (no si ya está conciliado).
3. ~~**N.º de unidad** sin aparecer en listas y entregas~~ — resuelto: aparece en la ficha de la lista del proceso, su formulario, el alta rápida de activos, la búsqueda y el documento de entrega.
4. **Responsable de la cuenta:** viaja embebido en la consulta de cuentas; si falla, se vuelve a una consulta aparte.
5. **Móvil:** la barra de contexto no se ha visto en un teléfono.
