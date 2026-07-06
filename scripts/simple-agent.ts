/**
 * 심플 에이전트 - 단순하게 동작하는 버전
 * 한 단계씩 확인하며 진행
 */

import "dotenv/config";
import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import { Page } from "playwright";
import { PrismaClient } from "@prisma/client";
import * as path from "path";
import * as fs from "fs";
import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getProfile, getProfileSessionFile } from "../src/lib/profiles";

// Stealth 플러그인 적용 (봇 감지 우회)
chromium.use(StealthPlugin());

const prisma = new PrismaClient();

// AI Provider 설정 (openai 또는 gemini)
const AI_PROVIDER = (process.env.AI_PROVIDER || "openai").toLowerCase();

// OpenAI 초기화
const openai = AI_PROVIDER === "openai" 
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) 
  : null;

// Gemini 초기화
const gemini = AI_PROVIDER === "gemini" 
  ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "")
  : null;

const PROFILE_KEY = process.argv[3] || process.env.NAVER_PROFILE || "main";
const PROFILE = getProfile(PROFILE_KEY);
const SESSION_FILE = getProfileSessionFile(PROFILE);
const TEMP_PATH = path.join(process.cwd(), "temp_images");
const NAVER_BLOG_ID = PROFILE.naverBlogId || process.env.NAVER_BLOG_ID || "";

type AffiliateProvider = "naver" | "coupang";

function getAffiliateProvider(url: string): AffiliateProvider {
  return /coupang|link\.coupang/i.test(url) ? "coupang" : "naver";
}

if (!fs.existsSync(TEMP_PATH)) fs.mkdirSync(TEMP_PATH, { recursive: true });

// ============================================
// STEP 1: 상품 페이지에서 상품 정보 + 이미지 추출
// ============================================
interface ProductInfo {
  name: string;
  description: string;
  features: string[];
  price: string;
  originalPrice: string;      // 원가 (할인 전 가격)
  discountRate: string;       // 할인율 (예: "30%")
  couponInfo: string;         // 쿠폰 정보
  deliveryInfo: string;       // 배송 정보 (무료배송 등)
  reviewCount: string;        // 리뷰 수
  rating: string;             // 평점
  imagePaths: string[];
}

