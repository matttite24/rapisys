"use server";

import { requireUser } from "@/lib/auth";
import { GEMINI_MODEL_PRO, GeminiError, generateJson } from "@/lib/gemini";
import { findItems, type ItemRow } from "@/lib/item-search";
import { getOrgId } from "@/lib/orgs";
import { cleanSearch } from "@/lib/search";
import { loadStockRows, type StockResult } from "@/lib/stock-rows";
import { createClient } from "@/lib/supabase/server";

export type StockSuggestion = StockResult & { reason: string };
export type StockSuggestResult = { rows?: StockSuggestion[]; note?: string; error?: string };

const clip = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const MAX_TERMS = 7; // búsquedas al catálogo por línea
const PER_TERM = 50; // productos por búsqueda
const CHUNK = 50; // ids por consulta de lotes (URL corta)
const MAX_CANDIDATES = 40; // lo que se manda a ordenar
const MAX_SUGGESTIONS = 5;

const KEYWORDS_SYSTEM = `Ayudas a encontrar un producto en el catálogo de una bodega de repuestos e insumos (Ecuador). Recibes la línea que pide un proceso de compra pública y devuelves de 3 a 7 términos de búsqueda: una palabra o un código por término, sin medidas ni artículos.
Incluye el tipo de producto con sus sinónimos y nombres coloquiales (rulimán, rodamiento, cojinete), la marca o modelo del vehículo o equipo si lo hay (mazda, dmax) y los códigos o números de parte que aparezcan, sueltos.`;

const RANK_SYSTEM = `Eres quien asigna productos de una bodega a las líneas de un proceso de compra pública (Ecuador). Recibes la línea pedida y una lista numerada de productos que HAY en bodega. Devuelve los que sirven para cubrir esa línea, del mejor al peor, máximo ${MAX_SUGGESTIONS}.
Reglas:
- Solo cuenta un producto si es el mismo tipo de ítem que pide la línea y sus datos no se contradicen (medida, capacidad, vehículo o equipo, número de parte). Si la línea trae un vehículo, equipo o marca, el producto debe ser de ese o genérico.
- Un número de parte o código igual al de la línea es la mejor señal.
- Si hay duda razonable de que no sirve, no lo incluyas. Es válido devolver una lista vacía.
- «reason»: en español, máximo 70 caracteres, por qué sirve (ej.: «Mismo número de parte», «Rodamiento 6206, misma medida»).`;

// Propone productos de la bodega para una línea del proceso. Solo sugiere: quien llama decide si asigna.
// Dos pasos: (1) la IA saca términos de búsqueda con sinónimos, porque el buscador exige coincidencia de palabras y «rulimán» no
// encuentra «rodamiento»; (2) la IA ordena los candidatos que tienen existencias.
export async function suggestStockForLine(
  org: string,
  input: { description: string; reference?: string; partNumber?: string; internalCode?: string; unit?: string },
): Promise<StockSuggestResult> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No se encontró la organización." };
  const description = clip(input.description, 500);
  const reference = clip(input.reference, 200);
  const partNumber = clip(input.partNumber, 60);
  const internalCode = clip(input.internalCode, 60);
  if (!description && !partNumber) return { error: "La línea no tiene descripción ni número de parte para buscar." };
  const lineText = [
    description && `Descripción: ${description}`,
    reference && `Referencia: ${reference}`,
    partNumber && `Número de parte: ${partNumber}`,
    internalCode && `Código auxiliar: ${internalCode}`,
  ].filter(Boolean).join("\n");

  try {
    // 1. Términos de búsqueda: los de la IA y los códigos de la línea tal cual.
    const { keywords } = await generateJson<{ keywords?: string[] }>({
      system: KEYWORDS_SYSTEM,
      prompt: lineText,
      schema: { type: "object", properties: { keywords: { type: "array", items: { type: "string" } } }, required: ["keywords"] },
      maxOutputTokens: 300,
    });
    const terms = [...new Set([partNumber, internalCode, ...(keywords ?? [])].map((t) => cleanSearch(clip(t, 40))).filter(Boolean))].slice(0, MAX_TERMS);
    if (!terms.length) return { rows: [], note: "No se pudo sacar qué buscar de esta línea." };

    const supabase = await createClient();
    const found = await Promise.all(terms.map((t) => findItems(supabase, orgId, t, PER_TERM)));
    const hits = new Map<string, number>(); // en cuántas búsquedas salió cada producto
    const items = new Map<string, ItemRow>();
    for (const list of found) for (const it of list) { items.set(it.id, it); hits.set(it.id, (hits.get(it.id) ?? 0) + 1); }
    if (!items.size) return { rows: [], note: "No hay productos en el catálogo que se parezcan a esta línea." };

    // Solo los que tienen existencias (se piden lotes por tandas para no armar URLs enormes).
    const all = [...items.values()];
    const chunks: ItemRow[][] = [];
    for (let i = 0; i < all.length; i += CHUNK) chunks.push(all.slice(i, i + CHUNK));
    const stocked = (await Promise.all(chunks.map((c) => loadStockRows(supabase, orgId, c)))).flat().filter((r) => r.onHand > 0);
    if (!stocked.length) return { rows: [], note: "Hay productos parecidos en el catálogo, pero ninguno tiene existencias en la bodega." };
    const candidates = stocked.sort((a, b) => (hits.get(b.id) ?? 0) - (hits.get(a.id) ?? 0)).slice(0, MAX_CANDIDATES);

    // 2. La IA ordena. Se le dan números cortos en vez de ids para gastar menos tokens y no depender de que los copie bien.
    const list = candidates
      .map((c, i) => `${i + 1}. ${c.name}${c.tdrName && c.tdrName !== c.name ? ` | TDR: ${c.tdrName}` : ""}${[c.sku, ...c.partNumbers].filter(Boolean).length ? ` | códigos: ${[c.sku, ...c.partNumbers].filter(Boolean).join(", ")}` : ""}`)
      .join("\n");
    const ranked = await generateJson<{ matches?: { n?: number; reason?: string }[] }>({
      model: GEMINI_MODEL_PRO,
      system: RANK_SYSTEM,
      prompt: `LÍNEA PEDIDA\n${lineText}\n\nPRODUCTOS EN BODEGA\n${list}`,
      schema: {
        type: "object",
        properties: { matches: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, reason: { type: "string" } }, required: ["n", "reason"] } } },
        required: ["matches"],
      },
      maxOutputTokens: 600,
    });

    const seen = new Set<number>();
    const rows: StockSuggestion[] = [];
    for (const m of ranked.matches ?? []) {
      const n = Number(m.n);
      const c = Number.isInteger(n) ? candidates[n - 1] : undefined; // un número inventado no encuentra producto
      if (!c || seen.has(n)) continue;
      seen.add(n);
      rows.push({ ...c, reason: clip(m.reason, 70) });
      if (rows.length === MAX_SUGGESTIONS) break;
    }
    return rows.length ? { rows } : { rows: [], note: "No encontré en la bodega un producto que sirva con seguridad. Prueba buscando a mano." };
  } catch (e) {
    if (e instanceof GeminiError) return { error: e.message };
    console.error("[suggestStockForLine]", e);
    return { error: e instanceof Error && e.message ? e.message : "No se pudo sugerir productos. Inténtalo de nuevo." };
  }
}
