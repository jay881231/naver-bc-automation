import fs from "fs";
import path from "path";

export type Profile = {
  key: string;
  name: string;
  naverBlogId: string;
  shoppingConnectLinksUrl: string;
  sessionFile: string;
};

const PROFILES_DIR = path.join(process.cwd(), "profiles");
const ACTIVE_PROFILE_FILE = path.join(PROFILES_DIR, "active.json");

function ensureProfilesDir() {
  if (!fs.existsSync(PROFILES_DIR)) fs.mkdirSync(PROFILES_DIR, { recursive: true });
}

function profilePath(key: string) {
  return path.join(PROFILES_DIR, `${key}.json`);
}

function defaultProfile(): Profile {
  return {
    key: "main",
    name: "메인 블로그",
    naverBlogId: process.env.NAVER_BLOG_ID || "",
    shoppingConnectLinksUrl: process.env.SHOPPING_CONNECT_LINKS_URL || "",
    sessionFile: "playwright/storage/naver-main-session.json",
  };
}

function readJson<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJson(filePath: string, value: unknown) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function ensureDefaultProfiles() {
  ensureProfilesDir();

  if (!fs.existsSync(profilePath("main"))) {
    writeJson(profilePath("main"), defaultProfile());
  }

  if (!fs.existsSync(profilePath("sub"))) {
    writeJson(profilePath("sub"), {
      key: "sub",
      name: "서브 블로그",
      naverBlogId: "",
      shoppingConnectLinksUrl: "",
      sessionFile: "playwright/storage/naver-sub-session.json",
    } satisfies Profile);
  }

  if (!fs.existsSync(ACTIVE_PROFILE_FILE)) {
    writeJson(ACTIVE_PROFILE_FILE, { activeProfileKey: "main" });
  }
}

export function getProfiles(): Profile[] {
  ensureDefaultProfiles();

  return fs
    .readdirSync(PROFILES_DIR)
    .filter((file) => file.endsWith(".json") && file !== "active.json")
    .map((file) => readJson<Profile>(path.join(PROFILES_DIR, file)))
    .filter((profile): profile is Profile => Boolean(profile?.key));
}

export function getActiveProfileKey() {
  ensureDefaultProfiles();
  return readJson<{ activeProfileKey: string }>(ACTIVE_PROFILE_FILE)?.activeProfileKey || "main";
}

export function setActiveProfileKey(key: string) {
  const profile = getProfile(key);
  writeJson(ACTIVE_PROFILE_FILE, { activeProfileKey: profile.key });
  return profile;
}

export function getProfile(key?: string) {
  ensureDefaultProfiles();
  const profileKey = key || getActiveProfileKey();
  const profile = readJson<Profile>(profilePath(profileKey));

  if (!profile?.key) {
    throw new Error(`프로필을 찾을 수 없습니다: ${profileKey}`);
  }

  return profile;
}

export function saveProfile(profile: Profile) {
  ensureDefaultProfiles();
  const normalized: Profile = {
    ...profile,
    key: profile.key.trim(),
    name: profile.name.trim() || profile.key.trim(),
    sessionFile: profile.sessionFile.trim() || `playwright/storage/naver-${profile.key.trim()}-session.json`,
  };

  if (!/^[a-zA-Z0-9_-]+$/.test(normalized.key)) {
    throw new Error("프로필 키는 영문, 숫자, -, _만 사용할 수 있습니다.");
  }

  writeJson(profilePath(normalized.key), normalized);
  return normalized;
}

export function resolveProfilePath(profile: Profile, relativePath: string) {
  return path.isAbsolute(relativePath) ? relativePath : path.join(process.cwd(), relativePath);
}

export function getProfileSessionFile(profile: Profile) {
  return resolveProfilePath(profile, profile.sessionFile);
}
