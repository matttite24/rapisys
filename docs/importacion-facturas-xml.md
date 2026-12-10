# Importación de facturas electrónicas XML del SRI (Ecuador)

Documento para migrar el sistema a otro proyecto Next.js. Describe qué hace, cómo está armado, las reglas de negocio y qué copiar. Al final (apéndice A) va el parser completo, que es portable tal cual.

> Origen: Rapisys (Next 16 App Router + Supabase + Server Actions). Todo lo marcado como «portable» no depende de Supabase ni de Next.

---

## 1. Resumen del flujo

```
Usuario elige/arrastra XML
        │
        ▼
[Navegador] parseSriXml(texto)            ← puro, sin red, usa DOMParser
        │  ok → SriInvoice | error con motivo legible
        ▼
[Server Action] matchXmlLines(org, {ruc, líneas[{code, description}]})
        │  → proveedor por RUC + producto por línea (por código o por nº de parte en la descripción)
        ▼
[Modal] vista previa: factura, proveedor ✓/✗, comprador, productos emparejados, CUADRE de totales
        │  «Llenar la factura»  (nada se guarda todavía)
        ▼
[Formulario] applyXml(): llena proveedor, número, fecha, notas, líneas; marca transporte;
             pide sugerencias de productos parecidos para las líneas sin emparejar
        ▼
[Persona] revisa: crea productos nuevos / elige existentes / marca servicio o transporte / verifica
        ▼
[Server Action → RPC] savePurchaseDraft → purchase_save_draft   (borrador, retomable otro día)
        ▼
[Server Action → RPC] completePurchase → purchase_complete      (crea productos, estado 'complete', reparte transporte)
```

Decisiones de diseño importantes:

- **El XML se lee en el navegador.** El archivo nunca se sube; solo se guardan los datos extraídos al guardar el borrador.
- **Nada se persiste hasta guardar.** El modal es una revisión; «Llenar la factura» solo rellena el formulario.
- **El archivo es externo y no confiable.** Todo se trata como texto (se recorta con `clip`), nunca como HTML. `DOMParser` no resuelve entidades externas.
- **El total de cada línea manda** sobre `cantidad × precio` (el SRI redondea por línea). Ver §6.
- **La persona confirma todo lo ambiguo**: producto emparejado (`verified`), producto nuevo (`create`), transporte, servicio.

---

## 2. Archivos y qué hace cada uno

| Archivo | Rol | Portable |
|---|---|---|
| `src/lib/sri-xml.ts` | Parser puro + `codesInText` (apéndice A) | Sí, tal cual |
| `src/lib/sri-xml.test.ts` | Tests con facturas ficticias (vitest + jsdom) | Sí |
| `src/components/purchase-xml-dialog.tsx` | Modal: arrastrar/elegir, parsear, emparejar, vista previa y cuadre | Cambiar UI/imports |
| `src/lib/purchase-actions.ts` → `matchXmlLines` | Server action: proveedor por RUC y producto por línea | Adaptar consultas |
| `src/lib/purchase-actions.ts` → `suggestForLines` | Sugerencias de productos parecidos | Adaptar |
| `src/lib/item-suggest.ts` | Similitud por palabras (`tokens`, `suggestItems`), generador de códigos | Sí (puro) |
| `src/components/purchase-form.tsx` → `applyXml` | Convierte `SriInvoice` + matches en filas del formulario | Adaptar |
| `src/components/purchase-form-model.ts` | Tipos `Row`, `XmlReview`, `looksLikeFreight` | Sí |
| `src/components/xml-review-bar.tsx` | Barra de revisión post-carga | UI |
| `src/components/xml-info.tsx` | Muestra autorización/clave/comprador y cuadre en el detalle | UI |
| `src/components/xml-label.tsx` | Check verde «tomado del XML» en campos | UI |
| `src/lib/purchase-actions.ts` → `savePurchaseDraft`, `completePurchase` | Validan y llaman a los RPC | Adaptar |
| `supabase/migrations/20261104050000_purchase_xml_info.sql` | Columna `purchases.xml_info jsonb` y RPC de borrador | Adaptar a tu BD |
| `supabase/migrations/20261207140000_services_auto.sql` | `purchase_complete` (versión vigente) | Adaptar |
| `supabase/migrations/20261117100000_purchase_freight.sql` | `purchase_allocate_freight` | Adaptar |

