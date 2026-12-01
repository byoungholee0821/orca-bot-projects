// Orca 봇 연결 프로젝트 워커: profile-state.db 자동 읽기 + 수동 프로젝트 추가/제거 + 지연 폴더 탐색 + 에디터 열기
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  expandHomePath,
  readProfileSnapshot,
  type ProfileSnapshot,
  type RawLineageRecord
} from './db'
import {
  listProjectDirectory,
  parseExcludePatterns,
  resolveContainedPath
} from './fs-tree'
import {
  createEntry,
  deleteEntry,
  duplicateEntry,
  moveEntry,
  renameEntry,
  revealInFileManager
} from './fs-ops'
import type {
  AvailableWorkspace,
  BotProjectsState,
  BotSummary,
  LinkedProject
} from './protocol'

// 플러그인 storage 키 정의
const STORAGE_MANUAL_KEY = 'manualProjectsByBot'
const STORAGE_LAST_BOT_KEY = 'lastSelectedBotKey'

type StoredManualProject = {
  manualId: string
  workspaceId: string | null
  name: string
  path: string
  branch: string | null
  workspaceRelativePrefix?: string
  addedAt: number
}

type ManualProjectsMap = Record<string, StoredManualProject[]>

type WorkspaceRow = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
}

function normalizePath(p: string): string {
  return path.resolve(p)
}

function cleanBranchName(branch: string | null | undefined): string | null {
  if (!branch) return null
  const stripped = branch.replace(/^refs\/heads\//, '').trim()
  return stripped || null
}

function isLocalWorkspace(w: WorkspaceRow): boolean {
  return !w.hostId || w.hostId === 'local'
}

/** 경로가 어떤 로컬 Orca 워크스페이스 내부(또는 일치)에 속하는지 가장 긴 루트 기준으로 매칭 */
function findContainingWorkspace(
  targetPath: string,
  workspaces: WorkspaceRow[]
): { workspace: WorkspaceRow; relativePrefix: string } | null {
  const resolvedTarget = normalizePath(targetPath)
  let best: { workspace: WorkspaceRow; relativePrefix: string; rootLen: number } | null = null

  for (const ws of workspaces) {
    if (!ws.path) continue
    const resolvedRoot = normalizePath(ws.path)
    const rel = path.relative(resolvedRoot, resolvedTarget)
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      if (!best || resolvedRoot.length > best.rootLen) {
        best = {
          workspace: ws,
          relativePrefix: rel ? rel.split(path.sep).join('/') : '',
          rootLen: resolvedRoot.length
        }
      }
    }
  }

  return best ? { workspace: best.workspace, relativePrefix: best.relativePrefix } : null
}

/** 워크스페이스의 사용자 친화적 표시 이름 생성 */
function formatWorkspaceDisplayName(ws: WorkspaceRow, fallbackName?: string): string {
  const project = ws.project?.trim()
  const wsName = ws.name?.trim()
  if (project) {
    // 메인 워크트리(main/master)이거나 프로젝트명과 폴더명이 같으면 프로젝트명만 간결하게 표시
    const base = path.basename(ws.path || '')
    if (!wsName || wsName === project || wsName === 'main' || wsName === 'master' || base === project) {
      return project
    }
    return `${project} (${wsName})`
  }
  return fallbackName?.trim() || wsName || path.basename(ws.path || '') || ws.id
}

