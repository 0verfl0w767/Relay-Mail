"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, Mail } from "lucide-react";
import { useRouter } from "next/navigation";

export function LoginScreen({ brandName, tagline }: { brandName: string; tagline: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ login: form.get("login"), password: form.get("password") }),
    });
    setLoading(false);
    if (!response.ok) {
      const body = (await response.json()) as { error?: string };
      setError(body.error ?? "로그인하지 못했습니다.");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return <main className="login-page">
    <section className="login-brand">
      <div className="brand-lockup"><span className="brand-mark"><Mail size={18} /></span><span>{brandName}</span></div>
      <div className="login-brand-copy"><span className="eyebrow">{tagline}</span><h1>메일에 집중하는<br />가장 깔끔한 방법.</h1><p>익숙한 메일 계정은 그대로, 더 빠르고 선명한 업무 공간에서 시작하세요.</p></div>
    </section>
    <section className="login-form-wrap">
      <form onSubmit={login}>
        <div className="login-icon"><Mail size={21} /></div><h2>메일에 로그인</h2>
        <label>아이디 또는 이메일 주소<input name="login" type="text" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="username" placeholder="아이디" required /></label>
        <label>비밀번호<input name="password" type="password" autoComplete="current-password" placeholder="••••••••••••" required /></label>
        {error ? <div className="login-error">{error}</div> : null}
        <button className="login-submit" disabled={loading}>{loading ? "연결 중..." : "계속"}<ArrowRight size={16} /></button>
      </form>
    </section>
  </main>;
}