---

## 3. El parser (`parseSriXml`)

Firma: `parseSriXml(text: string): { ok: true; invoice: SriInvoice } | { ok: false; error: string }`

### 3.1 Dos formatos de entrada

1. **Comprobante solo**: raíz `<factura>`.
2. **Autorizado** (el que se descarga del SRI): raíz `<autorizacion>` con `<estado>`, `<numeroAutorizacion>`, `<fechaAutorizacion>` y la factura **como texto (CDATA) dentro de `<comprobante>`**. Hay que parsear dos veces: primero el envoltorio, luego el texto interno.

### 3.2 Validaciones y mensajes de rechazo

| Condición | Mensaje |
|---|---|
| Texto > 2 MB (`MAX_XML_BYTES`) | «El archivo es demasiado grande (máximo 2 MB).» |
| XML mal formado (`<parsererror>`) | «El archivo no es un XML de factura válido.» |
| `<autorizacion>` con estado ≠ `AUTORIZADO` | «La factura no está autorizada (estado: …).» |
| Raíz ≠ `factura` y `codDoc` conocido | «Este archivo es una nota de crédito / nota de débito / guía de remisión / comprobante de retención / liquidación de compra, no una factura.» (códigos 04, 05, 06, 07, 03) |
| `codDoc` presente y ≠ `01` | «Este archivo no es una factura (codDoc ≠ 01).» |
| Falta `infoTributaria` o `infoFactura` | mensaje genérico de XML inválido |
| Fecha no `dd/mm/aaaa` o número no `\d{3}-\d{3}-\d{9}` | «La factura no trae fecha o número válidos.» |
| Sin `<detalle>` | «La factura no tiene líneas.» |
| > 1000 líneas (`MAX_XML_LINES`) | «La factura tiene más de 1000 líneas.» |
| Línea con cantidad ≤ 0 o total no numérico/negativo | «La línea N tiene cantidad o valor inválidos.» |

### 3.3 Mapeo de campos XML → `SriInvoice`

| Campo salida | Etiqueta XML | Notas |
|---|---|---|
| `accessKey` | `infoTributaria/claveAcceso` | |
| `authorization` / `authorizedAt` | `autorizacion/numeroAutorizacion` / `fechaAutorizacion` | Vacíos si vino el comprobante solo |
| `supplier.ruc/name/tradeName` | `ruc`, `razonSocial`, `nombreComercial` | |
| `number` | `estab` + `ptoEmi` + `secuencial` | Formato `001-001-000123456` |
| `date` | `infoFactura/fechaEmision` | `dd/mm/aaaa` → `aaaa-mm-dd` |
| `buyer.ruc/name` | `identificacionComprador`, `razonSocialComprador` | |
| `subtotalCents` | `totalSinImpuestos` | Entero en centavos |
| `totalCents` | `importeTotal` | Entero en centavos |
| `notes` | `campoAdicional` + `guiaRemision` | Ver §3.5. Máx. 500 caracteres |

### 3.4 Líneas (`detalle`)

| Campo | Origen | Regla |
|---|---|---|
| `code` | `codigoPrincipal` | Código del **proveedor**; vacío si no viene. Máx. 60 |
| `auxCode` | `codigoAuxiliar` | Máx. 60 |
| `description` | `descripcion` | Espacios colapsados, máx. 300 |
| `quantity` | `cantidad` | Redondeada a 2 decimales |
| `totalCents` | `precioTotalSinImpuesto` | **Manda** sobre cantidad × precio |
| `unitCents` | `totalCents / quantity` redondeado | Solo referencia |
| `vat` | `impuestos/impuesto` con `codigo = 2` | Si trae `tarifa` se usa; si no, se deduce de `codigoPorcentaje` |

