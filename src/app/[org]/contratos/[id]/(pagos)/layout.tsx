import { PaymentTabs } from "@/components/payment-tabs";

// Gastos y Anticipos comparten este layout: las pestañas viven aquí y no se vuelven a montar al pasar de una lista a la otra.
export default function PaymentsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PaymentTabs />
      {children}
    </>
  );
}
