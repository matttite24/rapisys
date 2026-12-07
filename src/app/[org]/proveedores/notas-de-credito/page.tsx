import { CreditNoteListPage } from "@/components/credit-note-pages";

export default function Page({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CreditNoteListPage params={params} searchParams={searchParams} />;
}
