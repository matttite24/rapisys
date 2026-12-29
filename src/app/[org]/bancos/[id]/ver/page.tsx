import { BankReviewPage } from "@/components/bank-review-page";

export default function Page({ params, searchParams }: PageProps<"/[org]/bancos/[id]/ver">) {
  return <BankReviewPage params={params} searchParams={searchParams} />;
}
