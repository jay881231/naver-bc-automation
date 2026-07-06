"use client";

import { useCallback, useEffect, useState } from "react";

interface SessionData {
  hasSession: boolean;
  isValid: boolean;
  lastChecked?: string;
  sessionPath?: string;
  profile?: {
    key: string;
    name: string;
  };
}

export default function SessionStatus() {
  const [session, setSession] = useState<SessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);

  const fetchSession = useCallback(async () => {
    const res = await fetch("/api/session");
    const data = await res.json();
    if (data.success) setSession(data.data);
  }, []);

  useEffect(() => {
    let mounted = true;

    fetch("/api/session")
      .then((res) => res.json())
      .then((data) => {
        if (mounted && data.success) setSession(data.data);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const handleSessionAction = async (action: "login" | "logout") => {
    if (action === "logout" && !confirm("현재 프로필의 저장된 로그인 세션을 삭제할까요?")) return;

    try {
      setWorking(true);
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!data.success) return alert(data.error);
      alert(data.message);
      await fetchSession();
    } finally {
      setWorking(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded border border-slate-200 bg-white p-4">
        <div className="h-4 w-40 animate-pulse rounded bg-slate-200" />
      </div>
    );
  }

  const isValid = Boolean(session?.hasSession && session?.isValid);
  const profileKey = session?.profile?.key || "main";

  return (
    <div className="rounded border border-slate-200 bg-white p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <div className={`h-3 w-3 rounded-full ${isValid ? "bg-emerald-500" : "bg-red-500"}`} />
          <div>
            <h3 className="font-medium text-slate-900">네이버 로그인 세션</h3>
            <p className="text-sm text-slate-500">
              {session?.profile?.name || profileKey}: {isValid ? "세션 저장됨" : "로그인 필요"}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 text-sm text-slate-500 md:items-end">
          <div>
            {isValid && session?.lastChecked ? (
              <>저장 시각: {new Date(session.lastChecked).toLocaleString("ko-KR")}</>
            ) : (
              <span>로그인 버튼을 눌러 {profileKey} 세션을 저장해 주세요.</span>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => handleSessionAction("login")}
              disabled={working}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              로그인
            </button>
            <button
              onClick={() => handleSessionAction("logout")}
              disabled={working || !isValid}
              className="rounded bg-red-100 px-3 py-1.5 text-xs font-medium text-red-700 disabled:opacity-50"
            >
              로그아웃
            </button>
            <button
              onClick={fetchSession}
              disabled={working}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
            >
              상태 확인
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
