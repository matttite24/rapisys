import { connection } from "next/server";
import { AccountMenu } from "@/components/account-menu";
import { getSessionUser } from "@/lib/auth";

export async function UserMenu() {
  await connection();
  const user = await getSessionUser();

  return <AccountMenu email={user?.email} />;
}