Tabla `codigoPorcentaje` → IVA %: `0→0, 2→12, 3→14, 4→15, 5→5, 6→0, 7→0, 10→13`. Si la línea no trae impuesto 2, IVA = 0.

### 3.5 Notas desde `infoAdicional`

Se arma `«Clave: valor · Clave: valor»` con cada `campoAdicional` (nombre ≤ 60, valor ≤ 120), **descartando** los que tengan «mail»/«correo» en el nombre o `@` en el valor (privacidad). Si hay `guiaRemision` se antepone `Guía de remisión: …`. Se corta a 500.

### 3.6 `codesInText(text)`

Extrae posibles números de parte de una descripción cuando la factura no trae `codigoPrincipal` (ej. «CR: FS31180-FCI1273», «OEM 1017100ED01»): palabras en mayúsculas de ≥ 4 caracteres con al menos un dígito, sin los bordes no alfanuméricos, y descartando medidas puras (`\d+(\.\d+)?(MM|CM|M|KG|L|CC)?`).

---

## 4. Emparejado con el catálogo (`matchXmlLines`)

Entrada: RUC del proveedor + `[{code, description}]`. Salida: `{ supplier|null, lines: [{ item|null, how: "code"|"description"|null }] }`. Se hace **por lotes** (no una consulta por línea).

1. **Proveedor**: `suppliers` de la organización con `ruc = <RUC del XML>`. Si no existe, la UI ofrece «Crearlo» (abre el cajón de proveedor precargado con nombre y RUC).
2. **Claves por línea**:
   - `byCode[i]` = `[code.toUpperCase()]` si hay código.
   - `byText[i]` = `codesInText(description)`.
3. **Búsqueda única**: se juntan todas las claves (máx. 1500) y se consultan, sobre productos **activos y que no sean servicio**, por `sku IN (...)` **y** `part_numbers && (...)` (arreglo solapado). Se prueban mayúsculas y minúsculas.
4. **Índice** clave → productos usando `sku` + `part_numbers` en mayúsculas.
5. **Regla de ambigüedad**: una clave que coincide con **más de un** producto se ignora (no se adivina). Solo vale si hay exactamente 1.
6. **Prioridad**: primero por `code` (`how: "code"`), si no por números de parte en la descripción (`how: "description"`).
7. Se adjuntan los **precios por proveedor** del producto (`item_supplier_prices`), usados luego para sugerir costo en líneas manuales.

### Sugerencias para líneas sin emparejar (`suggestForLines` + `item-suggest.ts`)

Solo ayuda visual; si falla, la factura se llena igual. Para cada línea sin producto: tokeniza (sin acentos, ≥ 3 letras o con dígitos, sin palabras vacías como *de, para, kit, juego…*) y compara contra nombre + sku + números de parte de cada producto. Pasa si coinciden ≥ 2 palabras (≥ 1 si el producto tiene una sola) y `score = (comunes/tokensProducto + comunes/tokensLínea)/2 ≥ 0.45`. Devuelve hasta 3.

---

## 5. Del XML al formulario (`applyXml`)

Al pulsar «Llenar la factura»:

- `supplierId` ← proveedor emparejado (si lo hay); `number`, `date` ← del XML; `notes` ← `inv.notes` si existe.
- Se marca con check verde (`XmlLabel`) qué campos vinieron del XML; el check desaparece cuando la persona edita el campo.
- `xmlInfo` ← `{ fileName, accessKey, authorization, authorizedAt, buyerRuc, buyerName, subtotalCents, totalCents }`. **Solo se permite un XML por factura** (el botón «Cargar XML» se deshabilita si ya hay `xmlInfo`).
- Cada línea se convierte en una `Row`:
  `item` = producto emparejado · `quantity` · `cost` = `unitCents` · `vat` · **`total` = `totalCents`** (subtotal exacto) · `xml = {code, description, how}` · `code`/`name` ← código y descripción editables (sirven para crear el producto nuevo) · `create=false`, `verified=false`.
