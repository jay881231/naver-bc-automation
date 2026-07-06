import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import { spawn } from "child_process";
import { getActiveProfileKey, getProfile, getProfileSessionFile } from "@/lib/profiles";

export async function GET() {
  try {
    const profile = getProfile(getActiveProfileKey());
    const sessionFile = getProfileSessionFile(profile);
    const hasSession = fs.existsSync(sessionFile);
    const lastChecked = hasSession ? fs.statSync(sessionFile).mtime : null;

    return NextResponse.json({
      success: true,
      data: {
        hasSession,
        isValid: hasSession,
        lastChecked: lastChecked?.toISOString(),
        sessionPath: sessionFile,
        profile,
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

function startLogin(profileKey: string) {
  const child = spawn("npx.cmd", ["ts-node", "--project", "tsconfig.scripts.json", "scripts/login.ts", profileKey], {
    cwd: process.cwd(),
    detached: true,
    stdio: "ignore",
    shell: true,
  });

  child.unref();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = body?.action || "login";
    const profile = getProfile(getActiveProfileKey());
    const sessionFile = getProfileSessionFile(profile);

    if (action === "logout") {
      if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);
      return NextResponse.json({ success: true, message: "로그아웃되었습니다. 저장된 세션을 삭제했습니다." });
    }

    if (action === "login") {
      startLogin(profile.key);
      return NextResponse.json({
        success: true,
        message: `${profile.name} 로그인 브라우저를 열었습니다. 로그인 완료 후 세션이 저장됩니다.`,
      });
    }

    return NextResponse.json({ success: false, error: "지원하지 않는 세션 작업입니다." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
