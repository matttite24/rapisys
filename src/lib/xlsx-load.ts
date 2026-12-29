// Abre un .xlsx aunque venga de un generador que exceljs no entiende. Los que usan el SDK de Microsoft (p. ej. el estado de cuenta
// de algunos bancos) escriben las etiquetas con prefijo (<x:workbook>) y las rutas internas absolutas (/xl/...): Excel los abre,
// pero exceljs falla. Solo si la lectura directa falla se reescriben esas dos cosas y se vuelve a intentar.
import ExcelJS from "exceljs";
import JSZip from "jszip";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

// Ruta de `to` vista desde la carpeta `from` (ambas desde la raíz del zip; `from` termina en «/» o está vacía).
function relativePath(from: string, to: string): string {
  const a = from.split("/").filter(Boolean);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return "../".repeat(a.length - i) + b.slice(i).join("/");
}

async function normalize(data: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(data);
  for (const name of Object.keys(zip.files)) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    let xml = await zip.files[name].async("string");
    if (name.endsWith(".rels")) {
      // «/xl/tables/table1.xml» → relativa a la carpeta del archivo que la referencia («../tables/table1.xml»).
      const from = name.replace(/_rels\/[^/]*\.rels$/, "");
      xml = xml.replace(/Target="\/([^"]*)"/g, (_, to: string) => `Target="${relativePath(from, to)}"`);
    } else {
      const prefix = new RegExp(`xmlns:(\\w+)="${MAIN_NS}"`).exec(xml)?.[1];
      if (prefix) xml = xml.replace(new RegExp(`<(/?)${prefix}:`, "g"), "<$1").replace(`xmlns:${prefix}=`, "xmlns=");
    }
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

export async function loadXlsx(data: ArrayBuffer): Promise<ExcelJS.Workbook> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(data);
    if (wb.worksheets.length > 0) return wb;
  } catch {
    // Se intenta de nuevo, normalizado.
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await normalize(data));
  return wb;
}