- **Detección de transporte** (`looksLikeFreight`): descripción ≤ 60 caracteres que contenga *flete, transporte, logística, envío, encomienda, courier, acarreo, movilización*. Se **propone** como línea de transporte (sin producto); la persona confirma.
- Se reemplazan **todas** las líneas actuales (el modal avisa «Reemplaza las N líneas actuales»).
- Tras llenar, `loadHints` pide sugerencias en segundo plano.

### Cuadre (control de calidad)

En el modal y luego en el detalle (`XmlInfoList`) se compara lo que suman las líneas contra los totales declarados en el XML:

```
subtotal = Σ line.totalCents
total    = subtotal + Σ vatOf(line.totalCents, line.vat)
balanced = subtotal === inv.subtotalCents && total === inv.totalCents
```

Si no cuadra se muestra en rojo qué dice el XML y qué suman las líneas (no bloquea). Necesitas una función `vatOf(cents, rate)` consistente con el redondeo del SRI (por línea).

### Barra de revisión (`XmlReviewBar`)

Resume: proveedor ✓ / «no existe · Crearlo», comprador, nº de líneas sin producto (rojo), productos nuevos por crear, líneas por verificar, líneas de transporte (se reparten en el costo). Se puede ocultar.

---

## 6. Reglas de negocio al guardar y completar

### 6.1 Guardar borrador (`savePurchaseDraft` → `purchase_save_draft`)

Permite guardar incompleto (líneas sin producto, sin proveedor) para retomar otro día. Validaciones en la server action: número ≤ 60, fecha `aaaa-mm-dd`, notas ≤ 500, ≤ 1000 líneas, cantidad > 0 y ≤ 10 000 000, costo/total enteros en centavos y ≤ `MAX_CENTS`, IVA 0–100, transporte aparte ≥ 0 con su IVA.

Cada línea guarda: `item_id?`, `quantity`, `unit_cost_cents`, `line_total_cents?`, `vat_rate`, `xml_code`, `xml_description` (≤ 300, lo que decía el XML, **trazabilidad**), `create_item`, `new_part_number`, `new_name`, `verified` (solo si hay `item_id`), `is_freight`, `is_service` (no si es transporte).

`xml_info` (jsonb en la compra): `file_name, access_key, authorization, authorized_at, buyer_ruc, buyer_name, subtotal_cents, total_cents` (todo recortado). Se reescribe en cada guardado.

El RPC valida rol (`admin`/`operator`), que el contrato esté en curso, que proveedor y productos pertenezcan a la organización, y reemplaza todas las líneas del borrador.

### 6.2 Completar (`purchase_complete`)

- Exige: contrato en curso, estado `draft`, proveedor, número, y **al menos una línea que no sea transporte**.
- Por cada línea sin `item_id` y no transporte:
  - Producto nuevo → debe estar marcada `create_item`; servicio → solo necesita nombre. Si no, error `bad_item`.
  - **Reutiliza** productos existentes por `new_part_number` (sku o part_numbers, único), o creados por otra línea de la misma factura (`v_made`).
  - **Servicios**: reutiliza el servicio activo con el mismo nombre (insensible a mayúsculas) para poder reportar uso por proveedor.
  - Crea el `item` (+ `item_supplier_prices` con el costo y el proveedor).
- Pasa la compra a `complete` y ejecuta **`purchase_allocate_freight`**.
- Los servicios se **reciben automáticamente** (no se esperan como mercadería).

### 6.3 Reparto del transporte (`purchase_allocate_freight`)

```
transporte = Σ (total línea transporte × (1+IVA)) + freight_cents × (1+freight_vat)
base       = Σ total de líneas que NO son transporte
unit_freight(línea) = transporte × (total línea / base) / cantidad
```

Es decir, el transporte se prorratea por valor y suma al costo unitario de cada producto. También se propaga a lotes de stock y a fuentes de abastecimiento.

### 6.4 Duplicados

Índice único `(contract_id, supplier_id, lower(number))` → error `duplicate_invoice`: «Ese proveedor ya tiene una factura con ese número en este proceso.»

