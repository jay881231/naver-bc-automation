import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getActiveProfileKey } from "@/lib/profiles";
import { spawn } from "child_process";

type DraftJob = {
  id: string;
};

function runBulkDraft(jobs: DraftJob[]) {
  const encoded = Buffer.from(JSON.stringify(jobs), "utf8").toString("base64");
  const child = spawn("npx.cmd", ["ts-node", "--project", "tsconfig.scripts.json", "scripts/bulk-publish.ts", encoded], {
    cwd: process.cwd(),
    detached: true,
    stdio: "ignore",
    shell: true,
  });

  child.unref();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const profileKey = getActiveProfileKey();
    const jobs: DraftJob[] = Array.isArray(body?.jobs) ? body.jobs : [];

    if (jobs.length === 0) {
      return NextResponse.json({ success: false, error: "임시저장할 항목이 없습니다." }, { status: 400 });
    }

    const ids = jobs.map((job) => job.id).filter(Boolean);
    const links = await prisma.brandLink.findMany({
      where: {
        id: { in: ids },
        profileKey,
        status: { in: ["READY", "FAILED", "SCHEDULED"] },
      },
      select: { id: true },
    });
    const allowedIds = new Set(links.map((link) => link.id));
    const validJobs = jobs.filter((job) => allowedIds.has(job.id));

    if (validJobs.length === 0) {
      return NextResponse.json({ success: false, error: "실행 가능한 대기 항목이 없습니다." }, { status: 400 });
    }

    await Promise.all(
      validJobs.map((job) =>
        prisma.brandLink.update({
          where: { id: job.id },
          data: {
            status: "PUBLISHING",
            scheduledAt: null,
            scheduleMode: null,
            errorMessage: null,
          },
        })
      )
    );

    runBulkDraft(validJobs);

    return NextResponse.json({
      success: true,
      count: validJobs.length,
      message: `${validJobs.length}개 항목을 순서대로 임시저장합니다.`,
    });
  } catch (error: any) {
    console.error("bulk draft failed:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
