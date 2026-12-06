import { HomeLink, StatusPage } from "@/components/status-page";

export default function OrgNotFound() {
  return (
    <StatusPage compact code="404" title="Esto no existe o ya no está disponible">
      <HomeLink href="/">Ir al inicio</HomeLink>
    </StatusPage>
  );
}
