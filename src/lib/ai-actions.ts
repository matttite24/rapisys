"use server";

import { requireUser } from "@/lib/auth";
import { GeminiError, generateText } from "@/lib/gemini";

export type TdrNameResult = { name?: string; error?: string };

const clip = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const SYSTEM = `Normaliza nombres de producto para compras públicas (Ecuador). Responde SOLO el nombre: español, MAYÚSCULAS, máx 80 caracteres, sin punto ni comillas.
Usa el nombre genérico y comercial del producto (RULIMAN = RODAMIENTO, etc.). Conserva la marca y el modelo del vehículo o equipo al que va el repuesto (MAZDA, DMAX, CAT D6); quita la marca del fabricante de la pieza (KOYO, SKF, NTN). Quita códigos de modelo o serie de la pieza (aunque sean solo números, como 6206), números de parte, normas, grados, roscas, acabados y specs de ingeniería. Conserva solo lo que distingue al producto para un comprador: su tipo y una medida o capacidad principal si viene explícita (25 mm, 1/2 pulgada). No agregues materiales genéricos (metal, acero) ni inventes datos.
Ej: FILTRO ACEITE HIDRAULICO CAT 1R-0749 SPIN-ON 10 MICRON → FILTRO DE ACEITE HIDRÁULICO
Ej: RULIMAN SKF 6205-2RS C3 → RODAMIENTO DE BOLAS
Ej: PASTILLAS FRENO DELANTERAS DMAX 3.0 2015 BREMBO P-4421 → PASTILLAS DE FRENO DELANTERAS DMAX`;

// Genera o normaliza el Nombre TDR de una línea de Abastecimiento a partir de su descripción (y, de apoyo, la referencia y el número
// de parte). Solo propone: quien llama decide si lo pone en el campo. No guarda nada.
export async function suggestTdrName(input: { description: string; reference?: string; partNumber?: string }): Promise<TdrNameResult> {
  await requireUser();
  const description = clip(input.description, 500);
  const reference = clip(input.reference, 200);
  const partNumber = clip(input.partNumber, 60);
  if (!description && !reference && !partNumber) return { error: "Escribe primero la descripción o la referencia." };
  try {
    const out = await generateText({
      system: SYSTEM,
      prompt: [description && `Descripción: ${description}`, reference && `Referencia: ${reference}`, partNumber && `Número de parte: ${partNumber}`].filter(Boolean).join("\n"),
      maxOutputTokens: 400,
    });
    const name = clip(out, 80).replace(/[."]+$/, "").replace(/^"+/, "");
    if (!name) return { error: "La IA no pudo proponer un nombre. Inténtalo de nuevo." };
    return { name: name.toLocaleUpperCase("es") };
  } catch (e) {
    if (e instanceof GeminiError) return { error: e.message };
    console.error("[suggestTdrName]", e);
    return { error: "No se pudo generar el nombre. Inténtalo de nuevo." };
  }
}