async function step1_getProductInfo(page: Page, url: string): Promise<ProductInfo> {
  console.log("\n📦 STEP 1: 상품 정보 수집");
  
  await page.goto(url, { timeout: 30000 });
  await page.waitForTimeout(5000);

  // 상세 이미지는 스크롤해야 로드되는(lazy-load) 경우가 많아서, 끝까지 스크롤해서
  // 최대한 많은 이미지가 로드되게 한 뒤 다시 위로 올린다. 스크롤 없이 평가하면
  // 화면에 보이지 않았던 상세 이미지들이 naturalWidth=0으로 잡혀 후보에서 전부 빠진다.
  await page.evaluate(async () => {
    const doc = (globalThis as any).document;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let lastHeight = 0;
    for (let i = 0; i < 15; i++) {
      (globalThis as any).scrollTo(0, doc.body.scrollHeight);
      await sleep(400);
      const height = doc.body.scrollHeight;
      if (height === lastHeight) break;
      lastHeight = height;
    }
    (globalThis as any).scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);

  // 1. 상품명 추출 (여러 방법 시도)
  let productName = "";
  
  // og:title에서 추출
  const ogTitle = await page.$('meta[property="og:title"]');
  if (ogTitle) {
    const content = await ogTitle.getAttribute('content');
    if (content) productName = content.split(':')[0].split('-')[0].trim();
  }
  
  // 페이지 내 상품명 요소에서 추출 (더 정확)
  const nameSelectors = [
    '._3oDjSvLwEZ',           // 스마트스토어 상품명
    '.product_title',
    'h2._22kNQuEXmb',
    '[class*="product_title"]',
    '[class*="ProductName"]',
  ];
  
  for (const selector of nameSelectors) {
    const el = await page.$(selector);
    if (el) {
      const text = await el.textContent();
      if (text && text.length > 3) {
        productName = text.trim();
        break;
      }
    }
  }
  
  if (!productName) {
    productName = (await page.title()).split(':')[0].split('-')[0].trim();
  }
  console.log(`   📌 상품명: ${productName}`);
  
  // 2. 상품 설명 추출
  let description = "";
  const descSelectors = [
    '._1s2eOHMQjt',           // 스마트스토어 상품 설명
    '.product_detail_description',
    '[class*="description"]',
    'meta[property="og:description"]',
  ];
  
  for (const selector of descSelectors) {
    if (selector.startsWith('meta')) {
      const meta = await page.$(selector);
      if (meta) {
        description = await meta.getAttribute('content') || "";
        break;
      }
    } else {
      const el = await page.$(selector);
      if (el) {
        description = (await el.textContent())?.trim() || "";
        if (description.length > 10) break;
      }
    }
  }
  console.log(`   📝 설명: ${description.substring(0, 50)}...`);
  
  // 3. 상품 특징/키워드 추출
  const features: string[] = [];
  const featureEls = await page.$$('[class*="benefit"], [class*="feature"], [class*="spec"] li');
  for (const el of featureEls.slice(0, 5)) {
    const text = await el.textContent();
    if (text && text.length > 3 && text.length < 50) {
      features.push(text.trim());
    }
  }
  console.log(`   ✨ 특징: ${features.length}개`);
  
  // 4. 가격 추출
  let price = "";
  const priceSelectors = ['._1LY7DqCnwR', '.total_price', '[class*="price"]:not([class*="original"])'];
  for (const selector of priceSelectors) {
    const el = await page.$(selector);
    if (el) {
      price = (await el.textContent())?.trim() || "";
      if (price.includes('원')) break;
    }
  }
  console.log(`   💰 가격: ${price}`);

  // 4-1. 원가 (할인 전 가격) 추출
  let originalPrice = "";
  const originalPriceSelectors = [
    'del', 'strike', 
    '[class*="original"]', '[class*="before"]', 
    '._2DywKu0J_Y',  // 스마트스토어 원가
    '.price_del'
  ];
  for (const selector of originalPriceSelectors) {
    const el = await page.$(selector);
    if (el) {
      const text = (await el.textContent())?.trim() || "";
      if (text.includes('원') || /[\d,]+/.test(text)) {
        originalPrice = text;
        break;
      }
    }
  }
  if (originalPrice) console.log(`   💸 원가: ${originalPrice}`);

  // 4-2. 할인율 추출
  let discountRate = "";
  const discountSelectors = [
    '[class*="discount"]', '[class*="sale"]',
    '._2pgHN-ntx6',  // 스마트스토어 할인율
    '.discount_rate', '[class*="percent"]'
  ];
  for (const selector of discountSelectors) {
    const el = await page.$(selector);
    if (el) {
      const text = (await el.textContent())?.trim() || "";
      if (text.includes('%')) {
        discountRate = text.match(/\d+%/)?.[0] || text;
        break;
      }
    }
  }
  if (discountRate) console.log(`   🔥 할인율: ${discountRate}`);

  // 4-3. 쿠폰/혜택 정보 추출
  let couponInfo = "";
  const couponSelectors = [
    '[class*="coupon"]', '[class*="benefit"]',
    '[class*="naver_point"]', '[class*="npay"]',
    '._1zItxZRrZt',  // 스마트스토어 쿠폰
    '.benefit_info'
  ];
  const couponTexts: string[] = [];
  for (const selector of couponSelectors) {
    const els = await page.$$(selector);
    for (const el of els.slice(0, 3)) {
      const text = (await el.textContent())?.trim() || "";
      if (text && text.length > 2 && text.length < 100 && !couponTexts.includes(text)) {
        couponTexts.push(text);
      }
    }
  }
  couponInfo = couponTexts.join(' / ');
  if (couponInfo) console.log(`   🎁 쿠폰/혜택: ${couponInfo.substring(0, 50)}...`);

  // 4-4. 배송 정보 추출
  let deliveryInfo = "";
  const deliverySelectors = [
    '[class*="delivery"]', '[class*="shipping"]',
    '._2OAJPEG1R8',  // 스마트스토어 배송
    '.delivery_fee_info'
  ];
  for (const selector of deliverySelectors) {
    const el = await page.$(selector);
    if (el) {
      const text = (await el.textContent())?.trim() || "";
      if (text && (text.includes('배송') || text.includes('무료') || text.includes('도착'))) {
        deliveryInfo = text.replace(/\s+/g, ' ').substring(0, 50);
        break;
      }
    }
  }
  if (deliveryInfo) console.log(`   🚚 배송: ${deliveryInfo}`);

  // 4-5. 리뷰 수 & 평점 추출
  let reviewCount = "";
  let rating = "";
  const reviewSelectors = [
    '[class*="review"]', '[class*="rating"]',
    '._2LvUD5PAiM',  // 스마트스토어 리뷰
    '.review_count'
  ];
  for (const selector of reviewSelectors) {
    const el = await page.$(selector);
    if (el) {
      const text = (await el.textContent())?.trim() || "";
      // 리뷰 수 추출 (숫자가 포함된 경우)
      const countMatch = text.match(/[\d,]+(?=\s*개|\s*건)?/);
      if (countMatch && !reviewCount) {
        reviewCount = countMatch[0];
      }
      // 평점 추출 (4.8 같은 형태)
      const ratingMatch = text.match(/\d\.\d/);
      if (ratingMatch && !rating) {
        rating = ratingMatch[0];
      }
    }
  }
  if (reviewCount) console.log(`   ⭐ 리뷰: ${reviewCount}개`);
  if (rating) console.log(`   ⭐ 평점: ${rating}`);
  
  // 5. 상품 이미지 URL 추출
  console.log("   🖼️ 이미지 URL 추출 중...");
  const imageCandidates = await page.evaluate((rawProductName) => {
    const doc = (globalThis as any).document;
    const normalize = (value: string) => value.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const productTokens = normalize(rawProductName || "")
      .split(" ")
      .filter((token: string) => token.length >= 2)
      .slice(0, 8);
    const badWords = [
      "logo", "icon", "banner", "profile", "avatar", "badge", "emblem", "brand",
      "store", "seller", "recommend", "related", "similar", "best", "ranking",
      "로고", "스토어", "판매자", "배너", "아이콘", "프로필", "광고",
      "추천", "관련", "함께", "인기", "베스트", "랭킹", "다른", "기획전"
    ];
    const goodScopes = [
      "[class*='detail']",
      "[class*='product']",
      "[class*='image']",
      "[class*='thumb']",
      "[class*='viewer']",
      "[class*='photo']",
      "[class*='content']",
    ].join(",");
    // 클래스명이 해시(난독화)된 사이트가 많아, 너무 짧거나 흔한 부분 문자열(예: "ad", "store")은
    // "gradient", "header", "loading" 같은 무관한 상위 요소에도 우연히 걸려 정상 상품 이미지까지
    // 걸러버릴 수 있다. 실제로 "다른 상품 추천/랭킹" 영역을 가리킬 가능성이 높은 것만 남긴다.
    const badScopes = [
      "[class*='recommend']",
      "[class*='related']",
      "[class*='similar']",
      "[class*='ranking']",
      "[class*='seller_']",
      "[class*='_seller']",
    ].join(",");

    const evaluateImages = (strict: boolean) => Array.from(doc.images)
      .map((img: any) => {
        const src = img.currentSrc || img.getAttribute("data-src") || img.getAttribute("src") || "";
        const rect = img.getBoundingClientRect();
        const naturalWidth = img.naturalWidth || 0;
        const naturalHeight = img.naturalHeight || 0;
        const text = [
          img.alt,
          img.title,
          img.className,
          img.parentElement?.className,
          img.closest("section, article, div")?.className,
          img.closest("a")?.textContent,
        ].join(" ").toLowerCase();
        const normalizedText = normalize(text);
        const visibleArea = rect.width * rect.height;
        const naturalArea = naturalWidth * naturalHeight;
        const ratio = naturalHeight ? naturalWidth / naturalHeight : 0;
        const isProductDomain =
          src.includes("shop-phinf.pstatic.net") ||
          src.includes("shopping-phinf.pstatic.net");
        const isBad = badWords.some((word) => text.includes(word)) || /logo|icon|banner|profile|avatar|badge|emblem/i.test(src);
        const inBadScope = Boolean(img.closest(badScopes));
        const productTokenHits = productTokens.filter((token: string) => normalizedText.includes(token)).length;
        const isLargeEnough =
          naturalWidth >= 300 &&
          naturalHeight >= 220 &&
          naturalArea >= 90000;
        const isReasonableRatio = ratio >= 0.45 && ratio <= 3.2;
        const likelyProductImage =
          img.closest(goodScopes) ||
          visibleArea >= 20000 ||
          naturalArea >= 180000;
        const verticalPenalty = Math.max(0, rect.top / 1400);

        const ok = strict
          ? isProductDomain && !isBad && !inBadScope && isLargeEnough && isReasonableRatio && likelyProductImage
          : isProductDomain && isLargeEnough && isReasonableRatio;

        return {
          src,
          score:
            (visibleArea / 10000) +
            (naturalArea / 100000) +
            (img.closest(goodScopes) ? 20 : 0) +
            (productTokenHits * 12) -
            (inBadScope ? 80 : 0) -
            verticalPenalty,
          ok,
        };
      })
      .filter((item) => item.ok)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.src);

    // 1차: 정교한 필터. 결과가 없으면 상품 도메인 + 크기/비율만 보는 완화된 필터로 재시도해서
    // 이미지가 아예 0개로 나오는 상황(본문에 사진이 하나도 안 들어가는 문제)을 방지한다.
    const strictResult = evaluateImages(true);
    return strictResult.length > 0 ? strictResult : evaluateImages(false);
  }, productName);

  const imageUrls: string[] = [];
  const seenImageKeys = new Set<string>();
  for (const src of imageCandidates) {
    const highRes = src.replace(/\?type=.*/, "?type=w860");
    const key = highRes.replace(/\?.*$/, "").replace(/\/\d+x\d+\//, "/");
    if (!seenImageKeys.has(key)) {
      seenImageKeys.add(key);
      imageUrls.push(highRes);
    }
    if (imageUrls.length >= 10) break;
  }

  console.log(`   🖼️ ${imageUrls.length}개 이미지 발견`);

  // 이미지 다운로드 (최대 10개) - 사진 위주로 보이도록 넉넉하게 확보한다.
  const imagePaths: string[] = [];
  const downloadCount = Math.min(10, imageUrls.length);
  
  for (let i = 0; i < downloadCount; i++) {
    try {
      const imgPath = path.join(TEMP_PATH, `product_${Date.now()}_${i}.jpg`);
      await downloadImage(imageUrls[i], imgPath);
      imagePaths.push(imgPath);
      console.log(`   ✅ 이미지 ${i + 1}/${downloadCount} 다운로드`);
    } catch (e) {
      console.log(`   ⚠️ 다운로드 실패 ${i + 1}`);
    }
  }
  
  return {
    name: productName,
    description,
    features,
    price,
    originalPrice,
    discountRate,
    couponInfo,
    deliveryInfo,
    reviewCount,
    rating,
    imagePaths,
  };
}

// 이미지 다운로드 함수
async function downloadImage(url: string, filePath: string): Promise<void> {
  const https = await import('https');
  const http = await import('http');
  
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    const file = fs.createWriteStream(filePath);
    
    protocol.get(url, (response: any) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        const redirectUrl = response.headers.location;
        if (redirectUrl) {
          downloadImage(redirectUrl, filePath).then(resolve).catch(reject);
          return;
        }
      }
      response.pipe(file);
      file.on('finish', () => { file.close(); resolve(); });
    }).on('error', (err: any) => {
      fs.unlink(filePath, () => {});
      reject(err);
    });
  });
}

// ============================================
// 일시적 오류(과부하, 레이트리밋 등) 재시도 헬퍼
// ============================================
function isTransientAIError(error: any): boolean {
  const message = String(error?.message || error || "");
  return /503|overloaded|high demand|unavailable|rate.?limit|429|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|timeout/i.test(message);
}

async function withAIRetry<T>(fn: () => Promise<T>, label: string, retries = 4): Promise<T> {
  const delaysMs = [3000, 8000, 20000, 45000];
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt === retries || !isTransientAIError(error)) throw error;
      const wait = delaysMs[Math.min(attempt, delaysMs.length - 1)];
      console.log(`   ⚠️ ${label} 일시적 오류, ${wait / 1000}초 후 재시도... (${attempt + 1}/${retries})`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw new Error(`${label} 재시도 실패`);
}

