"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon, Download04Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";

export type ViewerPhoto = { id: string; name: string; thumbUrl?: string };

// Visor de fotos dentro de la app, a pantalla completa. Muestra al instante la miniatura (ya está en la caché del navegador) y la
// cambia por la foto completa cuando termina de cargar; precarga la siguiente y la anterior para pasar sin esperas. Se navega con
// flechas, teclado o deslizando el dedo. `resolve` da la URL de la foto completa (firmada) y la recuerda.
export function PhotoViewer({
  photos, index, onIndexChange, resolve, onDownload,
}: {
  photos: ViewerPhoto[];
  index: number | null;
  onIndexChange: (index: number | null) => void;
  resolve: (id: string) => Promise<string | null>;
  onDownload?: (id: string) => void;
}) {
  const [full, setFull] = useState<Record<string, string>>({});
  const loading = useRef(new Set<string>());
  const touch = useRef<number | null>(null);
  const photo = index === null ? null : photos[index];

  // Pide la URL de la foto completa y la descarga en segundo plano; solo se muestra cuando ya está lista.
  const warm = useCallback(async (id: string | undefined) => {
    if (!id || loading.current.has(id)) return;
    loading.current.add(id);
    const url = await resolve(id);
    if (!url) return void loading.current.delete(id);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => setFull((prev) => ({ ...prev, [id]: url }));
    img.onerror = () => loading.current.delete(id);
    img.src = url;
  }, [resolve]);

  useEffect(() => {
    if (index === null) return;
    void warm(photos[index]?.id);
    void warm(photos[index + 1]?.id);
    void warm(photos[index - 1]?.id);
  }, [index, photos, warm]);

  const go = useCallback((step: number) => {
    if (index === null || photos.length < 2) return;
    onIndexChange((index + step + photos.length) % photos.length);
  }, [index, photos.length, onIndexChange]);

  const src = photo ? full[photo.id] ?? photo.thumbUrl : undefined;
  const sharp = !!photo && !!full[photo.id];

  return (
    <DialogPrimitive.Root open={index !== null} onOpenChange={(open) => { if (!open) onIndexChange(null); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/90 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") go(1);
            if (e.key === "ArrowLeft") go(-1);
          }}
        >
          <div className="flex items-center gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-sm">
              {photo?.name}
              {photos.length > 1 && index !== null && <span className="ml-2 font-mono text-white/60">{index + 1}/{photos.length}</span>}
            </DialogPrimitive.Title>
            {onDownload && photo && (
              <Button variant="ghost" size="icon-lg" className="text-white hover:bg-white/10 hover:text-white" aria-label="Descargar la foto" onClick={() => onDownload(photo.id)}>
                <HugeiconsIcon icon={Download04Icon} />
              </Button>
            )}
            <DialogPrimitive.Close render={<Button variant="ghost" size="icon-lg" className="text-white hover:bg-white/10 hover:text-white" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} />
            </DialogPrimitive.Close>
          </div>

          <div
            className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onTouchStart={(e) => { touch.current = e.touches[0]?.clientX ?? null; }}
            onTouchEnd={(e) => {
              const start = touch.current;
              touch.current = null;
              const end = e.changedTouches[0]?.clientX;
              if (start === null || end === undefined || Math.abs(end - start) < 50) return;
              go(end < start ? 1 : -1);
            }}
          >
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={photo?.id}
                src={src}
                alt={photo?.name ?? ""}
                decoding="async"
                className={`max-h-full max-w-full select-none object-contain transition-[filter] duration-200 ${sharp ? "" : "blur-[2px]"}`}
                draggable={false}
              />
            ) : (
              <span className="text-sm text-white/70">Cargando…</span>
            )}
            {!sharp && src && <span className="absolute bottom-6 rounded-full bg-black/60 px-3 py-1 text-xs text-white/80">Cargando la foto completa…</span>}

            {photos.length > 1 && (
              <>
                <Button variant="ghost" size="icon-lg" aria-label="Foto anterior" onClick={() => go(-1)}
                  className="absolute left-2 bg-black/40 text-white hover:bg-black/60 hover:text-white max-sm:hidden">
                  <HugeiconsIcon icon={ArrowLeft01Icon} />
                </Button>
                <Button variant="ghost" size="icon-lg" aria-label="Foto siguiente" onClick={() => go(1)}
                  className="absolute right-2 bg-black/40 text-white hover:bg-black/60 hover:text-white max-sm:hidden">
                  <HugeiconsIcon icon={ArrowRight01Icon} />
                </Button>
              </>
            )}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