---

## 7. Modelo de datos mínimo

```sql
-- compra
purchases(id, organization_id, contract_id, supplier_id, number, purchased_on, notes,
          status text check (status in ('draft','complete')),
          xml_info jsonb check (jsonb_typeof(xml_info)='object'),
          freight_cents bigint, freight_vat_rate numeric)
-- único: (contract_id, supplier_id, lower(number))

-- líneas
purchase_lines(id, purchase_id, item_id, quantity numeric, unit_cost_cents bigint,
               line_total_cents bigint,            -- manda sobre cantidad*costo
               vat_rate numeric default 15,
               xml_code, xml_description, position,
               create_item bool, new_part_number text(60), new_name text(300), verified bool,
               is_freight bool, is_service bool,
               unit_freight_cents numeric(16,4))
-- is_freight ⇒ item_id null y no create_item

-- catálogo usado para emparejar
items(id, organization_id, sku, name, part_numbers text[], is_active, is_service)
item_supplier_prices(item_id, supplier_id, unit_cost_cents, vat_rate, supplier_sku)
suppliers(id, organization_id, name, ruc)
```

Dinero siempre en **centavos enteros**; cantidades con decimales (`numeric`).

---

## 8. Guía de migración a otro proyecto Next

1. **Copiar tal cual** `sri-xml.ts` (+ test) y `item-suggest.ts`. Requieren `DOMParser` (navegador). Si quieres parsear en servidor/Node, usa `jsdom` o `@xmldom/xmldom` (los tests ya usan `// @vitest-environment jsdom`).
2. **Mantén el parseo en el cliente** (Client Component) para no subir el archivo; la server action recibe solo `{ruc, líneas}`. Si prefieres subirlo, aplica el mismo límite de 2 MB y parsea en el servidor.
3. **Reimplementa `matchXmlLines`** con tu acceso a datos conservando: consulta por lotes, mayúsculas/minúsculas, `sku` + `part_numbers`, solo activos y no-servicio, **ignorar claves ambiguas**, prioridad código > descripción.
4. **Reimplementa el modelo**: borrador con `xml_info` y líneas con `xml_code/xml_description`, `line_total_cents`, banderas `is_freight/is_service/create_item/verified`. Si no usas Postgres RPC, pon la lógica de `purchase_complete` y `allocate_freight` en una transacción de tu backend.
5. **UI**: modal (elegir/arrastrar `.xml`, errores en `role="alert"`, resumen con cuadre), barra de revisión y check «tomado del XML». Son cosméticos; la lógica está en §3–§6.
6. **Auth/roles**: en Rapisys cada acción llama `requireUser()` + `getOrgId(org)` y el RPC valida rol. Replica la verificación de pertenencia a la organización en cada consulta.
7. **Next 16**: este repo avisa que tiene cambios incompatibles con versiones previas. Antes de portar Server Actions/RSC lee `node_modules/next/dist/docs/` del proyecto destino.
8. **Probar** con XML reales: comprobante solo, autorizado (CDATA), con y sin `codigoPrincipal`, con descuentos, IVA 0/5/15 %, código repetido en varias líneas, nota de crédito (debe rechazarse), estado ≠ AUTORIZADO.

### Casos borde ya cubiertos por los tests (`sri-xml.test.ts`)

- Comprobante solo, sin códigos de producto, IVA 0 % y 15 % (código 4 sin `tarifa`).
- Autorizado en CDATA, códigos repetidos, descuentos, cantidades decimales (1.5), guía de remisión.
- Correos excluidos de las notas.
- Rechazo de documentos que no son factura.
- `codesInText` extrae números de parte.

### Pendientes / mejoras sugeridas (no están en el sistema actual)

- No hay deduplicación por `claveAcceso` (solo por proveedor + número en el proceso).
- No se valida el dígito verificador de la clave de acceso ni el RUC.
- No se lee `pagos` (forma/plazo de pago) ni `totalDescuento` como datos estructurados; solo van a notas si están en `infoAdicional`.
- Solo se soporta factura (`codDoc 01`); notas de crédito/débito, retenciones y liquidaciones se rechazan con mensaje.
- El XML original no se guarda (solo `xml_info`); si necesitas auditoría, súbelo a storage al guardar.