// ============================================
// AI 공통 호출 함수 (OpenAI / Gemini)
// ============================================
async function generateWithAI(systemPrompt: string, userPrompt: string): Promise<string> {
  if (AI_PROVIDER === "gemini" && gemini) {
    // Gemini 사용
    const model = gemini.getGenerativeModel({
      model: "gemini-2.5-flash",
      generationConfig: {
        temperature: 0.75,
        maxOutputTokens: 7000,
      }
    });

    // Gemini는 system prompt를 user prompt에 합쳐서 전달
    const combinedPrompt = `[시스템 지시사항]\n${systemPrompt}\n\n[사용자 요청]\n${userPrompt}`;
    const result = await withAIRetry(() => model.generateContent(combinedPrompt), "Gemini 호출");
    return result.response.text();

  } else if (openai) {
    // OpenAI 사용
    const response = await withAIRetry(() => openai.chat.completions.create({
      model: "gpt-5.2",  // GPT-5.2 모델 사용
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.75,
      max_completion_tokens: 7000,
    }), "OpenAI 호출");
    return response.choices[0]?.message?.content || "";

  } else {
    throw new Error("AI Provider가 설정되지 않았습니다. .env 파일을 확인하세요.");
  }
}

// ============================================
// STEP 2: LLM으로 SEO 최적화 글 생성 (긴 버전)
// ============================================
async function step2_generatePost(product: ProductInfo, brandLink: string): Promise<{ title: string; sections: string[]; hashtags: string[] }> {
  console.log("\n📝 STEP 2: SEO 최적화 블로그 글 생성 (확장판)");
  console.log(`   🤖 AI Provider: ${AI_PROVIDER.toUpperCase()}`);
  
  // 사진 개수만큼 캡션 문단을 만들고, 앞뒤로 도입부/마무리를 붙인다.
  // (사진이 아예 없어도 최소 4장 분량은 자연스럽게 쓰도록 하한을 둔다.)
  const photoCount = Math.min(Math.max(product.imagePaths.length, 4), 10);
  // 도입부 + 사진 캡션(photoCount) + 가격/할인 정보 + 구매 전 체크포인트 + 마무리
  const totalSections = photoCount + 4;

  // 인트로 변화를 위한 랜덤 요소
  const intros = [
    "요즘 고민하다가 드디어 질렀어요",
    "궁금해서 바로 주문해봤어요",
    "많이들 추천하셔서 저도 써봤어요",
    "오랫동안 찾던 제품을 드디어 발견했어요",
    "친구 추천으로 구매하게 됐어요"
  ];
  const randomIntro = intros[Math.floor(Math.random() * intros.length)];

  const endings = [
    "만족스러웠어요", "재구매 의사 있어요",
    "가성비 좋은 편이에요", "후회 없는 선택이었어요"
  ];
  const randomEnding = endings[Math.floor(Math.random() * endings.length)];

  const humanStyleSystemPrompt = `너는 네이버 블로그를 10년 넘게 써온 사람이다.

이 글은 "정보 정리형 상세 가이드"가 아니라, 사진을 하나씩 보여주면서
짧게짧게 얘기를 얹는 "사진 위주의 블로그 글"이다. 아래 원칙을 최우선으로 지킨다.

- 소제목, 번호 붙은 제목(01, 02 같은)을 쓰지 않는다. 헤더 없이 문단만 이어진다.
  단, 아래에 따로 지정하는 "가격/할인/배송 정보" 섹션과 "구매 전 체크포인트" 섹션, 이 2개만 예외로
  이모지+짧은 제목을 첫 줄에 쓰고, 체크포인트 섹션에서만 "-"로 시작하는 목록을 써도 된다.
- 표(항목: / 내용:), Q&A 형식의 정리형 포맷은 쓰지 않는다.
- 말투는 성별이 드러나지 않는 담백하고 중성적인 어투로 쓴다. "~더라구요", "~네요~", 문장 끝에 물결표시(~) 반복, "너무너무", "완전", "굿굿", "ㅎㅎ" 같은 애교 섞인 표현은 쓰지 않는다.
- 종결어미는 "~했어요", "~좋아요", "~더라고요", "~습니다"처럼 표준적이고 담백한 형태만 쓴다.
- 이모지는 최소한으로, 문단마다 0~1개만 쓴다. 하트/웃는 얼굴처럼 애교스럽거나 여성적으로 읽히는 이모지(🥰💕😊🙂😍)는 쓰지 않는다. 꼭 필요하면 담백한 이모지(👍✔️📌) 정도만 문장 끝에 사용한다.
- 가격, 할인율, 핵심 특징처럼 정말 중요한 단어나 문구는 별표 2개(**문구**)로 감싸서 강조한다. 단 한 문단에 1번 정도만 쓰고 남발하지 않는다.
- 한 문단(사진 한 장에 붙는 이야기)은 대략 100~200자 사이로 쓰되, 모든 문단을 똑같은 길이로 맞추지 않는다.
  어떤 문단은 짧은 문장 2개로 끝내고, 어떤 문단은 3~4문장으로 조금 더 풀어서 쓰는 식으로 문단마다
  길이와 리듬을 다르게 가져간다. 모든 문단이 정확히 비슷한 분량이면 오히려 기계적으로 보인다.
- 문단 하나를 긴 문장 하나로 쓰지 않는다. 짧은 문장 여러 개로 나눠서 쓰고, 문장마다 마침표로 끝맺는다.
  "~하고", "~해서", "~인데", "~며", "~는데", "~라서"처럼 어미를 계속 이어 붙여서 문장을 과하게
  늘리지 않는다. 문장 하나는 보통 20~50자 정도지만 이것도 매번 똑같이 맞추지 말고 자연스럽게 들쭉날쭉하게.
  예시(금지): "택배를 받고 상자를 열어보니 깔끔한 포장이 먼저 눈에 들어왔고 회색 계열의 차분한 색상이라 어떤 옷차림에도 잘 어울릴 것 같았습니다."
  예시(권장): "택배를 받고 상자를 열어봤어요. 깔끔한 포장이 먼저 눈에 들어왔어요. 회색 계열이라 색이 차분해요."
- AI가 쓴 것처럼 보이지 않으려면 "완벽하게 정돈된 글"보다 "사람이 생각나는 대로 쓴 글"에 가까워야 한다.
  - 모든 문장을 "~요"로만 끝내지 않는다. "~네요", "~거든요", "~더라고요", "~겠더라고요", "~인 듯해요"처럼
    종결어미를 문단마다 다르게 섞는다. 같은 어미가 3문장 연속으로 반복되지 않게 한다.
  - 가끔 "음", "아무튼", "근데", "그래서인지", "사실" 같은 구어체 접속어를 자연스럽게 섞어서 딱딱하지 않게 한다.
  - 완벽하게 논리적인 정보 나열보다, 실제로 물건을 살펴보면서 드는 생각의 흐름대로 적는다. 가끔은
    본론과 살짝 벗어난 아주 짧은 개인적인 코멘트(예: 요즘 날씨, 그날의 기분, 비슷한 걸 써본 적 있는지)를
    한 문단에 한 문장 정도 자연스럽게 곁들여도 된다.
  - 모든 문단을 사진 설명으로만 채우지 않는다. 일부 문단은 사진과 직접 관련 없는 사용자의 생각이나
    맥락으로 시작했다가 자연스럽게 사진 내용으로 이어져도 된다.
- 도입부, 마무리, 가격정보 같은 사진이 없는 문단은 짧게(100자 안팎) 쓴다. 이런 문단이 연달아 길게
  이어지면 글이 한 곳에 몰려 보이니, 특히 마무리 쪽 문단은 더 짧고 담백하게 쓴다.
- 문장은 짧게 끊고, "오늘은", "보면", "쓰다 보니", "고를 때는"처럼 담백한 블로그 말투를 쓴다.
- 실제로 써보지 않은 경험을 단정적으로 지어내지 않는다. "상세페이지를 보니", "구성만 보면"처럼 자연스럽게 쓴다.
- 장점만 나열하지 말고, 문단 한두 곳에는 확인하면 좋은 점이나 아쉬울 수 있는 점을 한 문장 정도 자연스럽게 녹인다.
- "강력 추천", "무조건", "역대급", "놓치지 마세요", "대박", "완전 필수템" 같은 과장 표현은 쓰지 않는다.
- SEO 키워드(상품명, 핵심 키워드)는 제목과 첫 문단, 중간 한두 곳에만 자연스럽게 넣는다.
- 해시태그는 8~12개만 만든다.
- 네이버 블로그에 바로 붙여 넣어도 어색하지 않게 쓴다.`;

  const humanStyleUserPrompt = `아래 상품 정보를 바탕으로, 사진을 순서대로 보여주면서 짧게 얘기하는
네이버 블로그 글을 작성해 주세요. 정보를 목록으로 정리하는 글이 아니라,
사진 한 장 한 장에 짧은 이야기를 붙이는 자연스러운 블로그 글입니다.

상품 정보:
- 상품명: ${product.name}
- 설명: ${product.description || '상품 상세 설명 참고'}
- 특징: ${product.features.join(', ') || '상품 상세 특징 참고'}
- 가격: ${product.price || '가격 정보 참고'}
${product.originalPrice ? `- 원가: ${product.originalPrice}` : ''}
${product.discountRate ? `- 할인율: ${product.discountRate}` : ''}
${product.couponInfo ? `- 쿠폰/혜택: ${product.couponInfo}` : ''}
${product.deliveryInfo ? `- 배송: ${product.deliveryInfo}` : ''}
${product.reviewCount ? `- 리뷰 수: ${product.reviewCount}` : ''}
${product.rating ? `- 평점: ${product.rating}` : ''}

이번 글의 톤:
- 인트로 힌트: "${randomIntro}" (이 문장을 그대로 베끼거나 앞머리에 붙이지 말고, 이 상황을 자연스러운 나만의 문장으로 새로 풀어서 쓴다)
- 마무리 힌트: "${randomEnding}" (역시 그대로 쓰지 말고 자연스럽게 변형한다)

제목 작성 방향:
- 상품 리뷰 글처럼 쓴다. "제습기"처럼 카테고리만 단독으로 쓰지 않는다.
- 상품명 핵심 키워드와 후기/리뷰/구매 전 확인할 점을 함께 넣는다.
  예: "닥터올가 톤업선크림 후기, 구매 전 확인할 점 정리"

금지:
- 실제로 써봤다고 단정하기
- 과장된 광고 문구
- 같은 표현 반복
- "AI", "프롬프트", "제공된 정보" 같은 표현`;

  const structuredSystemPrompt = humanStyleSystemPrompt;

  const structuredUserPrompt = `${humanStyleUserPrompt}

sections 배열은 정확히 ${totalSections}개로 만들어 주세요.
아래 각 섹션은 특별한 표시가 없는 한 대략 100~200자 사이로 씁니다. 단, 모든 문단을 같은 길이로
맞추지 마세요 — 사람이 쓴 글처럼 문단마다 길이가 자연스럽게 들쭉날쭉해야 합니다.

중요 - 섹션 순서: 가격/체크포인트 섹션을 맨 끝에 몰아서 배치하면, 사진 없는 텍스트만 여러 개
연달아 나와서 글이 한 곳에 몰려 보인다. 그래서 사진 캡션 중 마지막 1개를 가격/체크포인트
"뒤"로 보내서, 정보 섹션들이 사진 캡션 사이에 자연스럽게 끼어들도록 한다.

- 1번째: 도입부. 이 상품을 살펴보게 된 상황을 짧게(100자 안팎) 쓴다.
  "오늘은 얼마 전에 ~"처럼 여러 도입 문구를 이어 붙인 틀에 박힌 문장으로 시작하지 않는다.
  매번 다른 방식으로 자연스럽게 시작한다. 예를 들어 "요즘 ~ 찾다가", "얼마 전부터 ~ 고민하다가",
  "며칠 전에 ~", 또는 상황 묘사로 바로 시작하는 것도 좋다. "오늘은"과 "얼마 전에"를 동시에 쓰지 않는다.
- 2번째부터 ${photoCount}번째까지 (${photoCount - 1}개): 사진 캡션 문단. 사진마다 외관, 구성품, 크기감, 디테일, 사용 장면, 색상, 만졌을 때 느낌 중 한두 가지만 짚어서 순서대로 쓴다. 헤더 없이 바로 문장으로 시작한다. 문단 길이는 짧은 것(2문장)과 조금 긴 것(3~4문장)을 섞어서 리듬을 다르게 가져간다.
- ${photoCount + 1}번째: "💸 가격, 할인, 배송 정보" 섹션. 첫 줄에 그대로 이 제목을 쓰고, 빈 줄 다음
  가격/할인율/쿠폰/배송 정보를 짧게(100자 안팎) 정리한다(있는 정보만 사용, 정보가 없으면 판매 페이지에서
  확인하라는 정도로 짧게 쓴다).
- ${photoCount + 2}번째: "✅ 구매 전 체크포인트" 섹션. 첫 줄에 그대로 이 제목을 쓰고, 그 다음 줄부터
  "-"로 시작하는 짧은 확인 문장을 3~4개 나열한다(예: "- 사이즈나 색상 옵션을 확인했나요?").
- ${photoCount + 3}번째: 마지막 사진 캡션 문단. 위 사진 캡션들과 같은 방식으로 쓴다.
- 마지막(${totalSections}번째): 마무리. 짧고(100자 안팎) 담백하게 정리하고, 과장 없이 끝낸다.

가격/할인/체크포인트 섹션을 제외한 나머지 문단(도입부, 사진 캡션, 마무리)에는
번호, 소제목, "-" 목록을 쓰지 않는다.

가독성 규칙:
- 한 문장은 보통 20~50자 정도로 쓰되 이것도 매번 똑같이 맞추지 않는다. 짧은 문장 여러 개로
  나눠서 문단을 만들고, 절대 긴 문장 하나로 문단 전체를 채우지 않는다. 문장마다 마침표로 끝내고
  바로 다음 문장을 시작한다.
- 종결어미("~요", "~네요", "~거든요", "~더라고요" 등)를 문단마다 다양하게 섞어서, 같은 어미가
  기계적으로 반복되지 않게 한다.
- 긴 문장은 반드시 두 문장 이상으로 나눠 쓴다.
- 말투는 중성적으로 담백하게 쓴다. "~더라구요", 문장 끝 물결표시(~), "너무너무"/"완전" 같은 애교 섞인 표현은 쓰지 않는다. "~더라고요", "~했어요", "~좋아요"처럼 표준적인 종결어미만 쓴다.
- 이모지는 문단마다 0~1개만, 그것도 꼭 필요할 때만 문장 끝에 담백하게 넣는다(하트·웃는 얼굴 계열 금지).
- 가격, 할인율, 핵심 특징 같은 중요한 정보는 문단당 1번 정도 **강조 표시**로 감싼다.

중요:
- 광고 고지 문구는 시스템에서 맨 위에 따로 넣으므로 sections에 쓰지 마세요.
- 구매 링크는 시스템에서 맨 아래에 따로 넣으므로 sections에 쓰지 마세요.
- 해시태그는 hashtags 배열에만 넣고 sections 본문에는 쓰지 마세요.

출력은 JSON만 주세요. 줄바꿈은 \\n으로 넣어 주세요.
{
  "title": "SEO를 반영한 자연스러운 제목",
  "sections": ["문단1", "문단2", "..."],
  "hashtags": ["상품명", "상품추천", "가격", "후기"]
}`;

  const text = await generateWithAI(structuredSystemPrompt, structuredUserPrompt);
  const json = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}");
  const generatedSections = Array.isArray(json.sections)
    ? json.sections.filter((section: unknown) => typeof section === "string" && section.trim().length > 20)
    : [];
  // AI 응답이 비었을 때 쓰는 예비 문단. 참고 블로그처럼 헤더/체크리스트 없이
  // 사진 캡션 느낌의 짧은 문단만 이어지도록 구성한다.
  const fallbackIntro = `오늘은 ${product.name} 관련 정보를\n짧게 정리해 볼게요.\n\n사진을 보면서 하나씩 살펴볼게요.`;
  const fallbackCaptionPool = [
    `상세페이지를 보면 외관부터 눈에 들어와요.\n디자인은 **깔끔한 편**이에요.`,
    `구성품은 사진에 나온 것들이 함께 들어있어요.\n따로 챙길 게 많지 않아서 편해요.`,
    `실제로 놓고 보면 크기감이 사진과 비슷해요.\n공간을 크게 차지하지 않는 편이에요.`,
    product.price ? `가격은 **${product.price}** 정도로 확인돼요.\n최종 결제 금액은 한 번 더 확인하는 게 좋아요.` : `가격은 판매 페이지에서 한 번 더 확인하는 게 정확해요.`,
    product.discountRate ? `할인은 **${product.discountRate}** 정도 적용되고 있어요.\n시점에 따라 달라질 수 있어요.` : `옵션이나 색상별로 차이가 있을 수 있어요.`,
    `사용하는 장면을 보면 크게 어렵지 않아 보여요.\n다만 느끼는 정도는 사람마다 다를 수 있어요.`,
    product.deliveryInfo ? `배송은 **${product.deliveryInfo}** 부분도 같이 봐두면 좋아요.` : `배송 조건은 구매 전에 한 번 더 확인해두면 좋아요.`,
    `리뷰나 후기 흐름도 참고하면 고르는 데 도움이 돼요.`,
    `디테일한 부분까지 사진으로 보면 감이 더 잘 와요.`,
    `옵션이나 색상은 취향에 따라 골라볼 만해요.`,
  ];
  const fallbackPriceSection = `💸 가격, 할인, 배송 정보\n\n${product.price ? `가격은 **${product.price}** 정도로 확인돼요.\n` : ''}${product.discountRate ? `할인은 **${product.discountRate}** 정도 적용되고 있어요.\n` : ''}${product.deliveryInfo ? `배송은 ${product.deliveryInfo} 부분도 참고하면 좋아요.\n` : ''}정확한 금액과 혜택은 판매 페이지에서 한 번 더 확인하는 게 좋아요.`;
  const fallbackChecklistSection = `✅ 구매 전 체크포인트\n\n- 가격과 옵션을 확인했나요?\n- 구성품이 필요한 것과 맞는지 봤나요?\n- 배송이나 교환 조건을 확인했나요?\n- 리뷰나 후기 흐름도 참고했나요?`;
  const fallbackClosing = `${product.name}은\n가격이랑 구성을 같이 보면서\n천천히 골라보시면 좋을 것 같아요.`;
  // 정보 섹션(가격/체크포인트)을 맨 끝에 몰아 넣지 않고, 마지막 사진 캡션 앞에 끼워 넣어서
  // 글 뒷부분이 사진 없는 텍스트로만 몰리지 않게 한다.
  const fallbackSections = [
    fallbackIntro,
    ...fallbackCaptionPool.slice(0, photoCount - 1),
    fallbackPriceSection,
    fallbackChecklistSection,
    ...fallbackCaptionPool.slice(photoCount - 1, photoCount),
    fallbackClosing,
  ];
  const contentSections = generatedSections.length > 0 ? generatedSections : fallbackSections;
  const hashtags = Array.isArray(json.hashtags)
    ? json.hashtags.filter((tag: unknown) => typeof tag === "string" && tag.trim()).slice(0, 12)
    : [];
  // 상품명 전체를 해시태그 하나로 붙이면 "#클래파미니제습기원룸화장실욕실드레스룸가정용무소음"처럼
  // 지나치게 긴 태그가 생겨 보기 안 좋으므로, 태그 길이를 제한하고 상품명은 앞 단어 2개만 사용한다.
  const MAX_TAG_LENGTH = 14;
  const cappedHashtags = hashtags
    .map((tag: string) => tag.replace(/\s+/g, ""))
    .filter((tag: string) => tag.length > 0 && tag.length <= MAX_TAG_LENGTH);
  const productWords = product.name.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const fallbackHashtagPool = [
    productWords.slice(0, 2).join(""),
    productWords.length > 2 ? productWords.slice(2, 4).join("") : "",
    "상품리뷰", "상품추천", "가격비교", "후기", "구성", "구매전확인", "가성비", "장단점",
  ].filter((tag) => tag.length >= 2 && tag.length <= MAX_TAG_LENGTH);
  const safeHashtags = cappedHashtags.length > 0
    ? cappedHashtags
    : Array.from(new Set(fallbackHashtagPool)).slice(0, 10);
  
  const cleanLastSection = `구매 링크

자세한 가격과 혜택은 판매 페이지에서 한 번 더 확인해 보세요.
할인율이나 쿠폰은 시점에 따라 달라질 수 있어서,
최종 결제 단계에서 적용 금액을 확인하는 게 좋습니다.

구매 링크: ${brandLink}`;
  const sections = [...contentSections, cleanLastSection];
  
  const totalLength = sections.reduce((sum: number, s: string) => sum + s.length, 0);
  console.log(`   📌 제목: ${json.title}`);
  console.log(`   📝 섹션: ${sections.length}개, 총 ${totalLength}자`);
  console.log(`   🏷️ 해시태그: ${safeHashtags.length}개`);
  console.log(`      ${safeHashtags.slice(0, 8).join(', ')}...`);
  
  const rawTitle = typeof json.title === "string" ? json.title.trim() : "";
  const compactProductName = product.name.replace(/\s+/g, " ").trim();
  const fallbackTitle = `${compactProductName} 후기, 구매 전 확인할 점 정리`;
  const titleLooksTooShort =
    rawTitle.replace(/\s+/g, "").length < 12 ||
    /^[가-힣A-Za-z0-9\s]{2,12}$/.test(rawTitle);
  const safeTitle = !rawTitle || titleLooksTooShort
    ? fallbackTitle.slice(0, 55)
    : rawTitle.slice(0, 60);

  return {
    title: safeTitle,
    sections: sections,
    hashtags: safeHashtags
  };
}

