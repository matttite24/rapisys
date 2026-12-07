import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import { OrgSwitcher } from "@/components/org-switcher";
import { OrgNameLabel } from "@/components/org-name-label";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UserMenu } from "@/components/user-menu";
import { getOrgId } from "@/lib/orgs";

// La organización de la URL se comprueba aparte (getOrgId comparte su caché con las páginas): el shell y el contenido salen ya,
// sin esperar a esa consulta. RLS solo devuelve organizaciones donde el usuario es miembro.
async function OrgGuard({ params }: { params: LayoutProps<"/[org]">["params"] }) {
  await connection();
  const { org } = await params;
  if (!(await getOrgId(org))) notFound();
  return null;
}

// Todo el shell depende de la organización de la URL, así que se resuelve en cada request.
async function OrgShell({
  params,
  children,
}: {
  params: LayoutProps<"/[org]">["params"];
  children: React.ReactNode;
}) {
  await connection();
  const { org } = await params;

  return (
    <TooltipProvider>
      <AppShell
        org={org}
        account={
          <Suspense>
            <UserMenu />
          </Suspense>
        }
        orgSwitcher={
          <Suspense
            fallback={
              <div className="px-4">
                <OrgNameLabel />
              </div>
            }
          >
            <OrgSwitcher org={org} />
          </Suspense>
        }
      >
        <Suspense>
          <OrgGuard params={params} />
        </Suspense>
        {children}
      </AppShell>
    </TooltipProvider>
  );
}

export default function OrgLayout({ children, params }: LayoutProps<"/[org]">) {
  return (
    <Suspense>
      <OrgShell params={params}>{children}</OrgShell>
    </Suspense>
  );
}
