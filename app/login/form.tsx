"use client";
import { useActionState } from "react";
import { login } from "../actions";
export function LoginForm() {
  const [state, action, pending] = useActionState(login, null as { error?: string } | null);
  return (
    <form action={action}>
      <label className="small muted">Email<input type="email" name="email" autoComplete="username" required style={{ width: "100%" }} /></label>
      <label className="small muted">Password<input type="password" name="password" autoComplete="current-password" required style={{ width: "100%" }} /></label>
      {state?.error && <div className="callout bad">{state.error}</div>}
      <button disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
