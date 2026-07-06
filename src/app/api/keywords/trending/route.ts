import { NextResponse } from "next/server";

type KeywordCandidate = {
  keyword: string;
  category: string;
};

type DatalabResult = {
  title: string;
  data?: Array<{ ratio?: number }>;
};

const keywordCandidates: KeywordCandidate[] = [
  { keyword: "제습기", category: "50000003" },
  { keyword: "써큘레이터", category: "50000003" },
  { keyword: "냉감패드", category: "50000004" },
  { keyword: "보냉백", category: "50000008" },
  { keyword: "선크림", category: "50000002" },
  { keyword: "모기퇴치기", category: "50000008" },
  { keyword: "러닝화", category: "50000007" },
  { keyword: "운동화", category: "50000007" },
  { keyword: "모자", category: "50000001" },
  { keyword: "로봇청소기", category: "50000003" },
  { keyword: "세탁조 클리너", category: "50000008" },
  { keyword: "풋샴푸", category: "50000002" },
  { keyword: "나이아신아마이드", category: "50000002" },
  { keyword: "미백크림", category: "50000002" },
];

function dateDaysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

function chunk<T>(items: T[], size: number) {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function scoreResult(result: DatalabResult) {
  return (result.data || []).reduce((sum, item) => sum + Number(item.ratio || 0), 0);
}

async function fetchKeywordScores(category: string, candidates: KeywordCandidate[]) {
  const clientId = process.env.NAVER_DATALAB_CLIENT_ID;
  const clientSecret = process.env.NAVER_DATALAB_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("NAVER_DATALAB_CLIENT_ID 또는 NAVER_DATALAB_CLIENT_SECRET이 없습니다.");

  const scores = new Map<string, number>();

  for (const group of chunk(candidates, 5)) {
    const response = await fetch("https://openapi.naver.com/v1/datalab/shopping/category/keywords", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Naver-Client-Id": clientId,
        "X-Naver-Client-Secret": clientSecret,
      },
      body: JSON.stringify({
        startDate: dateDaysAgo(30),
        endDate: dateDaysAgo(1),
        timeUnit: "date",
        category,
        keyword: group.map((item) => ({ name: item.keyword, param: [item.keyword] })),
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`데이터랩 API 오류: ${response.status} ${text}`);
    }

    const json = await response.json();
    const results: DatalabResult[] = Array.isArray(json.results) ? json.results : [];
    for (const result of results) scores.set(result.title, Math.max(scores.get(result.title) || 0, scoreResult(result)));
  }

  return scores;
}

async function fetchDatalabKeywords() {
  const grouped = new Map<string, KeywordCandidate[]>();
  for (const candidate of keywordCandidates) {
    grouped.set(candidate.category, [...(grouped.get(candidate.category) || []), candidate]);
  }

  const scores = new Map<string, number>();
  for (const [category, candidates] of grouped) {
    const categoryScores = await fetchKeywordScores(category, candidates);
    for (const [keyword, score] of categoryScores) scores.set(keyword, Math.max(scores.get(keyword) || 0, score));
  }

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([keyword]) => keyword)
    .slice(0, 20);
}

export async function GET() {
  try {
    const keywords = await fetchDatalabKeywords();
    return NextResponse.json({
      success: true,
      data: {
        source: "naver-datalab-shopping",
        keywords,
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
