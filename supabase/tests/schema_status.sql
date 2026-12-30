-- ¿Qué migraciones tiene aplicadas esta base? Pégala en el SQL Editor y ejecútala.
-- Cada columna es `true` si esa migración está aplicada. Deben estar todas en true.
select
  to_regclass('public.organizations') is not null                          as "1_organizations",
  to_regclass('public.contracts') is not null                              as "2_contracts",
  to_regclass('public.suppliers') is not null                              as "3_members_suppliers",
  to_regclass('public.items') is not null                                  as "4_warehouse",
  to_regclass('public.contract_items') is not null                         as "5_contract_items",
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'contracts' and column_name = 'total_cents'
  )                                                                        as "6_cents_and_hardening",
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'contract_items' and column_name = 'description'
  )                                                                        as "7_contract_reference_lines",
  to_regproc('public.add_contract_line') is not null                       as "8_add_contract_line",
  to_regclass('public.contract_lists') is not null                         as "9_contract_lists",
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'assets' and column_name = 'serial'
  )                                                                        as "10_asset_machine_data",
  to_regproc('public.add_contract_lines') is not null                      as "11_add_contract_lines",
  to_regproc('public.contract_list_counts') is not null                    as "12_list_limits_and_counts",
  to_regproc('public.contract_items_view') is not null                     as "13_contract_items_view",
  to_regclass('public.stock_lots') is not null                             as "14_stock",
  to_regclass('public.supply_sources') is not null                         as "15_supply_sources",
  to_regclass('public.deliveries') is not null                             as "16_deliveries",
  to_regclass('public.purchases') is not null                              as "17_purchases",
  pg_get_functiondef('public.delivery_create(uuid, uuid, date, text, text, jsonb)'::regprocedure)
    like '%not_deliverable%'                                               as "18_deliveries_whole_lines",
  to_regproc('public.purchase_receive') is not null                        as "19_purchase_receipts",
  to_regclass('public.contract_expenses') is not null
    and to_regproc('public.contract_expenses_view') is not null             as "contract_expenses",
  to_regclass('public.contract_expense_lines') is not null
    and to_regproc('public.contract_expense_save') is not null              as "expense_document_lines",
  to_regproc('public.purchase_set_freight') is not null
    and to_regproc('public.purchase_allocate_freight') is not null          as "purchase_freight",
  to_regproc('public.bank_account_movements') is not null
    and to_regproc('public.bank_movements_set_reconciled') is not null      as "bank_movements",
  to_regclass('public.bank_transfers') is not null
    and to_regproc('public.bank_transfer_create') is not null               as "bank_transfers",
  to_regproc('public.purchase_update_info') is not null                     as "purchase_update_info",
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'contract_expenses' and column_name = 'bank_account_id') as "expense_bank_account",
  to_regclass('public.contract_collections') is not null
    and to_regproc('public.contract_collect') is not null                   as "contract_collections",
  to_regclass('public.bank_entries') is not null
    and to_regproc('public.bank_statement_import') is not null
    and to_regproc('public.bank_account_ledger') is not null                as "bank_entries",
  to_regproc('public.bank_account_ledger_lite') is not null                 as "bank_scale",
  pg_get_functiondef('public.bank_statement_import(uuid, jsonb, jsonb)'::regprocedure) like '%array_agg%' as "bank_lean",
  to_regclass('public.contract_item_assets') is not null
    and to_regproc('public.contract_line_assets_set') is not null           as "line_assets",
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'supplier_credit_notes' and column_name = 'xml_info') as "credit_note_xml",
  to_regclass('public.bank_entry_links') is not null
    and to_regproc('public.bank_link_add') is not null
    and to_regproc('public.bank_entries_free') is not null                   as "bank_entry_links",
  pg_get_functiondef(to_regproc('public.bank_entries_free')) like '%p_from%' as "bank_entries_free_dates",
  pg_get_functiondef(to_regproc('public.bank_entries_free')) like '%p_org%'  as "bank_entries_free_org",
  to_regproc('public.bank_link_processes') is not null                      as "bank_link_by_process",
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'purchases' and column_name = 'seq') as "purchase_seq",
  to_regproc('public.contract_remnants') is not null                         as "contract_remnants",
  to_regproc('public.stock_set_cost') is not null                            as "stock_set_cost",
  to_regproc('public.purchase_set_period') is not null                       as "purchase_period",
  to_regclass('public.legacy_processes') is not null                        as "legacy_processes",
  exists (select 1 from pg_proc where proname = 'bank_account_movements' and prosrc like '%unlinked_count%') as "bank_unlinked_filter",
  to_regclass('public.supplier_cheques') is not null                        as "postdated_cheques",
  to_regproc('public.bank_entries_set_contract') is not null               as "bank_entry_contract";