---

## Apéndice A — `src/lib/sri-xml.ts` (completo)

```ts
// Lector de facturas electrónicas del SRI (Ecuador). Función pura: recibe el texto del XML y devuelve
// los datos que usa el formulario de compras, o un motivo de rechazo. Sin dependencias; usa DOMParser
// (no resuelve entidades externas). El archivo es externo: todo se trata como datos, nunca como HTML.

export const MAX_XML_BYTES = 2 * 1024 * 1024;
export const MAX_XML_LINES = 1000;

export type SriLine = {
  code: string; // codigoPrincipal (código del proveedor); vacío si no viene
  auxCode: string;
  description: string;
  quantity: number; // hasta 2 decimales
  totalCents: number; // precioTotalSinImpuesto: manda sobre cantidad x precio
  unitCents: number; // totalCents / cantidad, redondeado (referencia)
  vat: number; // IVA %
};

export type SriInvoice = {
  accessKey: string;
  authorization: string; // número de autorización; vacío si el comprobante no vino autorizado
  authorizedAt: string; // fechaAutorizacion tal como viene (ISO con huso); vacío si no vino autorizado
  supplier: { ruc: string; name: string; tradeName: string };
  notes: string; // detalle de infoAdicional y guía de remisión, para las notas de la factura (máx. 500)
  number: string; // 001-001-000123456
  date: string; // aaaa-mm-dd
  buyer: { ruc: string; name: string };
  subtotalCents: number; // totalSinImpuestos
  totalCents: number; // importeTotal
  lines: SriLine[];
};

export type SriResult = { ok: true; invoice: SriInvoice } | { ok: false; error: string };

// codigoPorcentaje del IVA -> %. Se usa solo si la línea no trae `tarifa`.
const VAT_BY_CODE: Record<string, number> = { "0": 0, "2": 12, "3": 14, "4": 15, "5": 5, "6": 0, "7": 0, "10": 13 };

const DOC_TYPES: Record<string, string> = {
  "04": "una nota de crédito",
  "05": "una nota de débito",
  "06": "una guía de remisión",
  "07": "un comprobante de retención",
  "03": "una liquidación de compra",
};

const clip = (s: string, max = 300) => s.replace(/\s+/g, " ").trim().slice(0, max);
const toCents = (s: string) => Math.round(Number(s) * 100);

function parseXml(text: string): Document | null {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}

// Texto del primer descendiente con ese nombre dentro de `scope` ("" si no existe).
function first(scope: Element | Document, tag: string): string {
  return scope.getElementsByTagName(tag)[0]?.textContent?.trim() ?? "";
}

export function parseSriXml(text: string): SriResult {
  if (text.length > MAX_XML_BYTES) return { ok: false, error: "El archivo es demasiado grande (máximo 2 MB)." };
  const not = { ok: false as const, error: "El archivo no es un XML de factura válido." };

  let doc = parseXml(text.replace(/^﻿/, ""));
  if (!doc) return not;

  // Autorizado: la factura viene como texto dentro de <comprobante>; hay que leerla otra vez.
  let authorization = "";
  let authorizedAt = "";
  if (doc.documentElement.localName === "autorizacion") {
    const estado = first(doc, "estado");
    if (estado && estado !== "AUTORIZADO") return { ok: false, error: `La factura no está autorizada (estado: ${clip(estado, 40)}).` };
    authorization = first(doc, "numeroAutorizacion");
    authorizedAt = first(doc, "fechaAutorizacion");
    const inner = first(doc, "comprobante");
    const innerDoc = inner && parseXml(inner);
    if (!innerDoc) return not;
    doc = innerDoc;
  }

  const root = doc.documentElement;
  if (root.localName !== "factura") {
    const kind = DOC_TYPES[first(doc, "codDoc")];
    return { ok: false, error: kind ? `Este archivo es ${kind}, no una factura.` : not.error };
  }
  if (first(root, "codDoc") && first(root, "codDoc") !== "01") return { ok: false, error: "Este archivo no es una factura (codDoc ≠ 01)." };

  const info = root.getElementsByTagName("infoTributaria")[0];
  const fact = root.getElementsByTagName("infoFactura")[0];
  if (!info || !fact) return not;

  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(first(fact, "fechaEmision"));
  const number = [first(info, "estab"), first(info, "ptoEmi"), first(info, "secuencial")].join("-");
  if (!date || !/^\d{3}-\d{3}-\d{9}$/.test(number)) return { ok: false, error: "La factura no trae fecha o número válidos." };

  const detalles = [...root.getElementsByTagName("detalle")];
  if (!detalles.length) return { ok: false, error: "La factura no tiene líneas." };
  if (detalles.length > MAX_XML_LINES) return { ok: false, error: `La factura tiene más de ${MAX_XML_LINES} líneas.` };

  const lines: SriLine[] = [];
  for (const [i, d] of detalles.entries()) {
    const qty = Number(first(d, "cantidad"));
    const total = first(d, "precioTotalSinImpuesto");
    if (!(qty > 0) || !Number.isFinite(Number(total)) || Number(total) < 0) {
      return { ok: false, error: `La línea ${i + 1} tiene cantidad o valor inválidos.` };
    }
    // IVA: el impuesto con codigo 2; si trae tarifa se usa, si no, se deduce del código.
    const iva = [...d.getElementsByTagName("impuesto")].find((x) => first(x, "codigo") === "2");
    const tarifa = iva ? first(iva, "tarifa") : "";
    const vat = tarifa !== "" && Number.isFinite(Number(tarifa)) ? Number(tarifa) : (VAT_BY_CODE[iva ? first(iva, "codigoPorcentaje") : "0"] ?? 0);
    const quantity = Math.round(qty * 100) / 100;
    const totalCents = toCents(total);
    lines.push({
      code: clip(first(d, "codigoPrincipal"), 60),
      auxCode: clip(first(d, "codigoAuxiliar"), 60),
      description: clip(first(d, "descripcion")),
      quantity,
      totalCents,
      unitCents: Math.round(totalCents / quantity),
      vat,
    });
  }

  // Detalle del proveedor (vendedor, forma de pago, vencimiento…), sin correos; cabe en las notas del sistema.
  const extras = [...root.getElementsByTagName("campoAdicional")]
    .map((c) => [clip(c.getAttribute("nombre") ?? "", 60), clip(c.textContent ?? "", 120)] as const)
    .filter(([k, v]) => k && v && !/mail|correo/i.test(k) && !v.includes("@"))
    .map(([k, v]) => `${k}: ${v}`);
  const guia = first(fact, "guiaRemision");
  if (guia) extras.unshift(`Guía de remisión: ${guia}`);

  return {
    ok: true,
    invoice: {
      notes: extras.join(" · ").slice(0, 500),
      accessKey: first(info, "claveAcceso"),
      authorization,
      authorizedAt,
      supplier: { ruc: first(info, "ruc"), name: clip(first(info, "razonSocial")), tradeName: clip(first(info, "nombreComercial")) },
      number,
      date: `${date[3]}-${date[2]}-${date[1]}`,
      buyer: { ruc: first(fact, "identificacionComprador"), name: clip(first(fact, "razonSocialComprador")) },
      subtotalCents: toCents(first(fact, "totalSinImpuestos")),
      totalCents: toCents(first(fact, "importeTotal")),
      lines,
    },
  };
}

// Posibles números de parte dentro de una descripción ("... CR: FS31180-FCI1273", "OEM 1017100ED01"):
// palabras de 4+ caracteres con al menos un dígito. Sirve cuando la factura no trae código.
export function codesInText(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.toUpperCase().split(/[\s:,;()]+/)) {
    const t = w.replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, "");
    if (t.length >= 4 && /\d/.test(t) && !/^\d+(\.\d+)?(MM|CM|M|KG|L|CC)?$/.test(t)) out.add(t);
  }
  return [...out];
}
```

