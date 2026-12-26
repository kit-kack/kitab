import { ComboboxItem } from "@mantine/core";
import { store } from "./jotai";
import { GIT_FILE_SHA_ATOM, GIT_INFO_ATOM } from "@/entrypoints/newtab/store";
import { BACKUP_KEYS } from "./backup";
import { notifications } from "@mantine/notifications";

export const GIT_APIS = {
  Github: "https://api.github.com",
  Gitee: "https://gitee.com/api/v5",
} as const;

export interface GitRepoStorage {
  api: keyof typeof GIT_APIS;
  token: string;
  user: string;
  repo: string;
  branch: string;
  avatar: string;
}

function header(storage: GitRepoStorage) {
  const options: RequestInit = {
    headers: {
      Authorization: `Bearer ${storage.token}`,
      "Content-Type": "application/json",
    },
  };
  return options;
}

/**
 * 查询所有git仓库
 */
export function listGitRepos(
  storage: GitRepoStorage
): Promise<
  (Record<"name" | "full_name" | "default_branch", string> & ComboboxItem)[]
> {
  if (!storage.token || !storage.api) {
    return Promise.resolve([]);
  }
  return fetch(`${GIT_APIS[storage.api]}/user/repos`, header(storage))
    .then((res) => res.json())
    .then((res) =>
      res.map((repo: any) => ({ ...repo, value: repo.name, label: repo.name }))
    );
}

/**
 * 查询用户信息
 */
export function queryUserInfo(
  storage: GitRepoStorage
): Promise<Record<"login" | "avatar_url", string>> {
  if (!storage.token || !storage.api) {
    return Promise.resolve({ login: "", avatar_url: "" });
  }
  return fetch(`${GIT_APIS[storage.api]}/user`, header(storage)).then((res) =>
    res.json()
  );
}

function base64Encode(value: string) {
  const bytes = new TextEncoder().encode(value);
  return window.btoa(String.fromCodePoint(...bytes));
}

