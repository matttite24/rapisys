import { Suspense } from "react";
import { connection } from "next/server";
import { HomeWelcome } from "@/components/home-welcome";
import { RecentProcesses } from "@/components/recent-processes";
import { Skeleton } from "@/components/ui/skeleton";
import { getGreetingName } from "@/lib/home-data";

async function Welcome() {
  await connection();
  return <HomeWelcome name={await getGreetingName()} />;
}

async function Recent({ params }: { params: PageProps<"/[org]">["params"] }) {
  await connection();
  const { org } = await params;
  return <RecentProcesses org={org} />;
}

// Pantalla de bienvenida de la organización: saludo, búsqueda global y procesos recientes, sobre un fondo de puntos.
export default function Page({ params }: PageProps<"/[org]">) {
  return (
    <div className="relative isolate flex min-h-full flex-col justify-center pb-[10vh]">
      {/* Puntos suaves que se desvanecen hacia los bordes; no reciben clics ni los lee un lector de pantalla. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(color-mix(in_oklab,var(--foreground)_14%,transparent)_1px,transparent_1.5px)] bg-[size:22px_22px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_30%,black,transparent)]"
      />
      <Suspense fallback={<HomeWelcome name="" />}>
        <Welcome />
      </Suspense>
      <Suspense
        fallback={
          <div role="status" aria-label="Cargando" className="mx-auto flex w-full max-w-2xl flex-col gap-1 px-4">
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 rounded-lg bg-surface-strong" />)}
          </div>
        }
      >
        <Recent params={params} />
      </Suspense>
    </div>
  );
}
