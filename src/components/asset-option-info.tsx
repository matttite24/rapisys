import { Badge } from "@/components/ui/badge";
import { ASSET_KIND_LABEL, type AssetKind } from "@/lib/items";
import type { AssetResult } from "@/lib/contract-list-actions";
import { cn } from "@/lib/utils";

// Lo que se ve de un activo en las listas para elegirlo: el nombre y el N.º de unidad arriba (lo que lo identifica) y, debajo, sus
// datos con su nombre cada uno (tipo, marca, modelo, serie y placa), para no tener que adivinar qué es cada valor.
export function AssetOptionInfo({ asset, selected }: { asset: AssetResult; selected?: boolean }) {
  const kind = asset.kind && asset.kind in ASSET_KIND_LABEL ? ASSET_KIND_LABEL[asset.kind as AssetKind] : null;
  const facts = [
    ["Tipo", kind],
    ["Marca", asset.brand],
    ["Modelo", asset.model],
    ["Serie", asset.serial],
    ["Placa", asset.plate],
  ].filter((f): f is [string, string] => Boolean(f[1]));
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("text-sm break-words", selected ? "font-semibold" : "font-medium")}>{asset.name}</span>
        {asset.unit_number && (
          <Badge variant="arriving" title="N.º de unidad">
            <span className="num font-mono">#{asset.unit_number}</span>
          </Badge>
        )}
      </span>
      {facts.length > 0 ? (
        <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
          {facts.map(([label, value]) => (
            <span key={label} className="min-w-0 break-words">
              <span className="text-muted-foreground">{label} </span>
              <span className="font-mono">{value}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">Sin más datos</span>
      )}
    </span>
  );
}