// ============================================
// STEP 3: 블로그 에디터 열기
// ============================================
async function step3_openEditor(page: Page): Promise<void> {
  console.log("\n📄 STEP 3: 블로그 글쓰기 페이지");
  
  await page.goto(`https://blog.naver.com/${NAVER_BLOG_ID}/postwrite`, { timeout: 30000 });
  await page.waitForTimeout(5000);
  
  // 팝업 닫기 (작성 중인 글 있습니다)
  try {
    const cancelBtn = await page.$('.se-popup-button-cancel');
    if (cancelBtn) {
      await cancelBtn.click();
      console.log("   팝업 닫음");
      await page.waitForTimeout(1000);
    }
  } catch {}
  
  console.log("   ✅ 에디터 준비 완료");
}

// ============================================
// STEP 4: 제목 입력
// ============================================
async function step4_inputTitle(page: Page, title: string): Promise<void> {
  console.log("\n✏️ STEP 4: 제목 입력");
  
  // 제목 영역 클릭
  const titleArea = await page.$('.se-documentTitle .se-text-paragraph');
  if (titleArea) {
    await titleArea.click();
    await page.waitForTimeout(300);
  } else {
    // 좌표로 클릭 (제목 위치)
    await page.mouse.click(640, 130);
    await page.waitForTimeout(300);
  }
  
  await page.keyboard.type(title, { delay: 30 });
  console.log(`   ✅ 제목 입력: "${title}"`);
}

