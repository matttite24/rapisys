"use client";

import { useState } from "react";
import Link from "next/link";
import { CreditNoteSheet, type CreditNoteSummary } from "@/components/credit-note-sheet";
import { PendingBody } from "@/components/filter-pending";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { creditNoteRemaining } from "@/lib/credit-notes";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";

// Tabla de todas las notas de crédito. Tocar una fila abre su detalle en un panel lateral; el nombre del proveedor lleva a su ficha.
export function CreditNoteList({ org, notes, canManage, empty }: { org: string; notes: CreditNoteSummary[]; canManage: boolean; empty?: React.ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const current = notes.find((n) => n.id === openId) ?? null;
  return (
    <>
      <div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fecha</TableHead>
              <TableHead>N.º</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Factura de origen</TableHead>
              <TableHead className="text-right">Monto</TableHead>
              <TableHead className="text-right">Usado</TableHead>
              <TableHead className="text-right">Saldo</TableHead>
            </TableRow>
          </TableHeader>
          <PendingBody cols={7} empty={empty}>
            {notes.map((n) => {
              const left = creditNoteRemaining(n.amountCents, n.usedCents);
              return (
                <TableRow key={n.id} className="cursor-pointer border-b last:border-b-0 hover:bg-accent/60" onClick={() => setOpenId(n.id)}>
                  <TableCell className="num">{formatIso(n.issuedOn)}</TableCell>
                  <TableCell className="num p-0 font-medium">
                    <button type="button" className="block w-full px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label={`Ver la nota de crédito ${n.number}`}>
                      {n.number}
                    </button>
                  </TableCell>
                  <TableCell className="p-0">
                    <Link href={`/${org}/proveedores/${n.supplierId}`} onClick={(e) => e.stopPropagation()} className="block px-4 py-3 underline-offset-4 hover:underline">{n.supplierName}</Link>
                  </TableCell>
                  <TableCell className="num">{n.purchaseNumber ?? "—"}</TableCell>
                  <TableCell className="num text-right">{formatCents(n.amountCents)}</TableCell>
                  <TableCell className="num text-right">{formatCents(n.usedCents)}</TableCell>
                  <TableCell className="num text-right font-medium">{left === 0 ? "Usada" : formatCents(left)}</TableCell>
                </TableRow>
              );
            })}
          </PendingBody>
        </Table>
      </div>
      <CreditNoteSheet org={org} note={current} open={!!current} onOpenChange={(o) => !o && setOpenId(null)} canManage={canManage} />
    </>
  );
}
