import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { AZURE_CONFIGURED, DEMO_ENABLED, authOptions } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getServerSession(authOptions);
  if (session) redirect("/");
  return <LoginForm azure={AZURE_CONFIGURED} demo={DEMO_ENABLED} />;
}
