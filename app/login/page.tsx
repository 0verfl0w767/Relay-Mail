"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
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
      body: JSON.stringify({
        login: form.get("login"),
        password: form.get("password"),
      }),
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

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="brand-lockup">
          <span className="brand-mark">
            <Mail size={18} />
          </span>
          <span>Relay</span>
          <small>Mail</small>
        </div>
        <div>
          <span className="eyebrow">A better way to email</span>
          <h1>
            메일에 집중하는
            <br />
            가장 깔끔한 방법.
          </h1>
          <p>
            익숙한 메일 계정은 그대로, 더 빠르고 선명한 업무 공간에서
            시작하세요.
          </p>
        </div>
        <div className="login-proof">
          <ShieldCheck size={18} />
          <span>
            <strong>기존 메일은 안전하게 그대로.</strong> Relay는 현재 IMAP
            저장소에 직접 연결합니다.
          </span>
        </div>
      </section>
      <section className="login-form-wrap">
        <form onSubmit={login}>
          <div className="login-icon">
            <Mail size={21} />
          </div>
          <p>Welcome back</p>
          <h2>메일에 로그인</h2>
          <label>
            아이디 또는 이메일 주소
            <input
              name="login"
              type="text"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="username"
              placeholder="아이디"
              required
            />
          </label>
          <span className="login-field-help">
            아이디와 전체 주소를 모두 사용할 수 있습니다.
          </span>
          <label>
            비밀번호
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••••••"
              required
            />
          </label>
          {error ? <div className="login-error">{error}</div> : null}
          <button className="login-submit" disabled={loading}>
            {loading ? "연결 중..." : "계속"}
            <ArrowRight size={16} />
          </button>
          <div className="login-security">
            <LockKeyhole size={13} /> 자격증명은 브라우저 저장소에 저장되지
            않습니다.
          </div>
        </form>
      </section>
    </main>
  );
}