// ============================================
// STEP 5: 이미지 1장 업로드 (반복 호출용)
// ============================================
async function uploadOneImage(page: Page, imagePath: string): Promise<boolean> {
  try {
    const imageBtn = await page.$('button[data-name="image"]');
    if (imageBtn) {
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null),
        imageBtn.click()
      ]);
      
      if (fileChooser) {
        await fileChooser.setFiles(imagePath);
        await page.waitForTimeout(2500); // 업로드 완료 대기
        return true;
      }
    }
  } catch (e) {
    console.log(`   ⚠️ 업로드 실패: ${e}`);
  }
  return false;
}

function disclosureText(provider: AffiliateProvider) {
  if (provider === "coupang") {
    return [
      "이 포스팅은 쿠팡 파트너스 활동의 일환으로,",
      "이에 따른 일정액의 수수료를 제공받습니다.",
    ];
  }

  return [
    "이 포스팅은 네이버 쇼핑 제휴 마케팅 활동의 일환으로,",
    "상품 구매 시 소정의 수수료를 제공받습니다.",
  ];
}

async function createDisclosureImage(page: Page, provider: AffiliateProvider): Promise<string> {
  const lines = disclosureText(provider);
  const imagePath = path.join(TEMP_PATH, `disclosure_${provider}_${Date.now()}.png`);
  const disclosurePage = await page.context().newPage();

  await disclosurePage.setViewportSize({ width: 960, height: 540 });
  await disclosurePage.setContent(`
    <!doctype html>
    <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <style>
          * { box-sizing: border-box; }
          body {
            width: 960px;
            height: 540px;
            margin: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            background: #ffffff;
            font-family: "Malgun Gothic", "Apple SD Gothic Neo", Arial, sans-serif;
          }
          .card {
            width: 900px;
            height: 460px;
            border-radius: 44px;
            border: 2px solid #d8c9a7;
            background:
              radial-gradient(circle at 50% 24%, rgba(255, 226, 229, 0.8), transparent 15%),
              linear-gradient(135deg, #fffdf7 0%, #f7f0df 100%);
            position: relative;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            color: #1f1f1f;
          }
          .line { width: 72%; height: 2px; background: #cdbb92; opacity: .75; position: absolute; left: 14%; }
          .line.top { top: 40px; }
          .line.bottom { bottom: 40px; }
          .flowers { position: absolute; top: 76px; font-size: 48px; letter-spacing: 10px; color: #e99ca7; }
          .corner { position: absolute; font-size: 52px; color: #9aa676; opacity: .9; }
          .corner.lt { top: 54px; left: 42px; transform: rotate(-35deg); }
          .corner.rt { top: 54px; right: 42px; transform: rotate(35deg); }
          .corner.lb { bottom: 54px; left: 42px; transform: rotate(-145deg); }
          .corner.rb { bottom: 54px; right: 42px; transform: rotate(145deg); }
          .text {
            margin-top: 42px;
            text-align: center;
            font-size: 34px;
            font-weight: 700;
            line-height: 1.75;
            letter-spacing: -0.2px;
            word-break: keep-all;
          }
          .ornament { margin-top: 28px; color: #b59a65; font-size: 30px; letter-spacing: 10px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="line top"></div>
          <div class="line bottom"></div>
          <div class="corner lt">❧</div>
          <div class="corner rt">❧</div>
          <div class="corner lb">❧</div>
          <div class="corner rb">❧</div>
          <div class="flowers">🌿🌸🌼🌸🌿</div>
          <div class="text">
            <div>${lines[0]}</div>
            <div>${lines[1]}</div>
          </div>
          <div class="ornament">♡ 🛍 ♡</div>
        </div>
      </body>
    </html>
  `);

  await disclosurePage.screenshot({ path: imagePath, type: "png" });
  await disclosurePage.close();
  return imagePath;
}

