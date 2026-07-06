import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const link = await prisma.brandLink.findUnique({ where: { id } });

    if (!link) {
      return NextResponse.json({ success: false, error: "링크를 찾을 수 없습니다." }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: link });
  } catch (error: any) {
    console.error("link lookup failed:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await prisma.brandLink.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("link delete failed:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();

    const link = await prisma.brandLink.update({
      where: { id },
      data: {
        memo: typeof body.memo === "string" ? body.memo : undefined,
      },
    });

    return NextResponse.json({ success: true, data: link });
  } catch (error: any) {
    console.error("link update failed:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}