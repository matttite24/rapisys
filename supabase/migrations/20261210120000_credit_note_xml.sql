-- Nota de crédito cargada desde el XML del SRI: se guardan los datos de la autorización (número, fecha, clave de acceso, motivo y
-- factura que corrige) para consultarlos después. La nota sigue siendo solo de dinero; no mueve inventario.
alter table public.supplier_credit_notes add column if not exists xml_info jsonb;