function base64Decode(value: string) {
  const binStr = window.atob(value);
  const bytes = Uint8Array.from(binStr, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function isBackupKeyPrefix(key: string) {
  return BACKUP_KEYS.some((prefix) => key.startsWith(prefix));
}

/** 单次写入遇到 sha 冲突后最多再重试的次数 */
const MAX_CONFLICT_RETRIES = 3;
const CONFLICT_RETRY_DELAY_MS = 100;

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function encodePath(path: string) {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function repoUrl(storage: GitRepoStorage, path: string) {
  const api = GIT_APIS[storage.api];
  return `${api}/repos/${encodeURIComponent(storage.user)}/${encodeURIComponent(
    storage.repo
  )}${path}`;
}

async function readResponseMessage(res: Response) {
  const fallback = res.statusText || `HTTP ${res.status}`;
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const data = JSON.parse(text);
      const message = data?.message || data?.error?.message || data?.error;
      if (typeof message === "string" && message) {
        return `${message}（HTTP ${res.status}）`;
      }
    } catch {
      // 非 JSON 响应，直接返回文本
    }
    return `${text.slice(0, 200)}（HTTP ${res.status}）`;
  } catch {
    return fallback;
  }
}

async function assertResponseOk(res: Response, action: string) {
  if (res.ok) return;
  throw new Error(`${action}失败：${await readResponseMessage(res)}`);
}

/** 这些状态码可能代表远程文件已变化（sha 不匹配），需要按最新 sha 重试 */
function isConflictStatus(status: number) {
  return status === 400 || status === 409 || status === 422;
}

async function readShaMap(): Promise<Record<string, string>> {
  const value = await store.get(GIT_FILE_SHA_ATOM);
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}

async function writeShaMap(map: Record<string, string>) {
  await store.set(GIT_FILE_SHA_ATOM, map);
}

async function updateShaCache(key: string, sha: string | undefined) {
  const map = await readShaMap();
  if (sha === undefined) {
    delete map[key];
  } else {
    map[key] = sha;
  }
  await writeShaMap(map);
}

/** 查询远程文件当前最新的 sha，文件不存在时返回 undefined */
async function fetchRemoteFileSha(
  storage: GitRepoStorage,
  filename: string
): Promise<string | undefined> {
  const url = repoUrl(
    storage,
    `/contents/${encodePath(filename)}?ref=${encodeURIComponent(
      storage.branch
    )}&now=${Date.now()}`
  );
  const res = await fetch(url, header(storage));
  if (res.status === 404) {
    return undefined;
  }
  await assertResponseOk(res, `查询远程文件 ${filename}`);
  const data = await res.json();
  return typeof data?.sha === "string" ? data.sha : undefined;
}

function putConfFile(
  storage: GitRepoStorage,
  filename: string,
  key: string,
  value: string,
  sha: string | undefined
) {
  const isCreate = sha === undefined;
  const method = isCreate && storage.api !== "Github" ? "POST" : "PUT";
  const body: Record<string, string> = {
    message: `${
      isCreate ? "create" : "update"
    } kitab conf: ${key} at ${new Date().toLocaleTimeString()}`,
    content: base64Encode(value),
  };
  if (sha !== undefined) {
    body.sha = sha;
  }
  if (storage.branch) {
    body.branch = storage.branch;
  }
  return fetch(repoUrl(storage, `/contents/${encodePath(filename)}`), {
    method,
    headers: header(storage).headers,
    body: JSON.stringify(body),
  });
}

/**
 * 上传单个配置文件。
 * 读取 / 更新 sha 缓存以及请求本身都在同步队列中串行执行，避免自身并发互相覆盖；
 * 遇到远程 sha 变化时自动取最新 sha 重试，而不是直接同步失败。
 */
async function uploadConfFile(
  storage: GitRepoStorage,
  key: string,
  value: string
): Promise<string | undefined> {
  const filename = `kitab/${key}`;
  let lastErrorMessage = "";

  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
    const shaMap = await readShaMap();
    const sha = shaMap[key];
    const res = await putConfFile(storage, filename, key, value, sha);

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const newSha = data?.content?.sha ?? data?.sha;
      if (typeof newSha === "string" && newSha) {
        shaMap[key] = newSha;
        await writeShaMap(shaMap);
        return newSha;
      }
      return undefined;
    }

    lastErrorMessage = await readResponseMessage(res);
    if (!isConflictStatus(res.status)) {
      throw new Error(`同步 ${filename} 失败：${lastErrorMessage}`);
    }

    // 远程文件在本次写入前被其他端改动（或已删除），用远程最新 sha 校正后重试
    const remoteSha = await fetchRemoteFileSha(storage, filename);
    if (remoteSha === sha) {
      // 远端版本与本次提交基准一致，重试无法解决冲突
      throw new Error(`同步 ${filename} 失败：${lastErrorMessage}`);
    }
    await updateShaCache(key, remoteSha);
    if (attempt < MAX_CONFLICT_RETRIES) {
      await delay(CONFLICT_RETRY_DELAY_MS * (attempt + 1));
    }
  }

  throw new Error(
    `同步 ${filename} 失败：多次重试后仍冲突（${lastErrorMessage}）`
  );
}