## Apéndice B — Emparejado (`matchXmlLines`, extracto)

```ts
export type XmlLineMatch = {
  item: ItemOption | null;
  // Cómo se encontró el producto: por el código del proveedor o por un número de parte dentro de la descripción.
  how: "code" | "description" | null;
};

// Empareja las líneas de una factura leída del XML: proveedor por RUC y productos por código (o por números
// de parte que aparezcan en la descripción). Consulta por lotes. Asignar al proceso se hace después, en Abastecimiento.
export async function matchXmlLines(
  org: string,
  input: { supplierRuc: string; lines: { code: string; description: string }[] },
): Promise<{ supplier: { id: string; name: string } | null; lines: XmlLineMatch[] } | undefined> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || input.lines.length > 1000) return undefined;
  const supabase = await createClient();

  const { data: sup } = input.supplierRuc
    ? await supabase.from("suppliers").select("id, name").eq("organization_id", orgId).eq("ruc", input.supplierRuc).limit(1)
    : { data: [] };
  const supplier = ((sup ?? []) as { id: string; name: string }[])[0] ?? null;

  const byCode = input.lines.map((l) => (l.code ? [l.code.toUpperCase()] : []));
  const byText = input.lines.map((l) => codesInText(l.description));
  const keys = [...new Set([...byCode.flat(), ...byText.flat()])].slice(0, 1500);
  const variants = [...new Set(keys.flatMap((k) => [k, k.toLowerCase()]))];

  type Row = { id: string; sku: string | null; name: string; part_numbers: string[] };
  const found = new Map<string, Row>();
  if (keys.length) {
    const base = () => supabase.from("items").select("id, sku, name, part_numbers").eq("organization_id", orgId).eq("is_active", true).eq("is_service", false);
    const [a, b] = await Promise.all([base().in("sku", variants), base().overlaps("part_numbers", variants)]);
    for (const r of [...((a.data ?? []) as Row[]), ...((b.data ?? []) as Row[])]) found.set(r.id, r);
  }
  const itemsByKey = new Map<string, Row[]>();
  for (const r of found.values()) {
    for (const k of new Set([r.sku, ...(r.part_numbers ?? [])].filter(Boolean).map((x) => x!.toUpperCase()))) {
      itemsByKey.set(k, [...(itemsByKey.get(k) ?? []), r]);
    }
  }
  // Un código que coincide con varios productos es ambiguo: no se adivina.
  const unique = (k: string) => {
    const hit = itemsByKey.get(k);
    return hit?.length === 1 ? hit[0] : null;
  };

  const picks = input.lines.map((_, i) => {
    for (const k of byCode[i]) {
      const r = unique(k);
      if (r) return { row: r, how: "code" as const };
    }
    for (const k of byText[i]) {
      const r = unique(k);
      if (r) return { row: r, how: "description" as const };
    }
    return null;
  });

  const ids = [...new Set(picks.flatMap((p) => (p ? [p.row.id] : [])))];
  const prices = new Map<string, ItemOption["prices"]>();
  if (ids.length) {
    const { data } = await supabase.from("item_supplier_prices").select("item_id, supplier_id, unit_cost_cents, vat_rate").in("item_id", ids);
    for (const p of (data ?? []) as { item_id: string; supplier_id: string; unit_cost_cents: number; vat_rate: number }[]) {
      prices.set(p.item_id, [...(prices.get(p.item_id) ?? []), { supplierId: p.supplier_id, costCents: Number(p.unit_cost_cents), vat: Number(p.vat_rate) }]);
    }
  }

  const lines: XmlLineMatch[] = picks.map((p) =>
    p
      ? {
          item: { id: p.row.id, name: p.row.name, sku: p.row.sku, partNumbers: p.row.part_numbers ?? [], prices: prices.get(p.row.id) ?? [] },
          how: p.how,
        }
      : { item: null, how: null },
  );
  return { supplier, lines };
}
```
