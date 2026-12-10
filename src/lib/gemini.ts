import "server-only";
import { GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";

// Cliente de Google Gemini (AI Studio). Solo corre en el servidor: la clave vive en GEMINI_API_KEY (.env.local) y nunca llega al navegador.
// Las acciones concretas (leer facturas, extractos, clasificar, redactar) se construyen encima de estas tres funciones.

// Lite por defecto: ~0,6 s en tareas cortas de texto. Para leer documentos (facturas, extractos) conviene pasar `model: GEMINI_MODEL_PRO` en la llamada.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
export const GEMINI_MODEL_PRO = "gemini-3.6-flash";

// Archivos que Gemini lee directo (PDF e imágenes). Por encima de esto habría que subirlos con la Files API.
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

const THINKING = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };

export class GeminiError extends Error {}

let client: GoogleGenAI | null = null;
function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiError("Falta configurar la clave de Gemini (GEMINI_API_KEY).");
  return (client ??= new GoogleGenAI({ apiKey }));
}

export type GeminiFile = { mimeType: string; data: Buffer | Uint8Array };

// Convierte un File del formulario en el formato que espera Gemini, validando tipo y tamaño.
export async function toGeminiFile(file: File): Promise<GeminiFile> {
  if (!FILE_TYPES.has(file.type)) throw new GeminiError("Solo se leen PDF o imágenes (PNG, JPG, WEBP).");
  if (file.size > MAX_FILE_BYTES) throw new GeminiError("El archivo pasa de 15 MB.");
  return { mimeType: file.type, data: new Uint8Array(await file.arrayBuffer()) };
}

type Options = {
  prompt: string;
  system?: string;
  files?: GeminiFile[];
  model?: string;
  temperature?: number;
  // Razonamiento interno del modelo: se cobra como salida (cientos de tokens por llamada). Mínimo por defecto; súbelo solo si la tarea lo pide.
  thinking?: "minimal" | "low" | "medium" | "high";
  // Tope de tokens de salida (incluye el razonamiento).
  maxOutputTokens?: number;
};

function parts({ prompt, files = [] }: Options): Part[] {
  return [...files.map((f) => ({ inlineData: { mimeType: f.mimeType, data: Buffer.from(f.data).toString("base64") } })), { text: prompt }];
}

async function run(opts: Options, config: Record<string, unknown>) {
  try {
    const res = await getClient().models.generateContent({
      model: opts.model ?? GEMINI_MODEL,
      contents: [{ role: "user", parts: parts(opts) }],
      config: {
        systemInstruction: opts.system,
        temperature: opts.temperature ?? 0.2,
        maxOutputTokens: opts.maxOutputTokens ?? 2048,
        thinkingConfig: { thinkingLevel: THINKING[opts.thinking ?? "minimal"] },
        ...config,
      },
    });
    const text = res.text?.trim();
    if (!text) throw new GeminiError("La IA no devolvió respuesta. Inténtalo de nuevo.");
    return text;
  } catch (e) {
    if (e instanceof GeminiError) throw e;
    console.error("[gemini]", e);
    const status = (e as { status?: number }).status;
    if (status === 429) throw new GeminiError("Se alcanzó el límite de uso de la IA. Espera un momento e inténtalo de nuevo.");
    if (status === 400 || status === 403) throw new GeminiError("La IA rechazó la solicitud. Revisa la clave y el archivo.");
    throw new GeminiError("No se pudo consultar la IA. Inténtalo de nuevo.");
  }
}

// Texto libre: resúmenes, redacción, explicaciones.
export function generateText(opts: Options): Promise<string> {
  return run(opts, {});
}

// Respuesta estructurada: el modelo devuelve JSON que cumple `schema` (JSON Schema). Quien llama debe validar los valores
// (montos, fechas, ids) antes de guardarlos: el esquema garantiza la forma, no que el dato sea correcto.
export async function generateJson<T>(opts: Options & { schema: object }): Promise<T> {
  const text = await run(opts, { responseMimeType: "application/json", responseJsonSchema: opts.schema });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GeminiError("La IA devolvió una respuesta que no se pudo leer. Inténtalo de nuevo.");
  }
}