async function trySetCurrentImageAsRepresentative(page: Page): Promise<void> {
  const representativeButtons = page.locator("button, span, label").filter({ hasText: /대표|대표사진|대표 이미지/ });
  const count = await representativeButtons.count().catch(() => 0);
  for (let i = 0; i < Math.min(count, 8); i++) {
    const target = representativeButtons.nth(i);
    if (!(await target.isVisible().catch(() => false))) continue;
    await target.click({ force: true }).catch(() => {});
    await page.waitForTimeout(300);
    return;
  }
}

// 텍스트 섹션 입력 (줄바꿈 포함)
async function inputTextSection(page: Page, text: string): Promise<void> {
  // \n을 실제 줄바꿈으로 처리
  const lines = text.split('\n');
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    
    if (line.trim() === '') {
      // 빈 줄이면 Enter만
      await page.keyboard.press('Enter');
    } else {
      // 텍스트가 있으면 입력 후 Enter
      await page.keyboard.type(line, { delay: 3 });
      await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(50);
  }
  
  // 섹션 끝에 여백 추가
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
}

// ============================================
// STEP 5+6: 이미지와 본문 번갈아 입력
// ============================================
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInlineHtml(value: string): string {
  return escapeHtml(value).replace(
    /\*\*(.+?)\*\*/g,
    '<strong style="color:#ef1b1b; font-weight:700; font-size:1.12em;">$1</strong>'
  );
}

