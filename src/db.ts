// Orca 로컬 profile-state.db 읽기 전용 파서
// 1순위: Node 내장 node:sqlite(readOnly), 2순위: python3 sqlite3 읽기 전용 폴백
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type RawBotRecord = {
  id: string
  name: string
  folder?: string
  folderWorkspaceId?: string
  sidebarOrder?: number
}

export type RawFolderWorkspaceRecord = {
  id: string
  name?: string
  folderPath?: string
}

export type RawRepoRecord = {
  id: string
  path?: string
  displayName?: string
  kind?: string
}

export type RawLineageRecord = {
  childWorkspaceKey?: string
  childInstanceId?: string
  parentWorkspaceKey?: string
  parentInstanceId?: string
  origin?: string
  createdAt?: number
}

export type ProfileSnapshot = {
  dbPath: string
  bots: RawBotRecord[]
  folderWorkspaces: RawFolderWorkspaceRecord[]
  repos: RawRepoRecord[]
  lineageByChildKey: Record<string, RawLineageRecord>
}

export type ProfileReadResult =
  | { ok: true; snapshot: ProfileSnapshot }
  | { ok: false; error: string; dbPath: string | null }

const TARGET_DOMAINS = [
  'bots',
  'folderWorkspaces',
  'repos',
  'workspaceLineageByChildKey'
] as const

/** '~/' 접두사를 사용자 홈 디렉터리로 확장 */
export function expandHomePath(inputPath: string): string {
  const trimmed = inputPath.trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return trimmed
}

/** 설정값·환경변수·표준 경로 순으로 Orca profile-state.db 위치를 탐지 */
export function resolveProfileDbPath(configuredPath?: string): string | null {
  const explicit = configuredPath?.trim() || process.env.ORCA_PROFILE_DB?.trim()
  if (explicit) {
    return expandHomePath(explicit)
  }

  const home = os.homedir()
  const xdgConfig = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config')
  const candidates = [
    path.join(xdgConfig, 'orca', 'profiles', 'local-default', 'profile-state.db'),
    path.join(home, 'Library', 'Application Support', 'orca', 'profiles', 'local-default', 'profile-state.db')
  ]

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }

  // local-default가 없으면 profiles 하위에서 가장 최근 갱신된 profile-state.db 탐색
  const profileRoots = [
    path.join(xdgConfig, 'orca', 'profiles'),
    path.join(home, 'Library', 'Application Support', 'orca', 'profiles')
  ]
  let latestPath: string | null = null
  let latestMtime = -1

  for (const root of profileRoots) {
    if (!existsSync(root)) continue
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const dbFile = path.join(root, entry.name, 'profile-state.db')
        if (!existsSync(dbFile)) continue
        const mtime = statSync(dbFile).mtimeMs
        if (mtime > latestMtime) {
          latestMtime = mtime
          latestPath = dbFile
        }
      }
    } catch {
      // 디렉터리 접근 실패 시 다음 후보 탐색
    }
  }

  return latestPath
}

type SqliteRow = { domain: string; payload: string }

/** Node 22.14+ / 24 내장 node:sqlite 모듈로 읽기 전용 조회 */
async function queryViaNodeSqlite(dbPath: string): Promise<SqliteRow[] | null> {
  try {
    // 런타임에 node:sqlite 존재 여부를 동적으로 확인
    const mod = (await import('node:sqlite' as string)) as {
      DatabaseSync?: new (
        filename: string,
        options?: { readOnly?: boolean; timeout?: number }
      ) => {
        prepare: (sql: string) => { all: (...params: unknown[]) => SqliteRow[] }
        close: () => void
      }
    }
    if (!mod.DatabaseSync) return null

    const db = new mod.DatabaseSync(dbPath, { readOnly: true, timeout: 1500 })
    try {
      const placeholders = TARGET_DOMAINS.map(() => '?').join(', ')
      const stmt = db.prepare(
        `SELECT domain, payload FROM profile_state_documents WHERE domain IN (${placeholders})`
      )
      return stmt.all(...TARGET_DOMAINS)
    } finally {
      db.close()
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    // 모듈 미지원일 때만 폴백(null 반환), 그 외 SQLite 잠금/손상 오류는 폴백으로 재시도
    if (code === 'ERR_UNKNOWN_BUILTIN_MODULE' || code === 'MODULE_NOT_FOUND') {
      return null
    }
    return null
  }
}

const PYTHON_READ_SCRIPT = `
import json, sqlite3, sys
db_path = sys.argv[1]
domains = sys.argv[2:]
conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.5)
try:
    q = ",".join("?" for _ in domains)
    rows = conn.execute(
        f"SELECT domain, payload FROM profile_state_documents WHERE domain IN ({q})",
        domains,
    ).fetchall()
    print(json.dumps([{"domain": d, "payload": p} for d, p in rows], ensure_ascii=False))
finally:
    conn.close()
`.trim()

/** node:sqlite를 사용할 수 없을 때 python3 sqlite3 읽기 전용 폴백 */
async function queryViaPythonSqlite(dbPath: string): Promise<SqliteRow[]> {
  const { stdout } = await execFileAsync(
    'python3',
    ['-c', PYTHON_READ_SCRIPT, dbPath, ...TARGET_DOMAINS],
    { timeout: 3000, maxBuffer: 10 * 1024 * 1024 }
  )
  const parsed = JSON.parse(stdout) as unknown
  if (!Array.isArray(parsed)) return []
  return parsed.filter(
    (item): item is SqliteRow =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as SqliteRow).domain === 'string' &&
      typeof (item as SqliteRow).payload === 'string'
  )
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Orca 프로필 DB에서 봇·폴더·레포·연결 관계(lineage) 스냅샷을 읽기 전용으로 조회 */
export async function readProfileSnapshot(configuredPath?: string): Promise<ProfileReadResult> {
  const dbPath = resolveProfileDbPath(configuredPath)
  if (!dbPath || !existsSync(dbPath)) {
    return {
      ok: false,
      dbPath,
      error: dbPath
        ? `Orca 프로필 DB를 찾을 수 없습니다: ${dbPath}`
        : 'Orca 프로필 DB 경로를 자동 탐지하지 못했습니다. 설정에서 경로를 지정하거나 프로젝트를 수동 추가해 주세요.'
    }
  }

  try {
    const rows = (await queryViaNodeSqlite(dbPath)) ?? (await queryViaPythonSqlite(dbPath))
    const byDomain = new Map<string, string>()
    for (const row of rows) {
      byDomain.set(row.domain, row.payload)
    }

    const bots = safeJsonParse<RawBotRecord[]>(byDomain.get('bots'), [])
    const folderWorkspaces = safeJsonParse<RawFolderWorkspaceRecord[]>(
      byDomain.get('folderWorkspaces'),
      []
    )
    const repos = safeJsonParse<RawRepoRecord[]>(byDomain.get('repos'), [])
    const lineageByChildKey = safeJsonParse<Record<string, RawLineageRecord>>(
      byDomain.get('workspaceLineageByChildKey'),
      {}
    )

    return {
      ok: true,
      snapshot: {
        dbPath,
        bots: Array.isArray(bots) ? bots : [],
        folderWorkspaces: Array.isArray(folderWorkspaces) ? folderWorkspaces : [],
        repos: Array.isArray(repos) ? repos : [],
        lineageByChildKey:
          lineageByChildKey && typeof lineageByChildKey === 'object' ? lineageByChildKey : {}
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      dbPath,
      error: `프로필 DB 읽기 실패 (수동 추가 목록은 계속 사용 가능): ${message}`
    }
  }
}
