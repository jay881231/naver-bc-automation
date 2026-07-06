import "dotenv/config";
import { spawn } from "child_process";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type DraftJob = {
  id: string;
};

function decodeJobs(value: string): DraftJob[] {
  const json = Buffer.from(value, "base64").toString("utf8");
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((job) => job && typeof job.id === "string");
}

function runSingleDraft(id: string, profileKey: string) {
  return new Promise<number>((resolve) => {
    const child = spawn("npx.cmd", ["ts-node", "--project", "tsconfig.scripts.json", "scripts/simple-agent.ts", id, profileKey], {
      cwd: process.cwd(),
      stdio: "inherit",
      shell: true,
    });

    child.on("close", (code) => resolve(code ?? 0));
    child.on("error", () => resolve(1));
  });
}

async function main() {
  const encoded = process.argv[2];
  if (!encoded) throw new Error("bulk jobs argument is required");

  const jobs = decodeJobs(encoded);
  console.log(`Bulk draft queue started: ${jobs.length} jobs`);

  for (const job of jobs) {
    const link = await prisma.brandLink.findUnique({ where: { id: job.id } });
    if (!link) {
      console.log(`Skip missing link: ${job.id}`);
      continue;
    }

    if (!["READY", "FAILED", "SCHEDULED", "PUBLISHING"].includes(link.status)) {
      console.log(`Skip ${job.id}: status=${link.status}`);
      continue;
    }

    await prisma.brandLink.update({
      where: { id: job.id },
      data: {
        status: "PUBLISHING",
        scheduledAt: null,
        scheduleMode: null,
        errorMessage: null,
      },
    });

    console.log(`Run draft save: ${job.id}`);
    const code = await runSingleDraft(job.id, link.profileKey);

    if (code !== 0) {
      await prisma.brandLink.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          errorMessage: `자동화 프로세스가 종료 코드 ${code}로 끝났습니다.`,
        },
      });
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
