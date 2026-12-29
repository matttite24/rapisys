// @vitest-environment node
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { loadXlsx } from "@/lib/xlsx-load";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

// Un libro con una tabla, reescrito como lo dejan los generadores del SDK de Microsoft: prefijo «x:» y rutas absolutas.
async function prefixed(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Estado").addTable({ name: "Movimientos", ref: "A1", columns: [{ name: "Fecha" }, { name: "Débito" }], rows: [["01/10/2026", 12.5]] });
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
  for (const name of Object.keys(zip.files).filter((n) => /\.(xml|rels)$/.test(n))) {
    let xml = await zip.files[name].async("string");
    if (name.endsWith(".rels")) {
      const from = name.replace(/_rels\/[^/]*\.rels$/, "");
      xml = xml.replace(/Target="([^"/][^"]*)"/g, (_, to: string) => `Target="${new URL(to, `file:///${from}`).pathname}"`);
    } else if (xml.includes(`xmlns="${MAIN}"`)) {
      xml = xml.replace(/<(\/?)(?=[A-Za-z]+[\s/>])/g, "<$1x:").replace(`xmlns="${MAIN}"`, `xmlns:x="${MAIN}"`);
    }
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("abrir un .xlsx", () => {
  it("lee uno con etiquetas con prefijo y rutas absolutas", async () => {
    const data = await prefixed();
    await expect(new ExcelJS.Workbook().xlsx.load(data.slice(0))).rejects.toThrow();
    const ws = (await loadXlsx(data)).worksheets[0];
    expect(ws.name).toBe("Estado");
    expect(ws.getRow(1).values).toEqual([undefined, "Fecha", "Débito"]);
    expect(ws.getRow(2).values).toEqual([undefined, "01/10/2026", 12.5]);
  });
});
