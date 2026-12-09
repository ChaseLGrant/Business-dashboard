import { LoginForm } from "./form";
export default function Login() {
  return (
    <div className="login card">
      <h1>The Athlete Market</h1>
      <p className="muted small">Private growth dashboard. Sign in to continue.</p>
      <LoginForm />
    </div>
  );
}
