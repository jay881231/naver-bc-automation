import { NextRequest, NextResponse } from "next/server";
import {
  getActiveProfileKey,
  getProfile,
  getProfiles,
  saveProfile,
  setActiveProfileKey,
  type Profile,
} from "@/lib/profiles";

export async function GET() {
  try {
    const activeProfileKey = getActiveProfileKey();
    return NextResponse.json({
      success: true,
      data: {
        activeProfileKey,
        activeProfile: getProfile(activeProfileKey),
        profiles: getProfiles(),
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    if (body.action === "set-active") {
      const profile = setActiveProfileKey(String(body.key || ""));
      return NextResponse.json({ success: true, data: profile });
    }

    if (body.action === "save") {
      const profile = saveProfile(body.profile as Profile);
      return NextResponse.json({ success: true, data: profile });
    }

    return NextResponse.json(
      { success: false, error: "지원하지 않는 작업입니다." },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
