import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { spawn } from "child_process";
import path from "path";

function runDraftScript(id: string, profileKey: string) {
  const scriptPath = path.join(process.cwd(), "scripts", "simple-agent.ts");
  const child = spawn("npx.cmd", ["ts-node", "--project", "tsconfig.scripts.json", scriptPath, id, profileKey], {
    cwd: process.cwd(),
    detached: true,
    stdio: "ignore",
    shell: true,
  });

  child.unref();
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const link = await prisma.brandLink.findUnique({ where: { id } });
    if (!link) {
      return NextResponse.json({ success: false, error: "링크를 찾을 수 없습니다." }, { status: 404 });
    }

    await prisma.brandLink.update({
      where: { id },
      data: {
        status: "PUBLISHING",
        scheduledAt: null,
        scheduleMode: null,
        errorMessage: null,
      },
    });

    runDraftScript(id, link.profileKey);

    return NextResponse.json({
      success: true,
      message: "네이버 임시저장을 시작했습니다.",
    });
  } catch (error: any) {
    console.error("draft start failed:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}