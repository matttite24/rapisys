"use client";

import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { ConfirmDelete } from "@/components/confirm-delete";
import { FormField } from "@/components/form-field";
import { FormError, FormPageActions } from "@/components/form-page";
import { HeaderTitle } from "@/components/header-action";
import { MoneyInput } from "@/components/money-input";
import { PageFooterActions } from "@/components/page-shortcuts";
import { FORM_LAYOUT, FieldGrid, FormSection } from "@/components/page-section";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { deleteBank, saveBank } from "@/lib/bank-actions";
import { ACCOUNT_TYPES, type BankAccount } from "@/lib/banks";
import { centsToInput } from "@/lib/money";

// Crear o editar una cuenta bancaria: banco, tipo, número, saldo inicial y el dueño de la cuenta (un responsable de contrato).
export function BankForm({
  org,
  account,
  managers,
  canDelete,
}: {
  org: string;
  account?: BankAccount;
  managers: { id: string; name: string }[];
  canDelete?: boolean;
}) {
  const [state, action, pending] = useActionState(saveBank.bind(null, org, account?.id ?? null), undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [initial, setInitial] = useState(account ? centsToInput(account.initial_cents) : "");
  const errors = state?.fields ?? {};
  const cancelHref = account ? `/${org}/bancos/${account.id}` : `/${org}/bancos`;

  // Foco al primer campo con error.
  useEffect(() => {
    if (!state) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  // Mismo estilo que los formularios de items, activos y directorio: título y acciones en el encabezado, sección en celdas.
  return (
    <form className={FORM_LAYOUT}
      id={formId}
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return; // un segundo Enter no debe enviar de nuevo
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <HeaderTitle>{account ? "Editar cuenta" : "Nueva cuenta"}</HeaderTitle>
      <FormPageActions formId={formId} cancelHref={cancelHref} pending={pending} />
      <FormError error={state?.error} className="rounded-lg border" />

      <FormSection>
        <FieldGrid className="md:grid-cols-2">
          <FormField name="manager_id" label="Dueño (opcional)" error={errors.manager_id} hint="Responsable de contrato a cuyo nombre está la cuenta" className="md:col-span-2">
            {(a11y) => (
              <NativeSelect {...a11y} autoFocus className="w-full" defaultValue={account?.manager_id ?? ""}>
                <option value="">Sin dueño</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField name="bank" label="Banco" error={errors.bank}>
            {(a11y) => <Input {...a11y} required maxLength={100} defaultValue={account?.bank} />}
          </FormField>
          <FormField name="account_type" label="Tipo de cuenta" error={errors.account_type}>
            {(a11y) => (
              <NativeSelect {...a11y} className="w-full" required defaultValue={account?.account_type ?? ""}>
                <option value="" disabled>Selecciona…</option>
                {Object.entries(ACCOUNT_TYPES).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField name="account_number" label="Número de cuenta" error={errors.account_number}>
            {(a11y) => <Input {...a11y} required maxLength={30} inputMode="numeric" className="font-mono" defaultValue={account?.account_number} />}
          </FormField>
          <FormField name="initial" label="Saldo inicial (USD)" error={errors.initial} hint="Saldo con el que se abre la cuenta en el sistema">
            {(a11y) => <MoneyInput {...a11y} name="initial" value={initial} onChange={setInitial} />}
          </FormField>
        </FieldGrid>
      </FormSection>

      {account && canDelete && (
        <PageFooterActions>
          <ConfirmDelete label="Eliminar cuenta" onConfirm={() => deleteBank(org, account.id)} />
        </PageFooterActions>
      )}
    </form>
  );
}
