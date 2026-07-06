import { NextRequest, NextResponse } from "next/server";
import { request as playwrightRequest } from "playwright";
import fs from "fs";
import { getActiveProfileKey, getProfile, getProfileSessionFile } from "@/lib/profiles";

function getSpaceId(pageUrl: string) {
  return pageUrl.match(/brandconnect\.naver\.com\/(\d+)/)?.[1] || "";
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const productId = String(body.productId || "").trim();
  const profile = getProfile(body.profileKey || getActiveProfileKey());
  const sessionFile = getProfileSessionFile(profile);
  const linksUrl = profile.shoppingConnectLinksUrl || process.env.SHOPPING_CONNECT_LINKS_URL || "";
  const productsUrl = linksUrl.replace("/affiliate/products-link", "/affiliate/products");
  const spaceId = getSpaceId(linksUrl);

  if (!productId) {
    return NextResponse.json({ success: false, error: "상품 ID가 없습니다." }, { status: 400 });
  }

  if (!linksUrl || !spaceId) {
    return NextResponse.json(
      { success: false, error: "프로필에 쇼핑커넥트 URL을 저장해 주세요." },
      { status: 400 }
    );
  }

  if (!fs.existsSync(sessionFile)) {
    return NextResponse.json(
      { success: false, error: `로그인 세션이 없습니다. npm run login -- ${profile.key} 를 먼저 실행해 주세요.` },
      { status: 400 }
    );
  }

  const apiContext = await playwrightRequest.newContext({
    storageState: sessionFile,
    extraHTTPHeaders: {
      accept: "application/json, text/plain, */*",
      "accept-language": "ko-KR",
      "content-type": "application/json",
      referer: `${productsUrl}?persist=true`,
      "x-space-id": spaceId,
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });

  try {
    const response = await apiContext.post(
      `https://gw-brandconnect.naver.com/affiliate/command/affiliate-urls?affiliateProductId=${encodeURIComponent(
        productId
      )}`,
      { data: {} }
    );

    if (!response.ok()) {
      return NextResponse.json(
        { success: false, error: `링크 발급 오류: ${response.status()} ${await response.text()}` },
        { status: 500 }
      );
    }

    const json = await response.json();
    return NextResponse.json({ success: true, data: { url: json.url, affiliateUrlId: json.affiliateUrlId } });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  } finally {
    await apiContext.dispose();
  }
}