function splitReadableKoreanLine(value: string, maxLength = 42): string[] {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean || clean.length <= maxLength) return clean ? [clean] : [];
  if (/https?:\/\//.test(clean)) return [clean];

  const chunks: string[] = [];
  let current = "";
  for (const word of clean.split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxLength && current) {
      chunks.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

// 문장이 끝나면(. ! ? …) 다음 줄에서 시작하도록, 글자 수 기준 줄바꿈 대신
// 문장 단위로 나눈다. 한 문장이 길어서 자동으로 두 줄로 보이는 건 괜찮지만,
// 서로 다른 문장 여러 개가 한 줄바꿈 구간에 뒤섞이지 않게 한다.
function splitIntoSentences(value: string): string[] {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (/https?:\/\//.test(clean)) return [clean];

  const matches = clean.match(/[^.!?…]+[.!?…]+(?=\s|$)|[^.!?…]+$/g);
  return (matches || [clean]).map((sentence) => sentence.trim()).filter(Boolean);
}

function paragraphHtml(line: string, options?: { color?: string; fontSize?: number; margin?: string; weight?: number }) {
  const color = options?.color || "#222";
  const fontSize = options?.fontSize || 17;
  // 문장 끝에 마침표가 있는지 여부로 여백을 다르게 주면 글씨 간격이 들쑥날쑥해 보이므로,
  // 마침표 유무와 무관하게 항상 같은 여백을 사용한다. 단락 사이 큰 간격은 빈 줄(높이 30px div)로 처리한다.
  const margin = options?.margin || "0 0 10px";
  const weight = options?.weight || 400;
  return `<p style="font-size:${fontSize}px; color:${color}; font-weight:${weight}; margin:${margin}; line-height:2.25; letter-spacing:0; word-break:keep-all; overflow-wrap:normal;">${formatInlineHtml(line)}</p>`;
}

function buildStyledSectionHtml(text: string): string {
  const lines = text.split('\n').map((line) => line.trim());
  const firstLine = lines.find(Boolean) || "";
  const firstIndex = Math.max(lines.indexOf(firstLine), 0);
  const isDisclosure = firstLine.startsWith("[광고]");
  const isMainHeading = /^(?:\d{1,2}\s|0\d\s|한눈에 보는|구매 전 자주|이런 분|가격 및 혜택|✅|🙋|⚠️|✨|🔍|📌|💧|💸)/.test(firstLine);
  const isFaq = firstLine.includes("자주 묻는 질문");
  const isSummary = firstLine.includes("한눈에 보는") || lines.some((line) => line.startsWith("항목:") || line.startsWith("내용:"));

  const blocks: string[] = [];
  blocks.push('<div style="font-family: Arial, sans-serif; color:#222222; line-height:2.25; margin:76px auto 90px; max-width:760px; text-align:center; word-break:keep-all; overflow-wrap:normal; line-break:strict;">');

  if (isDisclosure) {
    blocks.push(`<p style="font-size:13.5px; color:#8a6d3b; background:#fff7e6; padding:14px 16px; border-left:4px solid #f2b84b; margin:0 auto 64px; line-height:2.05; word-break:keep-all; overflow-wrap:normal;">${escapeHtml(firstLine)}</p>`);
    blocks.push('</div>');
    return blocks.join('');
  }

  // 참고 블로그처럼 헤더 없이 문단만 이어지는 캡션형 문장에서는 첫 줄을 굳이
  // 제목(h3)으로 승격하지 않는다. 실제로 "01 ...", "✅ ..." 같은 헤더 패턴일 때만 제목으로 뺀다.
  if (firstLine && isMainHeading) {
    const headingColor = isFaq || firstLine.includes("확인") ? "#8a4b1f" : "#245b8f";
    blocks.push(`<h3 style="font-size:24px; color:${headingColor}; font-weight:700; margin:64px 0 34px; line-height:1.75; letter-spacing:0; word-break:keep-all; overflow-wrap:normal;">${formatInlineHtml(firstLine)}</h3>`);
  }

  if (isSummary) {
    blocks.push('<div style="border-top:1px solid #d9e6f2; border-bottom:1px solid #d9e6f2; padding:34px 8px; margin:40px auto 64px; max-width:680px; word-break:keep-all; overflow-wrap:normal;">');
  }

  const remainingLines = isMainHeading ? lines.slice(firstIndex + 1) : lines.slice(firstIndex);
  let pendingItem = "";
  // 문단(사진 캡션) 맨 앞부분을 굵게 표시해서, 헤더 없이도 시선을 끄는 시작 문장이 되도록 한다.
  let isFirstBodyLine = true;
  for (const line of remainingLines) {
    if (!line) {
      blocks.push('<div style="height:30px;"></div>');
      continue;
    }

    if (line.startsWith("항목:")) {
      pendingItem = line.replace(/^항목:\s*/, "");
      continue;
    }

    if (line.startsWith("내용:")) {
      const content = line.replace(/^내용:\s*/, "");
      blocks.push(`<p style="font-size:16.5px; margin:20px 0 28px; color:#222; line-height:2.25; word-break:keep-all; overflow-wrap:normal;"><strong style="color:#245b8f;">${escapeHtml(pendingItem || "체크")}</strong><br>${splitReadableKoreanLine(content, 42).map(formatInlineHtml).join("<br>")}</p>`);
      pendingItem = "";
      continue;
    }

    if (/^(질문|Q)[:：]/.test(line)) {
      blocks.push(paragraphHtml(line, { color: "#245b8f", fontSize: 17, margin: "34px 0 18px", weight: 700 }));
      continue;
    }

    if (/^(답변|A)[:：]/.test(line)) {
      for (const readableLine of splitReadableKoreanLine(line, 42)) {
        blocks.push(paragraphHtml(readableLine, { color: "#444", fontSize: 16.5, margin: "0 0 22px" }));
      }
      continue;
    }

    if (line.startsWith("-")) {
      for (const readableLine of splitReadableKoreanLine(line.replace(/^-\s*/, ""), 44)) {
        blocks.push(`<p style="font-size:16.5px; color:#222; margin:0 0 20px; line-height:2.2; letter-spacing:0; word-break:keep-all; overflow-wrap:normal;"><span style="color:#2eb872; font-weight:700;">✅</span> ${formatInlineHtml(readableLine)}</p>`);
      }
      continue;
    }

    for (const sentence of splitIntoSentences(line)) {
      blocks.push(paragraphHtml(sentence, isFirstBodyLine ? { weight: 700 } : undefined));
      isFirstBodyLine = false;
    }
  }

  if (isSummary) {
    blocks.push('</div>');
  }

  blocks.push('</div>');
  return blocks.join('');
}

async function pasteStyledSection(page: Page, text: string): Promise<boolean> {
  const html = buildStyledSectionHtml(text);

  try {
    await page.evaluate(async (htmlContent) => {
      const browserWindow = globalThis as any;
      const item = new browserWindow.ClipboardItem({
        "text/html": new Blob([htmlContent], { type: "text/html" }),
        "text/plain": new Blob([htmlContent.replace(/<[^>]+>/g, "\n")], { type: "text/plain" }),
      });
      await browserWindow.navigator.clipboard.write([item]);
    }, html);

    await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+V");
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    return true;
  } catch (error) {
    console.log(`   스타일 붙여넣기 실패, 일반 텍스트로 입력합니다: ${error}`);
    return false;
  }
}

async function focusEditorBody(page: Page): Promise<void> {
  const selectors = [
    ".se-main-container .se-text-paragraph",
    ".se-component-content .se-text-paragraph",
    ".se-section-text .se-text-paragraph",
    ".se-text-paragraph",
    "[contenteditable='true']",
  ];

  for (const selector of selectors) {
    const targets = await page.$$(selector);
    for (const target of targets.reverse()) {
      const box = await target.boundingBox().catch(() => null);
      if (!box || box.width < 20 || box.height < 10) continue;
      await target.click({ force: true }).catch(() => {});
      await page.waitForTimeout(150);
      return;
    }
  }

  await page.mouse.click(640, 360);
  await page.waitForTimeout(150);
}

async function pastePlainTextSection(page: Page, text: string): Promise<boolean> {
  try {
    await page.evaluate(async (plainText) => {
      const browserWindow = globalThis as any;
      await browserWindow.navigator.clipboard.writeText(plainText);
    }, text);
    await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+V");
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    return true;
  } catch {
    return false;
  }
}

function splitPurchaseSection(section: string): { intro: string; url: string } {
  const url = section.match(/https?:\/\/\S+/)?.[0] || "";
  const intro = section
    .replace(/구매\s*링크\s*:\s*https?:\/\/\S+/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .trim();

  return { intro, url };
}

async function pastePurchaseSection(page: Page, section: string): Promise<void> {
  const { intro, url } = splitPurchaseSection(section);

  if (intro) {
    const styled = await pasteStyledSection(page, intro);
    if (!styled) {
      const pasted = await pastePlainTextSection(page, intro);
      if (!pasted) await inputTextSection(page, intro);
    }
  }

  if (url) {
    await focusEditorBody(page);
    await page.keyboard.press("Enter");

    let clipboardOk = true;
    try {
      await page.evaluate(async (plainText) => {
        const browserWindow = globalThis as any;
        await browserWindow.navigator.clipboard.writeText(plainText);
      }, url);
    } catch {
      clipboardOk = false;
    }

    if (clipboardOk) {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+V");
    } else {
      await page.keyboard.type(url, { delay: 0 });
    }

    // 네이버 에디터가 URL을 링크 카드로 변환할 시간을 충분히 준 뒤 Enter를 눌러야
    // 변환 도중에 끊겨서 링크가 잘리는 문제가 생기지 않습니다.
    await page.waitForTimeout(4000);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
  }
}

async function step5and6_uploadAndWrite(page: Page, imagePaths: string[], sections: string[], hashtags: string[], affiliateProvider: AffiliateProvider): Promise<void> {
  console.log("\n📝 STEP 5+6: 이미지 + 본문 번갈아 입력");
  
  const purchaseSectionIndex = sections.findIndex((section) => section.trim().startsWith("구매 링크"));
  const purchaseSection = purchaseSectionIndex >= 0 ? sections[purchaseSectionIndex] : "";
  const bodySections = purchaseSectionIndex >= 0
    ? sections.filter((_, index) => index !== purchaseSectionIndex)
    : sections;

  await focusEditorBody(page);

  const disclosureImagePath = await createDisclosureImage(page, affiliateProvider);
  console.log(`   📌 ${affiliateProvider === "coupang" ? "쿠팡" : "네이버"} 고지 이미지 업로드...`);
  const disclosureUploaded = await uploadOneImage(page, disclosureImagePath);
  try { fs.unlinkSync(disclosureImagePath); } catch {}
  if (disclosureUploaded) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await focusEditorBody(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  }
  
  // 이미지 개수가 섹션 개수보다 적을 때 앞쪽 섹션에만 몰아서 붙이면, 뒤쪽 섹션들이
  // 사진 없이 텍스트만 길게 이어지는 "글만 있는 덩어리"가 생긴다. 이미지를 사진 캡션
  // 섹션에만 고르게 분산 배치한다. 도입부/마무리, 그리고 "💸 가격정보"·"✅ 체크포인트"
  // 처럼 별도로 강조하는 안내 섹션에는 이미지를 붙이지 않는다.
  const infoSectionPattern = /^(?:💸|✅)/;
  const captionIndices = bodySections
    .map((_, index) => index)
    .filter((index) => index !== 0 && index !== bodySections.length - 1 && !infoSectionPattern.test(bodySections[index].trim()));

  const totalImages = Math.min(imagePaths.length, captionIndices.length);
  const usableImagePaths = imagePaths.slice(0, totalImages);
  const imageIndexBySection = new Map<number, number>();
  for (let k = 0; k < totalImages; k++) {
    const pos = Math.min(
      captionIndices.length - 1,
      Math.floor(((k + 0.5) * captionIndices.length) / totalImages)
    );
    const sectionIndex = captionIndices[pos];
    if (!imageIndexBySection.has(sectionIndex)) {
      imageIndexBySection.set(sectionIndex, k);
    }
  }
  const maxLoop = bodySections.length;
  let uploadedCount = 0;

  for (let i = 0; i < maxLoop; i++) {
    // 이미지 업로드 (이 섹션 차례에 배치되도록 분산된 이미지가 있는 경우만)
    if (imageIndexBySection.has(i)) {
      const imageIndex = imageIndexBySection.get(i)!;
      console.log(`   [${i + 1}] 🖼️ 이미지 업로드...`);
      const success = await uploadOneImage(page, usableImagePaths[imageIndex]);
      if (success) {
        uploadedCount++;
        if (imageIndex === 0) await trySetCurrentImageAsRepresentative(page);
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      await focusEditorBody(page);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
    }

    console.log(`   [${i + 1}] ✏️ 텍스트 입력 (${bodySections[i].length}자)`);
    await focusEditorBody(page);
    const styled = await pasteStyledSection(page, bodySections[i]);
    if (!styled) {
      const pasted = await pastePlainTextSection(page, bodySections[i]);
      if (!pasted) {
        await inputTextSection(page, bodySections[i]);
      }
    }
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
  }

  if (purchaseSection) {
    console.log(`   🔗 구매 링크 입력 (${purchaseSection.length}자)`);
    await focusEditorBody(page);
    await pastePurchaseSection(page, purchaseSection);
    await page.waitForTimeout(300);
  }
  
  // 해시태그 (맨 마지막)
  await focusEditorBody(page);
  await page.keyboard.press('Enter');
  const cleanHashtags = hashtags
    .map((t: string) => t.replace(/\s+/g, ''))
    .filter((t: string) => t.length > 0);

  if (cleanHashtags.length > 0) {
    // CSS(word-break/white-space)는 네이버 에디터가 붙여넣기 시 자체 마크업으로
    // 치환하면서 전부 지워버려서 소용이 없었다. 대신 눈에 보이지 않는 WORD JOINER(U+2060)를
    // "#"와 태그 글자 사이사이에 심어서, 브라우저가 태그 중간에서는 절대 줄바꿈하지 못하고
    // 태그 사이 공백에서만 줄바꿈하도록 만든다. 이 문자는 순수 텍스트라 새니타이징으로도 안 지워진다.
    const WORD_JOINER = "⁠";
    const hashtagText = cleanHashtags
      .map((tag) => `#${WORD_JOINER}${tag.split("").join(WORD_JOINER)}`)
      .join(' ');

    let clipboardOk = true;
    try {
      await page.evaluate(async (plainText) => {
        const browserWindow = globalThis as any;
        await browserWindow.navigator.clipboard.writeText(plainText);
      }, hashtagText);
    } catch {
      clipboardOk = false;
    }

    if (clipboardOk) {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+V");
    } else {
      await page.keyboard.type(hashtagText, { delay: 10 });
    }

    await page.waitForTimeout(1500);
  }

  console.log(`\n   ✅ 총 이미지 ${uploadedCount}개 업로드`);
  console.log(`   ✅ 총 본문 섹션 ${bodySections.length}개 입력`);
  console.log(`   ✅ 구매 링크 ${purchaseSection ? "입력" : "없음"}`);
  console.log(`   ✅ 해시태그 ${hashtags.length}개`);
}

// ============================================
// STEP 7: 네이버 임시저장
// ============================================
async function step7_saveDraft(page: Page): Promise<boolean> {
  console.log("\n💾 STEP 7: 네이버 임시저장");

  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }

  const closeSelectors = [
    '.help_layer button[class*="close"]',
    '.tooltip button[class*="close"]',
    '.guide_layer button[class*="close"]',
    '[class*="close_btn"]',
    '[class*="closeBtn"]',
    'button[aria-label="닫기"]',
    '.se-help-panel-close-button',
  ];

  for (const selector of closeSelectors) {
    const closeBtn = await page.$(selector);
    if (closeBtn) {
      await closeBtn.click().catch(() => {});
      await page.waitForTimeout(300);
    }
  }

  await page.evaluate(`window.scrollTo(0, 0)`);
  await page.waitForTimeout(800);

  const draftSelectors = [
    'button[class*="save"]',
    'button[class*="temp"]',
    'button[class*="draft"]',
    'a[class*="save"]',
    'a[class*="temp"]',
    'a[class*="draft"]',
  ];

  for (const selector of draftSelectors) {
    const targets = await page.$$(selector);
    for (const target of targets) {
      const text = ((await target.textContent().catch(() => "")) || "").trim();
      const visible = await target.isVisible().catch(() => false);
      if (!visible) continue;
      if (text.includes("임시저장 글")) continue;
      if (text && !/임시|저장|draft|save/i.test(text)) continue;
      await target.click({ force: true }).catch(() => {});
      await page.waitForTimeout(2500);
      console.log(`   임시저장 버튼 클릭: ${text || selector}`);
      return true;
    }
  }

  const clickable = await page.$$("button, a, [role='button']");
  for (const target of clickable) {
    const text = ((await target.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (text.includes("임시저장 글")) continue;
    if (!/임시저장|저장/.test(text)) continue;
    const visible = await target.isVisible().catch(() => false);
    if (!visible) continue;
    await target.click({ force: true }).catch(() => {});
    await page.waitForTimeout(2500);
    console.log(`   임시저장 버튼 클릭: ${text}`);
    return true;
  }

  console.log("   임시저장 버튼을 찾지 못했습니다. 자동 저장 대기 후 현재 편집 URL을 저장합니다.");
  await page.waitForTimeout(5000);
  return true;
}
// ============================================
// 메인 실행
// ============================================
async function main() {
  const linkId = process.argv[2];
  
  if (!linkId) {
    console.error("사용법: npx ts-node scripts/simple-agent.ts <linkId>");
    process.exit(1);
  }
  
  console.log("=".repeat(50));
  console.log("🤖 심플 에이전트 시작");
  console.log("=".repeat(50));
  
  // 세션 확인
  if (!fs.existsSync(SESSION_FILE)) {
    console.error("❌ 네이버 로그인 세션이 없습니다. npm run login 실행하세요.");
    process.exit(1);
  }
  
  // DB에서 링크 조회
  const link = await prisma.brandLink.findUnique({ where: { id: linkId } });
  if (!link) {
    console.error("❌ 링크를 찾을 수 없습니다.");
    process.exit(1);
  }
  
  console.log(`\n📎 URL: ${link.url}`);
  
  // 브라우저 시작 (봇 감지 우회 설정)
  const browser = await chromium.launch({
    headless: false,
    slowMo: 80,  // 더 자연스러운 속도
    args: [
      '--disable-blink-features=AutomationControlled',
      '--disable-features=IsolateOrigins,site-per-process',
    ],
  });
  
  const context = await browser.newContext({
    storageState: SESSION_FILE,
    viewport: { width: 1280, height: 900 },
    locale: "ko-KR",
    permissions: ["clipboard-read", "clipboard-write"],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  
  const page = await context.newPage();
  
  // 봇 감지 우회 스크립트 (문자열로 전달)
  await page.addInitScript(`
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    Object.defineProperty(navigator, 'languages', { get: () => ['ko-KR', 'ko', 'en-US', 'en'] });
  `);
  
  try {
    // STEP 1: 상품 정보 + 이미지 수집
    const product = await step1_getProductInfo(page, link.url);
    
    console.log("\n" + "-".repeat(40));
    console.log(`📦 상품: ${product.name}`);
    console.log(`💰 가격: ${product.price}`);
    console.log(`🖼️ 이미지: ${product.imagePaths.length}개`);
    console.log("-".repeat(40));
    
    // STEP 2: SEO 최적화 글 생성
    const post = await step2_generatePost(product, link.url);
    
    // STEP 3: 에디터 열기
    await step3_openEditor(page);
    
    // STEP 4: 제목 입력
    await step4_inputTitle(page, post.title);
    
    // STEP 5+6: 이미지와 본문 번갈아 입력
    await step5and6_uploadAndWrite(page, product.imagePaths, post.sections, post.hashtags, getAffiliateProvider(link.url));
    
    // STEP 7: 네이버 임시저장
    const draftSaved = await step7_saveDraft(page);

    await page.waitForTimeout(3000);
    const draftUrl = page.url();

    if (draftSaved) {
      console.log("\n" + "=".repeat(50));
      console.log("💾 임시저장 완료!");
      console.log(`📄 편집 URL: ${draftUrl}`);
      console.log(`📦 상품: ${product.name}`);
      console.log(`🖼️ 이미지: ${product.imagePaths.length}개`);
      console.log(`📝 섹션: ${post.sections.length}개`);
      console.log("=".repeat(50));

      await prisma.brandLink.update({
        where: { id: linkId },
        data: {
          status: "DRAFT",
          productName: product.name,
          scheduledAt: null,
          scheduleMode: null,
          publishedAt: null,
          postUrl: draftUrl,
          errorMessage: null,
        }
      });
    }
    
    // 임시 파일 정리
    for (const imgPath of product.imagePaths) {
      try { fs.unlinkSync(imgPath); } catch {}
    }
    
    console.log("\n작업이 끝나 브라우저를 닫습니다. 다음 상품 글 작성을 시작할 수 있습니다.");
    await page.waitForTimeout(2000);
    await browser.close();
    
  } catch (error: any) {
    console.error("\n❌ 오류:", error.message);
    
    await prisma.brandLink.update({
      where: { id: linkId },
      data: { status: "FAILED", errorMessage: error.message }
    });
  } finally {
    await prisma.$disconnect();
  }
}

main();