async function readManualMap(orca: OrcaWorkerApi): Promise<ManualProjectsMap> {
  const raw = await orca.storage.get(STORAGE_MANUAL_KEY)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const result: ManualProjectsMap = {}
  for (const [botKey, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue
    result[botKey] = list
      .filter((item): item is Record<string, JsonValue> => typeof item === 'object' && item !== null && !Array.isArray(item))
      .map((item) => ({
        manualId: typeof item.manualId === 'string' ? item.manualId : String(item.path ?? ''),
        workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : null,
        name: typeof item.name === 'string' ? item.name : path.basename(String(item.path ?? '')),
        path: typeof item.path === 'string' ? item.path : '',
        branch: typeof item.branch === 'string' ? item.branch : null,
        ...(typeof item.workspaceRelativePrefix === 'string' && item.workspaceRelativePrefix
          ? { workspaceRelativePrefix: item.workspaceRelativePrefix }
          : {}),
        addedAt: typeof item.addedAt === 'number' ? item.addedAt : 0
      }))
      .filter((item) => Boolean(item.path))
  }
  return result
}

async function writeManualMap(orca: OrcaWorkerApi, map: ManualProjectsMap): Promise<void> {
  await orca.storage.set(STORAGE_MANUAL_KEY, map as unknown as JsonValue)
}

/** DB 스냅샷과 Orca 워크스페이스 목록에서 봇 목록 구성 */
function extractBots(snapshot: ProfileSnapshot | null, workspaces: WorkspaceRow[]): BotSummary[] {
  const bots: BotSummary[] = []
  const seenKeys = new Set<string>()

  if (snapshot) {
    const folderById = new Map(snapshot.folderWorkspaces.map((fw) => [fw.id, fw]))
    const wsById = new Map(workspaces.map((w) => [w.id, w]))

    const sortedRaw = [...snapshot.bots].sort(
      (a, b) => (a.sidebarOrder ?? Number.MAX_SAFE_INTEGER) - (b.sidebarOrder ?? Number.MAX_SAFE_INTEGER)
    )

    for (const rawBot of sortedRaw) {
      if (!rawBot.folderWorkspaceId) continue
      const botKey = `folder:${rawBot.folderWorkspaceId}`
      if (seenKeys.has(botKey)) continue
      seenKeys.add(botKey)

      const fw = folderById.get(rawBot.folderWorkspaceId)
      const ws = wsById.get(botKey)
      const folderPath = fw?.folderPath || ws?.path || ''

      bots.push({
        botKey,
        botId: rawBot.id,
        name: rawBot.name || fw?.name || ws?.name || rawBot.folder || rawBot.id,
        folderPath
      })
    }
  }

  // DB 읽기에 실패했더라도 workspace.list에서 ~/.orca/bots/ 하위 폴더 워크스페이스를 봇으로 보조 탐지
  if (bots.length === 0) {
    for (const ws of workspaces) {
      if (ws.kind !== 'folder') continue
      if (!ws.path || !ws.path.includes(`${path.sep}.orca${path.sep}bots${path.sep}`)) continue
      if (seenKeys.has(ws.id)) continue
      seenKeys.add(ws.id)
      bots.push({
        botKey: ws.id,
        botId: ws.id,
        name: ws.name || path.basename(ws.path),
        folderPath: ws.path
      })
    }
  }

  return bots
}

/** workspaceLineageByChildKey의 childWorkspaceKey에서 repoId·경로·워크스페이스 ID를 해석 */
function resolveAutoLinkedProject(
  childKey: string,
  _record: RawLineageRecord,
  snapshot: ProfileSnapshot,
  localWorkspaces: WorkspaceRow[]
): LinkedProject | null {
  const wsById = new Map(localWorkspaces.map((w) => [w.id, w]))
  const wsByPath = new Map(localWorkspaces.map((w) => [normalizePath(w.path), w]))
  const repoById = new Map(snapshot.repos.map((r) => [r.id, r]))
  const folderById = new Map(snapshot.folderWorkspaces.map((f) => [f.id, f]))

  let matchedWs: WorkspaceRow | undefined
  let resolvedPath = ''
  let fallbackName = ''

  if (childKey.startsWith('worktree:')) {
    const stripped = childKey.slice('worktree:'.length)
    matchedWs = wsById.get(stripped) ?? wsById.get(childKey)
    const sepIdx = stripped.indexOf('::')
    const repoId = sepIdx >= 0 ? stripped.slice(0, sepIdx) : ''
    const extractedPath = sepIdx >= 0 ? stripped.slice(sepIdx + 2) : ''
    const repo = repoId ? repoById.get(repoId) : undefined

    if (!matchedWs && extractedPath) {
      matchedWs = wsByPath.get(normalizePath(extractedPath))
    }
    resolvedPath = matchedWs?.path || extractedPath || repo?.path || ''
    fallbackName = repo?.displayName || ''
  } else if (childKey.startsWith('folder:')) {
    const folderId = childKey.slice('folder:'.length)
    matchedWs = wsById.get(childKey) ?? wsById.get(folderId)
    const fw = folderById.get(folderId)
    if (!matchedWs && fw?.folderPath) {
      matchedWs = wsByPath.get(normalizePath(fw.folderPath))
    }
    resolvedPath = matchedWs?.path || fw?.folderPath || ''
    fallbackName = fw?.name || ''
  } else {
    matchedWs = wsById.get(childKey)
    resolvedPath = matchedWs?.path || ''
  }

  if (!resolvedPath) return null

  const normalized = normalizePath(resolvedPath)
  const name = matchedWs
    ? formatWorkspaceDisplayName(matchedWs, fallbackName)
    : fallbackName || path.basename(normalized)

  return {
    id: `auto:${matchedWs?.id ?? normalized}`,
    name,
    path: normalized,
    workspaceId: matchedWs?.id ?? null,
    branch: cleanBranchName(matchedWs?.branch),
    source: 'auto',
    exists: existsSync(normalized)
  }
}

/** 현재 활성 워크스페이스 및 수동 선택값으로부터 대상 봇을 결정 */
function resolveTargetBot(options: {
  bots: BotSummary[]
  activeWorkspaceId: string | null
  requestedBotKey?: string | null
  lastSelectedBotKey: string | null
  snapshot: ProfileSnapshot | null
  manualMap: ManualProjectsMap
  localWorkspaces: WorkspaceRow[]
}): { selectedBot: BotSummary | null; isBotWorkspace: boolean } {
  const { bots, activeWorkspaceId, requestedBotKey, lastSelectedBotKey, snapshot, manualMap, localWorkspaces } =
    options

  const findBotByWorkspaceId = (wsId: string | null | undefined): BotSummary | null => {
    if (!wsId) return null
    const stripped = wsId.startsWith('identity:') ? wsId.slice('identity:'.length) : wsId
    return (
      bots.find(
        (b) =>
          b.botKey === wsId ||
          b.botKey === stripped ||
          b.botKey === `folder:${wsId}` ||
          b.botKey === `folder:${stripped}`
      ) ?? null
    )
  }

  const activeBot = findBotByWorkspaceId(activeWorkspaceId)
  const isBotWorkspace = activeBot !== null

  // 1) 사용자가 패널 드롭다운에서 명시적으로 봇을 선택한 경우
  if (requestedBotKey) {
    const explicit = findBotByWorkspaceId(requestedBotKey)
    if (explicit) return { selectedBot: explicit, isBotWorkspace }
  }

  // 2) 현재 화면 자체가 봇 워크스페이스인 경우 해당 봇 자동 선택
  if (activeBot) {
    return { selectedBot: activeBot, isBotWorkspace: true }
  }

  // 3) 현재 화면이 봇에 연결된 프로젝트(자동 또는 수동)라면 부모 봇 자동 탐색
  if (activeWorkspaceId) {
    const activeWs = localWorkspaces.find((w) => w.id === activeWorkspaceId)
    const activePath = activeWs?.path ? normalizePath(activeWs.path) : null

    if (snapshot) {
      const candidateKeys = [activeWorkspaceId, `worktree:${activeWorkspaceId}`]
      for (const key of candidateKeys) {
        const lineage = snapshot.lineageByChildKey[key]
        if (lineage?.parentWorkspaceKey) {
          const parentBot = findBotByWorkspaceId(lineage.parentWorkspaceKey)
          if (parentBot) return { selectedBot: parentBot, isBotWorkspace: false }
        }
      }
      for (const [childKey, lineage] of Object.entries(snapshot.lineageByChildKey)) {
        if (!lineage?.parentWorkspaceKey) continue
        if (
          lineage.childInstanceId &&
          activeWorkspaceId.endsWith(`:${lineage.childInstanceId}`)
        ) {
          const parentBot = findBotByWorkspaceId(lineage.parentWorkspaceKey)
          if (parentBot) return { selectedBot: parentBot, isBotWorkspace: false }
        }
        if (activePath) {
          const sepIdx = childKey.indexOf('::')
          const childPath = sepIdx >= 0 ? childKey.slice(sepIdx + 2) : ''
          if (childPath && normalizePath(childPath) === activePath) {
            const parentBot = findBotByWorkspaceId(lineage.parentWorkspaceKey)
            if (parentBot) return { selectedBot: parentBot, isBotWorkspace: false }
          }
        }
      }
    }

    for (const [botKey, list] of Object.entries(manualMap)) {
      const matched = list.some(
        (m) =>
          m.workspaceId === activeWorkspaceId ||
          (activePath !== null && normalizePath(m.path) === activePath)
      )
      if (matched) {
        const parentBot = findBotByWorkspaceId(botKey)
        if (parentBot) return { selectedBot: parentBot, isBotWorkspace: false }
      }
    }
  }

  // 4) 마지막으로 조회했던 봇 또는 첫 번째 봇
  const remembered = findBotByWorkspaceId(lastSelectedBotKey)
  if (remembered) return { selectedBot: remembered, isBotWorkspace: false }

  return { selectedBot: bots[0] ?? null, isBotWorkspace: false }
}

/** 선택된 봇의 자동 연결 + 수동 추가 프로젝트 목록 병합 */
function buildLinkedProjects(
  selectedBot: BotSummary | null,
  snapshot: ProfileSnapshot | null,
  manualMap: ManualProjectsMap,
  localWorkspaces: WorkspaceRow[]
): LinkedProject[] {
  if (!selectedBot) return []

  const results: LinkedProject[] = []
  const seenPaths = new Set<string>()
  const seenWorkspaceIds = new Set<string>()

  // 1) profile-state.db 자동 연결 프로젝트 수집
  if (snapshot) {
    const autoEntries = Object.entries(snapshot.lineageByChildKey)
      .filter(([, record]) => record?.parentWorkspaceKey === selectedBot.botKey)
      .sort((a, b) => (a[1].createdAt ?? 0) - (b[1].createdAt ?? 0))

    for (const [childKey, record] of autoEntries) {
      const item = resolveAutoLinkedProject(childKey, record, snapshot, localWorkspaces)
      if (!item) continue
      const norm = normalizePath(item.path)
      if (seenPaths.has(norm)) continue
      seenPaths.add(norm)
      if (item.workspaceId) seenWorkspaceIds.add(item.workspaceId)
      results.push(item)
    }
  }

  // 2) 플러그인 storage 수동 추가 프로젝트 병합 (중복 경로/워크스페이스 제거)
  const manualList = manualMap[selectedBot.botKey] ?? []
  for (const entry of manualList) {
    const norm = normalizePath(entry.path)
    if (seenPaths.has(norm)) continue

    // 최신 workspace.list 기준으로 workspaceId·branch 재동기화
    const matched = entry.workspaceId
      ? localWorkspaces.find((w) => w.id === entry.workspaceId)
      : undefined
    const containing = matched
      ? { workspace: matched, relativePrefix: entry.workspaceRelativePrefix ?? '' }
      : findContainingWorkspace(norm, localWorkspaces)

    const resolvedWsId = containing?.workspace.id ?? null
    if (resolvedWsId && !containing?.relativePrefix && seenWorkspaceIds.has(resolvedWsId)) {
      continue
    }

    seenPaths.add(norm)
    if (resolvedWsId && !containing?.relativePrefix) {
      seenWorkspaceIds.add(resolvedWsId)
    }

    results.push({
      id: `manual:${entry.manualId}`,
      name: entry.name || path.basename(norm),
      path: norm,
      workspaceId: resolvedWsId,
      branch: cleanBranchName(containing?.workspace.branch ?? entry.branch),
      source: 'manual',
      manualId: entry.manualId,
      ...(containing?.relativePrefix ? { workspaceRelativePrefix: containing.relativePrefix } : {}),
      exists: existsSync(norm)
    })
  }

  return results
}

async function readWorkerSettings(orca: OrcaWorkerApi): Promise<{
  profileDbPath: string
  showHiddenFiles: boolean
  excludeNames: Set<string>
}> {
  const all = await orca.settings.get().catch(() => ({} as Record<string, JsonValue>))
  const profileDbPath = typeof all.profileDbPath === 'string' ? all.profileDbPath : ''
  const showHiddenFiles = typeof all.showHiddenFiles === 'boolean' ? all.showHiddenFiles : false
  const excludeRaw = typeof all.excludePatterns === 'string' ? all.excludePatterns : ''
  return {
    profileDbPath,
    showHiddenFiles,
    excludeNames: parseExcludePatterns(excludeRaw)
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  const buildState = async (
    requestedBotKey?: string | null,
    showHiddenOverride?: boolean
  ): Promise<BotProjectsState> => {
    const [workerSettings, context, wsResult, manualMap, lastBotRaw] = await Promise.all([
      readWorkerSettings(orca),
      orca.host.call('workspace.readContext').catch(() => null),
      orca.host.call('workspace.list').catch(() => ({ workspaces: [], truncated: false })),
      readManualMap(orca),
      orca.storage.get(STORAGE_LAST_BOT_KEY).catch(() => null)
    ])

    const dbRead = await readProfileSnapshot(workerSettings.profileDbPath)
    const snapshot = dbRead.ok ? dbRead.snapshot : null
    const localWorkspaces = (wsResult.workspaces as WorkspaceRow[]).filter(isLocalWorkspace)
    const bots = extractBots(snapshot, localWorkspaces)
    const botKeySet = new Set(bots.map((b) => b.botKey))

    const activeWorkspaceId = context?.workspaceId ?? null
    const lastSelectedBotKey = typeof lastBotRaw === 'string' ? lastBotRaw : null

    const { selectedBot, isBotWorkspace } = resolveTargetBot({
      bots,
      activeWorkspaceId,
      requestedBotKey,
      lastSelectedBotKey,
      snapshot,
      manualMap,
      localWorkspaces
    })

    // 봇 컨텍스트를 기억해 두어 프로젝트로 이동 후에도 돌아가기 버튼을 제공
    if (selectedBot && selectedBot.botKey !== lastSelectedBotKey) {
      void orca.storage.set(STORAGE_LAST_BOT_KEY, selectedBot.botKey).catch(() => undefined)
    }

    const projects = buildLinkedProjects(selectedBot, snapshot, manualMap, localWorkspaces)
    const linkedPathSet = new Set(projects.map((p) => normalizePath(p.path)))
    const linkedWsIdSet = new Set(
      projects.filter((p) => !p.workspaceRelativePrefix && p.workspaceId).map((p) => p.workspaceId!)
    )

    // 수동 추가 후보: 봇 폴더 자체와 이미 연결된 항목을 제외한 로컬 워크스페이스
    const availableWorkspaces: AvailableWorkspace[] = localWorkspaces
      .filter((w) => !botKeySet.has(w.id))
      .filter((w) => !linkedWsIdSet.has(w.id) && !linkedPathSet.has(normalizePath(w.path)))
      .map((w) => ({
        workspaceId: w.id,
        name: formatWorkspaceDisplayName(w),
        project: w.project ?? null,
        path: normalizePath(w.path),
        branch: cleanBranchName(w.branch),
        kind: w.kind
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }))

    return {
      activeWorkspaceId,
      isBotWorkspace,
      selectedBot,
      bots,
      projects,
      availableWorkspaces,
      showHiddenFiles:
        typeof showHiddenOverride === 'boolean' ? showHiddenOverride : workerSettings.showHiddenFiles,
      dbNotice: dbRead.ok ? null : dbRead.error
    }
  }

  // 1) 현재 봇 상태 및 연결 프로젝트 목록 반환
  orca.panels.handle('state.get', async (input) => {
    return buildState(input?.botKey ?? null, input?.showHiddenOverride)
  })

  // 2) 프로젝트 내부 디렉터리 1단계 지연 조회
  orca.panels.handle('dir.list', async (input) => {
    const workerSettings = await readWorkerSettings(orca)
    const showHidden =
      typeof input.showHidden === 'boolean' ? input.showHidden : workerSettings.showHiddenFiles
    return listProjectDirectory({
      projectPath: input.projectPath,
      relativePath: input.relativePath,
      showHidden,
      excludeNames: workerSettings.excludeNames
    })
  })

  // 3) 파일 클릭 시 해당 프로젝트 워크스페이스로 전환하고 Orca 에디터로 열기 (1번 (1))
  orca.panels.handle('file.open', async (input) => {
    const contained = resolveContainedPath(input.projectPath, input.relativePath)
    if (!contained || !contained.normalizedRelative) {
      return { ok: false, error: '유효하지 않은 파일 경로입니다.' }
    }

    let targetWorkspaceId = input.workspaceId
    let editorRelativePath = input.workspaceRelativePrefix
      ? `${input.workspaceRelativePrefix.replace(/\/+$/, '')}/${contained.normalizedRelative}`
      : contained.normalizedRelative

    // workspaceId가 비어 있으면 최신 workspace.list에서 포함 워크스페이스를 동적 탐색
    if (!targetWorkspaceId) {
      const wsResult = await orca.host
        .call('workspace.list')
        .catch(() => ({ workspaces: [], truncated: false }))
      const localWorkspaces = (wsResult.workspaces as WorkspaceRow[]).filter(isLocalWorkspace)
      const containing = findContainingWorkspace(contained.fullPath, localWorkspaces)
      if (containing) {
        targetWorkspaceId = containing.workspace.id
        editorRelativePath = containing.relativePrefix
      }
    }

    if (!targetWorkspaceId) {
      return {
        ok: false,
        error:
          '이 폴더는 Orca 워크스페이스로 등록되어 있지 않아 에디터로 열 수 없습니다. Orca에 프로젝트로 먼저 추가해 주세요.'
      }
    }

    try {
      // 먼저 대상 프로젝트 워크스페이스를 활성화한 뒤 에디터 탭을 연다
      await orca.host.call('workspace.open', { workspaceId: targetWorkspaceId })
      await orca.host.call('editor.open', {
        workspaceId: targetWorkspaceId,
        path: editorRelativePath
      })
      return { ok: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      orca.log(`file.open 실패 (${targetWorkspaceId}, ${editorRelativePath}): ${message}`)
      return { ok: false, error: `파일을 열지 못했습니다: ${message}` }
    }
  })

  // 4) 워크스페이스(프로젝트 또는 봇) 바로 이동
  orca.panels.handle('workspace.focus', async ({ workspaceId }) => {
    try {
      await orca.host.call('workspace.open', { workspaceId })
      return { ok: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `워크스페이스 전환 실패: ${message}` }
    }
  })

  // 5) 수동 프로젝트 추가 (Orca 워크스페이스 선택 또는 로컬 폴더 경로 입력)
  orca.panels.handle('manual.add', async (input) => {
    const botKey = input.botKey?.trim()
    if (!botKey) {
      return { ok: false, error: '대상 봇이 선택되지 않았습니다.' }
    }

    const wsResult = await orca.host
      .call('workspace.list')
      .catch(() => ({ workspaces: [], truncated: false }))
    const localWorkspaces = (wsResult.workspaces as WorkspaceRow[]).filter(isLocalWorkspace)

    let targetPath = ''
    let resolvedWorkspaceId: string | null = null
    let displayName = input.displayName?.trim() || ''
    let branch: string | null = null
    let workspaceRelativePrefix: string | undefined

    if (input.workspaceId?.trim()) {
      const found = localWorkspaces.find((w) => w.id === input.workspaceId!.trim())
      if (!found) {
        return { ok: false, error: '선택한 워크스페이스를 찾을 수 없습니다.' }
      }
      targetPath = normalizePath(found.path)
      resolvedWorkspaceId = found.id
      displayName = displayName || formatWorkspaceDisplayName(found)
      branch = cleanBranchName(found.branch)
    } else if (input.customPath?.trim()) {
      const expanded = expandHomePath(input.customPath)
      const resolved = normalizePath(expanded)
      try {
        const st = statSync(resolved)
        if (!st.isDirectory()) {
          return { ok: false, error: `폴더 경로가 아닙니다: ${resolved}` }
        }
      } catch {
        return { ok: false, error: `존재하지 않거나 접근할 수 없는 경로입니다: ${resolved}` }
      }
      targetPath = resolved
      const containing = findContainingWorkspace(resolved, localWorkspaces)
      if (containing) {
        resolvedWorkspaceId = containing.workspace.id
        branch = cleanBranchName(containing.workspace.branch)
        if (containing.relativePrefix) {
          workspaceRelativePrefix = containing.relativePrefix
        }
      }
      displayName = displayName || path.basename(resolved)
    } else {
      return { ok: false, error: '추가할 워크스페이스나 폴더 경로를 지정해 주세요.' }
    }

    const manualMap = await readManualMap(orca)
    const current = manualMap[botKey] ?? []
    if (current.some((item) => normalizePath(item.path) === targetPath)) {
      return { ok: false, error: '이미 이 봇에 수동 추가된 프로젝트입니다.' }
    }

    const newItem: StoredManualProject = {
      manualId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      workspaceId: resolvedWorkspaceId,
      name: displayName,
      path: targetPath,
      branch,
      ...(workspaceRelativePrefix ? { workspaceRelativePrefix } : {}),
      addedAt: Date.now()
    }

    manualMap[botKey] = [...current, newItem]
    await writeManualMap(orca, manualMap)
    orca.panels.post('state.invalidated', { reason: 'manual.add' })

    const state = await buildState(botKey)
    return { ok: true, state }
  })

  // 6) 수동 추가한 프로젝트 연결 해제
  orca.panels.handle('manual.remove', async ({ botKey, manualId }) => {
    const manualMap = await readManualMap(orca)
    const current = manualMap[botKey] ?? []
    const next = current.filter((item) => item.manualId !== manualId)
    if (next.length === current.length) {
      return { ok: false, error: '제거할 수동 연결 항목을 찾지 못했습니다.' }
    }

    if (next.length === 0) {
      delete manualMap[botKey]
    } else {
      manualMap[botKey] = next
    }
    await writeManualMap(orca, manualMap)
    orca.panels.post('state.invalidated', { reason: 'manual.remove' })

    const state = await buildState(botKey)
    return { ok: true, state }
  })

  // 7) 우클릭 메뉴: 새 파일/폴더 생성
  orca.panels.handle('fs.create', async (input) => createEntry(input))

  // 8) 우클릭 메뉴: 파일/폴더 이름 바꾸기
  orca.panels.handle('fs.rename', async (input) => renameEntry(input))

  // 9) 우클릭 메뉴: 파일/폴더 복제
  orca.panels.handle('fs.duplicate', async (input) => duplicateEntry(input))

  // 10) 우클릭 메뉴: 파일/폴더 삭제 (휴지통 이동 기본, 실패 시 영구 삭제 확인)
  orca.panels.handle('fs.delete', async (input) => deleteEntry(input))

  // 11) 우클릭 메뉴: OS 파일 관리자에서 열기
  orca.panels.handle('fs.reveal', async (input) => revealInFileManager(input))

  // 12) 드래그앤드롭: 같은 프로젝트 내 및 프로젝트 간 파일/폴더 이동·복사
  orca.panels.handle('fs.move', async (input) => moveEntry(input))

  // 워크스페이스 전환·생성·삭제 이벤트를 수신해 열린 패널에 자동 갱신 통지
  orca.events.on('workspace.changed', () => {
    orca.panels.post('state.invalidated', { reason: 'workspace.changed' })
  })
  orca.events.on('workspace.created', () => {
    orca.panels.post('state.invalidated', { reason: 'workspace.created' })
  })
  orca.events.on('workspace.removed', () => {
    orca.panels.post('state.invalidated', { reason: 'workspace.removed' })
  })
}
