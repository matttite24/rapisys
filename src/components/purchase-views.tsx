import Link from "next/link";
import { ExportBarButton } from "@/components/export-bar-button";
import { PageFigures, type PageFigure } from "@/components/page-shortcuts";
import { PageSection } from "@/components/page-section";
import { Pager } from "@/components/pager";
import { ServicesPanel, serviceRows } from "@/components/contract-services";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatIso } from "@/lib/dates";
import { ok } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { purchaseCode } from "@/lib/purchase-code";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
const PAGE = 50;

// Fila bajo las pestañas de Compras: qué contiene la vista y su exportación.
function Toolbar({ title, description, actions }: { title: string; description: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {actions && <div role="toolbar" aria-label="Acciones de la vista" className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

// Servicios cargados con las facturas del proceso (torno, reparaciones, tapizado…).
export async function ServicesView({ supabase, org, id }: { supabase: Supabase; org: string; id: string }) {
  const services = await serviceRows(supabase, id);
  const base = `/${org}/contratos/${id}`;
  const figures: PageFigure[] = [
    { label: services.length === 1 ? "Servicio" : "Servicios", value: String(services.length) },
    { label: "Total c/IVA", value: formatCents(services.reduce((a, s) => a + s.totalCents, 0)) },
    { label: "Sin asignar", value: String(services.filter((s) => s.available > 0).length), ...(services.some((s) => s.available > 0) ? { tone: "warn" as const } : {}) },
  ];
  return (
    <>
      <PageFigures figures={figures} />
      <Toolbar
        title="Servicios"
        description="Servicios cargados con las facturas (torno, reparaciones, tapizado…), su proveedor, su costo y las líneas donde se usaron."
        actions={<ExportBarButton href={`${base}/reportes/revision-servicios/excel`} pdfHref={`${base}/reportes/revision-servicios/pdf`} filename="servicios.xlsx" title="Exportar los servicios a Excel" />}
      />
      <ServicesPanel rows={services} org={org} />
    </>
  );
}

type RemnantRow = { id: string; purchase_id: string; seq: number; number: string | null; purchased_on: string; supplier: string; item_name: string; sku: string | null; is_service?: boolean; quantity: number; assigned: number; received_qty: number; remaining: number; value_cents: number };

// Una página de remanentes: líneas de las facturas del proceso con unidades que no se asignaron a ninguna línea en Abastecimiento.
async function remnantRows(supabase: Supabase, contractId: string, page: number) {
  const { data } = ok("compras: remanentes", await supabase.rpc("contract_remnants", { p_contract_id: contractId, p_offset: (page - 1) * PAGE, p_limit: PAGE }));
  const view = (data ?? { total: 0, units: 0, value_cents: 0, rows: [] }) as { total: number; units: number; value_cents: number; rows: RemnantRow[] };
  return {
    total: Number(view.total), units: Number(view.units), valueCents: Number(view.value_cents),
    rows: view.rows.map((r) => ({ ...r, seq: Number(r.seq), quantity: Number(r.quantity), assigned: Number(r.assigned), received_qty: Number(r.received_qty), remaining: Number(r.remaining), value_cents: Number(r.value_cents) })),
  };
}

// Tipo de la línea de la factura: producto (mercadería) o servicio (torno, reparación…).
function TypeBadge({ service }: { service: boolean }) {
  return (
    <Badge
      variant="secondary"
      className={
        service
          ? "rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium tracking-normal text-amber-800 normal-case dark:text-amber-300"
          : "rounded-md bg-muted px-2 py-0.5 text-xs font-medium tracking-normal text-muted-foreground normal-case"
      }
    >
      {service ? "Servicio" : "Producto"}
    </Badge>
  );
}

function RemnantsPanel({ view, base, page }: { view: Awaited<ReturnType<typeof remnantRows>>; base: string; page: number }) {
  return (
    <PageSection className="p-0">
      {view.rows.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">No hay remanentes: todo lo comprado en las facturas del proceso (productos y servicios) está asignado a una línea.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Factura</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Producto o servicio</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead className="text-right">Comprado</TableHead>
              <TableHead className="text-right">Asignado</TableHead>
              <TableHead className="text-right">Remanente</TableHead>
              <TableHead className="text-right">Valor c/IVA</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.map((r) => (
              <TableRow key={r.id} className="hover:bg-accent/40">
                <TableCell className="whitespace-nowrap">
                  {/* Solo el código es enlace: así el resto de la fila se puede seleccionar y copiar. */}
                  <Link href={`${base}/compras/${r.purchase_id}`} className="underline-offset-4 hover:underline" title="Abrir la factura">
                    <span className="num font-mono">{purchaseCode(r.seq)}</span>
                    {r.number && <span className="ml-2 text-muted-foreground">{r.number}</span>}
                  </Link>
                  <p className="num text-xs text-muted-foreground">{formatIso(r.purchased_on)}</p>
                </TableCell>
                <TableCell>{r.supplier || "—"}</TableCell>
                <TableCell className="min-w-48">
                  {r.item_name}
                  {r.sku && <p className="font-mono text-xs text-muted-foreground">{r.sku}</p>}
                </TableCell>
                <TableCell>
                  <TypeBadge service={!!r.is_service} />
                </TableCell>
                <TableCell className="num text-right">{r.quantity}</TableCell>
                <TableCell className="num text-right">{r.assigned}</TableCell>
                <TableCell className="num text-right font-medium">{r.remaining}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatCents(r.value_cents)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager basePath={`${base}/compras`} page={page} total={view.total} size={PAGE} params={{ vista: "remanentes" }} />
    </PageSection>
  );
}


// Lo comprado en las facturas que no se asignó a ninguna línea, con su valor con IVA.
export async function RemnantsView({ supabase, org, id, page }: { supabase: Supabase; org: string; id: string; page: number }) {
  const remnants = await remnantRows(supabase, id, page);
  const base = `/${org}/contratos/${id}`;
  const figures: PageFigure[] = [
    { label: remnants.total === 1 ? "Remanente" : "Remanentes", value: String(remnants.total) },
    { label: "Unidades sin asignar", value: String(remnants.units) },
    { label: "Valor c/IVA", value: formatCents(remnants.valueCents) },
  ];
  return (
    <>
      <PageFigures figures={figures} />
      <Toolbar
        title="Remanentes"
        description="Lo comprado en las facturas (productos y servicios) que no se asignó a ninguna línea, con su valor con IVA."
        actions={<ExportBarButton href={`${base}/reportes/revision-remanentes/excel`} pdfHref={`${base}/reportes/revision-remanentes/pdf`} filename="remanentes.xlsx" title="Exportar los remanentes a Excel" />}
      />
      <RemnantsPanel view={remnants} base={base} page={page} />
    </>
  );
}