export function syncConfFile(
  storage: GitRepoStorage,
  key: string,
  value: string
): Promise<void> {
  if (!isBackupKeyPrefix(key)) return Promise.resolve();
  return enqueueGitSync(async () => {
    const notificationId = `git-sync-error-${key}`;
    try {
      await uploadConfFile(storage, key, value);
      notifications.hide(notificationId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[kitab] 同步 ${key} 失败`, err);
      notifications.show({
        id: notificationId,
        color: "red",
        title: "数据同步失败",
        message,
      });
      throw err;
    }
  });
}

// 所有读写远程配置的操作串行执行，避免多次快速修改 / 多文件上传并发写入导致 sha 缓存错乱与冲突
let syncQueue: Promise<unknown> = Promise.resolve();

function enqueueGitSync<T>(task: () => Promise<T>): Promise<T> {
  const run = syncQueue.then(task);
  syncQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function findLatestRootSha(
  gitInfo: GitRepoStorage
): Promise<string | undefined> {
  const url = repoUrl(
    gitInfo,
    `/git/trees/${encodeURIComponent(gitInfo.branch)}?now=${Date.now()}`
  );
  const res = await fetch(url, header(gitInfo));
  await assertResponseOk(res, "查询远程仓库目录");
  const data = await res.json();
  const tree = Array.isArray(data?.tree) ? data.tree : [];
  const root = tree.find((item: any) => item?.path === "kitab");
  return typeof root?.sha === "string" ? root.sha : undefined;
}

async function fetchTreeList(
  gitInfo: GitRepoStorage,
  treeSha: string
): Promise<any[]> {
  const url = repoUrl(
    gitInfo,
    `/git/trees/${encodeURIComponent(treeSha)}?now=${Date.now()}`
  );
  const res = await fetch(url, header(gitInfo));
  await assertResponseOk(res, "获取远程文件列表");
  const data = await res.json();
  return Array.isArray(data?.tree) ? data.tree : [];
}

export async function getRemainBackupKeys() {
  const result = await storage.snapshot("local", {
    excludeKeys: ["ico-"],
  });

  return Object.keys(result).filter((key) => isBackupKeyPrefix(key));
}

export function loadGitRepoConf(): Promise<void> {
  return enqueueGitSync(async () => {
    const gitInfo = await store.get(GIT_INFO_ATOM);
    if (!gitInfo?.token) {
      return;
    }
    const localFileSha = await readShaMap();

    // 每次同步都重新从远端解析 kitab 目录，避免使用本地缓存的旧目录 sha 而漏掉远端变更
    const latestRootSha = await findLatestRootSha(gitInfo);
    console.log("latestRootSha", latestRootSha);
    if (latestRootSha == null) {
      notifications.show({
        color: "red",
        title: "数据同步失败",
        message: "请确保远程Git仓库中存在有效的kitab目录",
      });
      return;
    }
    localFileSha["<ROOT>"] = latestRootSha;

    const treeData = await fetchTreeList(gitInfo, latestRootSha);
    const remainBackupKeys: string[] = [...(await getRemainBackupKeys())];

    for (const result of treeData) {
      const filename = result?.path;
      if (typeof filename !== "string" || !isBackupKeyPrefix(filename)) {
        continue;
      }
      const index = remainBackupKeys.indexOf(filename);
      if (index !== -1) {
        remainBackupKeys.splice(index, 1);
      }

      const latestSha = result.sha;
      if (
        typeof latestSha !== "string" ||
        latestSha === localFileSha[filename]
      ) {
        continue;
      }

      // 远程版本有更新，使用服务器版本
      const res = await fetch(result.url, header(gitInfo));
      await assertResponseOk(res, `下载 ${filename}`);
      const data = await res.json();
      if (typeof data?.content !== "string") {
        throw new Error(`下载 ${filename} 失败：响应中缺少文件内容`);
      }
      const content = base64Decode(data.content);
      storage.setItem(`local:${filename}`, JSON.parse(content));
      localFileSha[filename] = latestSha;
    }

    // 剩下的远程不存在文件，需要上传；串行写入并回写最新 sha，避免并发覆盖
    for (const filename of remainBackupKeys) {
      const value = await storage.getItem(`local:${filename}`);
      const sha = await uploadConfFile(gitInfo, filename, JSON.stringify(value));
      if (sha) {
        localFileSha[filename] = sha;
      }
    }

    await writeShaMap(localFileSha);
  });
}
