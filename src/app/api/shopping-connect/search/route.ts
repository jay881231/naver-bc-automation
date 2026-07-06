import { NextRequest, NextResponse } from "next/server";
import { request as playwrightRequest } from "playwright";
import fs from "fs";
import { getActiveProfileKey, getProfile, getProfileSessionFile } from "@/lib/profiles";

type SearchResult = {
  productId: string;
  productName: string;
  storeName: string;
  price: string;
  commission: string;
  expectedProfit: string;
  status: string;
  issuedAt: string;
  url: string;
  imageUrl: string;
  issued: boolean;
};

function clean(value: string | number | undefined | null) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function formatWon(value: number | undefined | null) {
  if (typeof value !== "number") return "";
  return `${value.toLocaleString("ko-KR")}원`;
}

function mapProduct(item: any): SearchResult | null {
  if (!item?.id) return null;

  const price = [formatWon(item.discountedSalePrice), formatWon(item.salePrice)]
    .filter(Boolean)
    .join(" / ");

  return {
    productId: String(item.id),
    productName: clean(item.productName),
    storeName: clean(item.storeName),
    price,
    commission: `${item.commissionRate ?? ""}%`,
    expectedProfit: formatWon(
      typeof item.discountedSalePrice === "number" && typeof item.commissionRate === "number"
        ? Math.floor((item.discountedSalePrice * item.commissionRate) / 100)
        : null
    ),
    status: item.enabled ? "ON" : "OFF",
    issuedAt: item.urlCreatedAt ? String(item.urlCreatedAt).slice(0, 10).replaceAll("-", ".") : "",
    url: item.shortenUrl || "",
    imageUrl: item.representativeProductImageUrl || "",
    issued: Boolean(item.shortenUrl),
  };
}

function getSpaceId(pageUrl: string) {
  return pageUrl.match(/brandconnect\.naver\.com\/(\d+)/)?.[1] || "";
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const keyword = String(body.keyword || "").trim();
  const profile = getProfile(body.profileKey || getActiveProfileKey());
  const sessionFile = getProfileSessionFile(profile);
  const linksUrl = profile.shoppingConnectLinksUrl || process.env.SHOPPING_CONNECT_LINKS_URL || "";
  const productsUrl = linksUrl.replace("/affiliate/products-link", "/affiliate/products");
  const spaceId = getSpaceId(linksUrl);

  if (!keyword) {
    return NextResponse.json({ success: false, error: "검색할 상품명을 입력해 주세요." }, { status: 400 });
  }

  if (!linksUrl || !spaceId) {
    return NextResponse.json(
      { success: false, error: "프로필에 쇼핑커넥트 발급 링크 관리 URL을 저장해 주세요." },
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
      referer: `${productsUrl}?persist=true`,
      "x-space-id": spaceId,
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });

  try {
    const response = await apiContext.get(
      `https://gw-brandconnect.naver.com/affiliate/query/affiliate-products/search-by-query?query=${encodeURIComponent(
        keyword
      )}&limit=100`
    );

    if (!response.ok()) {
      return NextResponse.json(
        { success: false, error: `쇼핑커넥트 상품 검색 오류: ${response.status()} ${await response.text()}` },
        { status: 500 }
      );
    }

    const json = await response.json();
    const results = (json.data || []).map(mapProduct).filter(Boolean).slice(0, 50) as SearchResult[];

    return NextResponse.json({ success: true, data: results });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  } finally {
    await apiContext.dispose();
  }
}
