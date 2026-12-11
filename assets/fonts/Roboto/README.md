Fuente Roboto (Google, licencia Apache 2.0), copiada de `pdfmake/fonts/Roboto`. La usa el PDF de los reportes (`src/lib/report-pdf.ts`).
Va en el proyecto, no se lee de `node_modules`: en producción (Vercel, con pnpm) esa carpeta no existe dentro de la función.
