import { redirect } from "next/navigation";
import { readSession } from "../server/session";
import { LoginForm } from "./login-form";
import { LoginStarfield } from "./login-starfield";
import { WorkspaceShell } from "./workspace-shell";

export default async function HomePage() {
  const session = await readSession();
  if (session) redirect(session.account.role === "master" ? "/admin" : "/workspace");

  return (
    <WorkspaceShell>
      <main id="main-content" tabIndex={-1} className="sign-in-main">
        <LoginStarfield />
        <section className="signed-out-card mx-auto" aria-labelledby="sign-in-title">
          <h1 id="sign-in-title" className="text-3xl font-semibold tracking-tight">Sign in</h1>
          <LoginForm />
        </section>
      </main>
    </WorkspaceShell>
  );
}
