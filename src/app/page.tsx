"use client";

import { useCallback, useEffect, useState } from "react";
import SessionStatus from "@/components/SessionStatus";

interface BrandLink {
  id: string;
  url: string;
  productName: string | null;
  productPrice: string | null;
  storeName: string | null;
  status: string;
  scheduledAt: string | null;
  publishedAt: string | null;
  postUrl: string | null;
  errorMessage: string | null;
  memo: string | null;
  createdAt: string;
}

interface SearchResult {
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
}

interface Profile {
  key: string;
  name: string;
  naverBlogId: string;
  shoppingConnectLinksUrl: string;
  sessionFile: string;
}

export default function Dashboard() {
  const [links, setLinks] = useState<BrandLink[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileKey, setActiveProfileKey] = useState("main");
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [newUrl, setNewUrl] = useState("");
  const [newMemo, setNewMemo] = useState("");
  const [adding, setAdding] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);


  const [selectedLinkIds, setSelectedLinkIds] = useState<string[]>([]);
  const [bulkPublishing, setBulkPublishing] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [keywordSuggestions, setKeywordSuggestions] = useState<string[]>([
    "제습기",
    "써큘레이터",
    "냉감패드",
    "보냉백",
    "선크림",
    "모기퇴치기",
    "러닝화",
    "운동화",
    "모자",
    "로봇청소기",
    "세탁조 클리너",
    "풋샴푸",
    "나이아신아마이드",
    "미백크림",
  ]);

  const fetchProfiles = useCallback(async () => {
    const res = await fetch("/api/profiles");
    const data = await res.json();
    if (data.success) {
      setProfiles(data.data.profiles);
      setActiveProfileKey(data.data.activeProfileKey);
      setEditingProfile(data.data.activeProfile);
    }
  }, []);

  const fetchLinks = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/brandlinks");
      const data = await res.json();
      if (data.success) setLinks(data.data);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchKeywordSuggestions = useCallback(async () => {
    const res = await fetch("/api/keywords/trending");
    const data = await res.json();
    if (data.success && Array.isArray(data.data?.keywords)) {
      setKeywordSuggestions(data.data.keywords);
    }
  }, []);

  useEffect(() => {
    fetchProfiles();
    fetchLinks();
    fetchKeywordSuggestions();

  }, [fetchProfiles, fetchLinks, fetchKeywordSuggestions]);

  const handleProfileChange = async (key: string) => {
    const res = await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set-active", key }),
    });
    const data = await res.json();
    if (!data.success) return alert(data.error);

    setActiveProfileKey(key);
    setEditingProfile(data.data);
    setSearchResults([]);

    setSelectedLinkIds([]);
    await fetchProfiles();
    await fetchLinks();
  };

  const handleSaveProfile = async () => {
    if (!editingProfile) return;
    const res = await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", profile: editingProfile }),
    });
    const data = await res.json();
    if (data.success) {
      alert("프로필이 저장되었습니다.");
      await fetchProfiles();
    } else {
      alert(data.error);
    }
  };

  const addLink = async (payload: {
    url: string;
    memo?: string;
    productName?: string;
    productPrice?: string;
    storeName?: string;
    profileKey?: string;
  }) => {
    const res = await fetch("/api/brandlinks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, profileKey: activeProfileKey }),
    });
    return res.json();
  };

  const handleAddLink = async () => {
    if (!newUrl.trim()) return alert("브랜드커넥트 URL을 입력해 주세요.");
    try {
      setAdding(true);
      const data = await addLink({ url: newUrl.trim(), memo: newMemo.trim() });
      if (!data.success) return alert(data.error);
      setNewUrl("");
      setNewMemo("");
      await fetchLinks();
    } finally {
      setAdding(false);
    }
  };

  const handleSearch = async () => {
    if (!keyword.trim()) return alert("검색할 상품명을 입력해 주세요.");
    try {
      setSearching(true);
      const res = await fetch("/api/shopping-connect/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword: keyword.trim(), profileKey: activeProfileKey }),
      });
      const data = await res.json();
      if (data.success) setSearchResults(data.data);
      else alert(data.error);
    } finally {
      setSearching(false);
    }
  };

  const handleAddSearchResult = async (item: SearchResult) => {
    try {
      setAdding(true);
      let url = item.url;

      if (!url && item.productId) {
        const issueRes = await fetch("/api/shopping-connect/issue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productId: item.productId, profileKey: activeProfileKey }),
        });
        const issueData = await issueRes.json();
        if (!issueData.success) return alert(issueData.error);
        url = issueData.data.url;
      }

      if (!url) return alert("발급 링크를 가져오지 못했습니다.");

      const data = await addLink({
        url,
        productName: item.productName,
        productPrice: item.price,
        storeName: item.storeName,
        memo: `${item.commission ? `수수료 ${item.commission}` : ""}${item.expectedProfit ? ` / 예상 ${item.expectedProfit}` : ""}`.trim(),
      });
      if (!data.success) return alert(data.error);
      await fetchLinks();
    } finally {
      setAdding(false);
    }
  };

  const handleDeleteLink = async (id: string) => {
    if (!confirm("정말 삭제하시겠습니까?")) return;
    const res = await fetch(`/api/brandlinks/${id}`, { method: "DELETE" });
    if (res.ok) fetchLinks();
  };

  const handlePublish = async (id: string) => {
    if (!confirm("네이버에 임시저장 글을 만들까요?")) return;
    try {
      setPublishingId(id);
      const res = await fetch(`/api/brandlinks/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!data.success) {
        setPublishingId(null);
        return alert(data.error);
      }
      alert(data.message || "임시저장을 시작했습니다.");
      await fetchLinks();
    } finally {
      setPublishingId(null);
    }
  };

  const handleBulkPublish = async () => {
    const selectedLinks = links.filter(
      (link) =>
        selectedLinkIds.includes(link.id) &&
        (link.status === "READY" || link.status === "FAILED" || link.status === "SCHEDULED")
    );
    if (selectedLinks.length === 0) return alert("체크된 대기 항목이 없습니다.");

    const jobs = selectedLinks.map((link) => ({ id: link.id }));
    if (!confirm(`${jobs.length}개 글을 차례로 작성해서 네이버 임시저장할까요?`)) return;

    try {
      setBulkPublishing(true);
      const res = await fetch("/api/brandlinks/bulk-publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobs }),
      });
      const data = await res.json();
      if (!data.success) return alert(data.error);
      alert(data.message || `${jobs.length}개 항목을 순차 임시저장합니다.`);
      setSelectedLinkIds([]);
      await fetchLinks();
    } finally {
      setBulkPublishing(false);
    }
  };
  const selectableLinks = links.filter((link) => link.status === "READY" || link.status === "FAILED" || link.status === "SCHEDULED");
  const allSelectableChecked = selectableLinks.length > 0 && selectableLinks.every((link) => selectedLinkIds.includes(link.id));

  const toggleLinkSelection = (id: string, checked: boolean) => {
    setSelectedLinkIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((linkId) => linkId !== id)));
  };

  const toggleAllSelection = (checked: boolean) => {
    setSelectedLinkIds(checked ? selectableLinks.map((link) => link.id) : []);
  };
  const stats = {
    total: links.length,
    ready: links.filter((link) => link.status === "READY" || link.status === "SCHEDULED").length,
    draft: links.filter((link) => link.status === "DRAFT").length,
    published: links.filter((link) => link.status === "PUBLISHED").length,
    failed: links.filter((link) => link.status === "FAILED").length,
  };

  const statusColor = (status: string) =>
    ({
      READY: "bg-blue-100 text-blue-800",
      DRAFT: "bg-violet-100 text-violet-800",
      PUBLISHING: "bg-yellow-100 text-yellow-800",
      PUBLISHED: "bg-green-100 text-green-800",
      FAILED: "bg-red-100 text-red-800",
    })[status] || "bg-gray-100 text-gray-800";

  const statusText = (status: string) =>
    ({ READY: "대기", DRAFT: "임시저장", PUBLISHING: "작성중", PUBLISHED: "완료", FAILED: "실패", SCHEDULED: "대기" })[status] ||
    status;

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">네이버 블로그 자동화</h1>
            <p className="text-sm text-slate-500">프로필별 쇼핑커넥트 링크 관리와 네이버 임시저장</p>
          </div>
          <button onClick={fetchLinks} className="rounded border border-slate-300 px-3 py-2 text-sm text-slate-700">
            새로고침
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-5 py-6">
        <section className="rounded border border-slate-200 bg-white p-4">
          <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="font-semibold text-slate-900">작업 프로필</h2>
              <p className="text-sm text-slate-500">네이버 계정, 블로그 ID, 쇼핑커넥트 URL, 로그인 세션을 따로 관리합니다.</p>
            </div>
            <select
              value={activeProfileKey}
              onChange={(event) => handleProfileChange(event.target.value)}
              className="rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            >
              {profiles.map((profile) => (
                <option key={profile.key} value={profile.key}>
                  {profile.name} ({profile.key})
                </option>
              ))}
            </select>
          </div>

          {editingProfile && (
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1 block text-slate-600">표시 이름</span>
                <input
                  value={editingProfile.name}
                  onChange={(event) => setEditingProfile({ ...editingProfile, name: event.target.value })}
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-slate-600">네이버 블로그 ID</span>
                <input
                  value={editingProfile.naverBlogId}
                  onChange={(event) => setEditingProfile({ ...editingProfile, naverBlogId: event.target.value })}
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <label className="block text-sm md:col-span-2">
                <span className="mb-1 block text-slate-600">쇼핑커넥트 발급 링크 관리 URL</span>
                <input
                  value={editingProfile.shoppingConnectLinksUrl}
                  onChange={(event) =>
                    setEditingProfile({ ...editingProfile, shoppingConnectLinksUrl: event.target.value })
                  }
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <div className="flex flex-col gap-2 md:col-span-2 md:flex-row md:items-center md:justify-between">
                <code className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-600">
                  로그인: npm run login -- {editingProfile.key}
                </code>
                <button onClick={handleSaveProfile} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white">
                  프로필 저장
                </button>
              </div>
            </div>
          )}
        </section>

        <SessionStatus key={activeProfileKey} />

        <div className="grid gap-3 md:grid-cols-5">
          {[
            ["전체", stats.total],
            ["대기", stats.ready],
            ["임시저장", stats.draft],
            ["완료", stats.published],
            ["실패", stats.failed],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded border border-slate-200 bg-white p-4 text-center">
              <div className="text-2xl font-bold text-slate-800">{value}</div>
              <div className="mt-1 text-sm text-slate-500">{label}</div>
            </div>
          ))}
        </div>

        <section className="rounded border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-semibold text-slate-900">키워드로 발급 링크 찾기</h2>
          <div className="flex flex-col gap-2 md:flex-row">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && handleSearch()}
              placeholder="예: 풋샴푸, 세탁조 클리너, 나이아신아마이드"
              className="flex-1 rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button onClick={handleSearch} disabled={searching} className="rounded bg-slate-900 px-5 py-2 text-sm font-medium text-white">
              {searching ? "검색 중..." : "검색"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {keywordSuggestions.map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => setKeyword(suggestion)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                {suggestion}
              </button>
            ))}
          </div>

          {searchResults.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2">상품</th>
                    <th className="px-3 py-2">스토어</th>
                    <th className="px-3 py-2">가격</th>
                    <th className="px-3 py-2">수수료</th>
                    <th className="px-3 py-2">상태</th>
                    <th className="px-3 py-2">발급</th>
                    <th className="px-3 py-2 text-center">선택</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {searchResults.map((item, index) => (
                    <tr key={item.productId || item.url || `${item.productName}-${index}`} className="hover:bg-slate-50">
                      <td className="max-w-md px-3 py-2 font-medium text-slate-800">{item.productName}</td>
                      <td className="px-3 py-2 text-slate-600">{item.storeName}</td>
                      <td className="px-3 py-2 text-slate-600">{item.price}</td>
                      <td className="px-3 py-2 text-slate-600">{item.commission}</td>
                      <td className="px-3 py-2 text-slate-600">{item.status}</td>
                      <td className="px-3 py-2 text-slate-600">{item.issued ? "발급됨" : "미발급"}</td>
                      <td className="px-3 py-2 text-center">
                        <button onClick={() => handleAddSearchResult(item)} className="rounded bg-blue-600 px-3 py-1 text-white">
                          {item.issued ? "추가" : "발급 후 추가"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-semibold text-slate-900">링크 직접 추가</h2>
          <div className="flex flex-col gap-2 md:flex-row">
            <input
              value={newUrl}
              onChange={(event) => setNewUrl(event.target.value)}
              placeholder="https://naver.me/xxx"
              className="flex-1 rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              value={newMemo}
              onChange={(event) => setNewMemo(event.target.value)}
              placeholder="메모"
              className="rounded border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500 md:w-56"
            />
            <button onClick={handleAddLink} disabled={adding} className="rounded bg-blue-600 px-5 py-2 text-sm font-medium text-white">
              추가
            </button>
          </div>
        </section>

        <div className="flex items-center justify-between rounded border border-slate-200 bg-white p-4">
          <div>
            <h2 className="font-semibold text-slate-900">선택 링크 일괄 임시저장</h2>
            <p className="mt-1 text-sm text-slate-500">체크한 링크를 순서대로 글 작성하고 네이버 임시저장합니다. 선택: {selectedLinkIds.length}개</p>
          </div>
          <button
            onClick={handleBulkPublish}
            disabled={bulkPublishing}
            className="whitespace-nowrap rounded bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {bulkPublishing ? "임시저장 진행 시작 중..." : "선택 링크 임시저장"}
          </button>
        </div>

        <section className="overflow-hidden rounded border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-[980px] w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="w-12 px-4 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={allSelectableChecked}
                      onChange={(event) => toggleAllSelection(event.target.checked)}
                      aria-label="전체 선택"
                    />
                  </th>
                  <th className="px-4 py-3">상품</th>
                  <th className="px-4 py-3">블로그 글 URL</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center">상태</th>

                  <th className="whitespace-nowrap px-4 py-3 text-center">작업</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      로딩 중...
                    </td>
                  </tr>
                ) : links.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      이 프로필에 등록된 링크가 없습니다.
                    </td>
                  </tr>
                ) : (
                  links.map((link) => (
                    <tr key={link.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-center">
                        {(link.status === "READY" || link.status === "FAILED" || link.status === "SCHEDULED") && (
                          <input
                            type="checkbox"
                            checked={selectedLinkIds.includes(link.id)}
                            onChange={(event) => toggleLinkSelection(link.id, event.target.checked)}
                            aria-label={`${link.productName || "상품"} 선택`}
                          />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{link.productName || "상품 정보 없음"}</div>
                        <div className="mt-1 text-xs text-slate-500">
                          {[link.storeName, link.productPrice, link.memo].filter(Boolean).join(" · ") || "-"}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {link.postUrl ? (
                          <a href={link.postUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                            {link.postUrl.length > 42 ? `${link.postUrl.slice(0, 42)}...` : link.postUrl}
                          </a>
                        ) : link.status === "DRAFT" ? (
                          <span className="whitespace-nowrap text-violet-600">네이버 임시저장 완료</span>
                        ) : (
                          <span className="whitespace-nowrap text-slate-400">임시저장 후 표시</span>
                        )}
                      </td>
                      <td className="min-w-20 whitespace-nowrap px-4 py-3 text-center">
                        <span className={`inline-flex min-w-12 justify-center whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${statusColor(link.status)}`}>
                          {statusText(link.status)}
                        </span>
                      </td>
                      <td className="min-w-32 whitespace-nowrap px-4 py-3 text-center">
                        <div className="flex justify-center gap-2 whitespace-nowrap">
                          {(link.status === "READY" || link.status === "FAILED" || link.status === "SCHEDULED") && (
                            <button
                              onClick={() => handlePublish(link.id)}
                              disabled={publishingId === link.id}
                              className="whitespace-nowrap rounded bg-green-600 px-3 py-1 text-white disabled:opacity-50"
                            >
                              임시저장
                            </button>
                          )}
                          <button onClick={() => handleDeleteLink(link.id)} className="whitespace-nowrap rounded bg-red-100 px-3 py-1 text-red-700">
                            삭제
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}



















