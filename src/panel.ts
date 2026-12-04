// Orca 봇 연결 프로젝트 HTML 패널: 프로젝트별 드롭다운 트리 + 일반 파일 우클릭 컨텍스트 메뉴
import type {
  BotProjectsState,
  DirEntry,
  LinkedProject
} from './protocol'

type DirCacheEntry = {
  entries: DirEntry[]
  truncatedCount: number
  error?: string
}

type InlineEditState =
  | {
      mode: 'create'
      projectId: string
      projectPath: string
      parentRelativePath: string
      kind: 'file' | 'folder'
      depth: number
    }
  | {
      mode: 'rename'
      projectId: string
      projectPath: string
      relativePath: string
      currentName: string
      isDirectory: boolean
    }

type DeleteConfirmState = {
  project: LinkedProject
  relativePath: string
  name: string
  isDirectory: boolean
  permanentFallback: boolean
  reason?: string
}

type DragSource = {
  project: LinkedProject
  entry: DirEntry
}

type MoveConfirmState = {
  sourceProject: LinkedProject
  sourceEntry: DirEntry
  targetProject: LinkedProject
  targetDirRelativePath: string
}

type ContextTarget =
  | {
      kind: 'project'
      project: LinkedProject
    }
  | {
      kind: 'entry'
      project: LinkedProject
      entry: DirEntry
    }

type MenuActionItem =
  | { type: 'sep' }
  | {
      type: 'item'
      label: string
      icon: IconKey
      shortcut?: string
      danger?: boolean
      disabled?: boolean
      onSelect: () => void
    }

type IconKey =
  | 'chevron'
  | 'folder'
  | 'folderOpen'
  | 'file'
  | 'code'
  | 'doc'
  | 'refresh'
  | 'plus'
  | 'close'
  | 'eye'
  | 'eyeOff'
  | 'bot'
  | 'external'
  | 'trash'
  | 'copy'
  | 'rename'
  | 'duplicate'
  | 'newFile'
  | 'newFolder'
  | 'collapse'
  | 'folderOpenOs'

const SVG_PATHS: Record<IconKey, string> = {
  chevron: '<path d="m9 18 6-6-6-6"/>',
  folder:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderOpen:
    '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  code: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/>',
  doc: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:
    '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  external:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  rename: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  duplicate:
    '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/><path d="M15 12v6"/><path d="M12 15h6"/>',
  newFile:
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M9 15h6"/><path d="M12 18v-6"/>',
  newFolder:
    '<path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  collapse: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
  folderOpenOs:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M12 10v6"/><path d="m15 13-3-3-3 3"/>'
}

const STORAGE_OPEN_PROJECTS_KEY = 'openProjectsByBot'

// 패널 내부 상태
let state: BotProjectsState | null = null
let isLoading = true
let errorMessage: string | null = null
let overrideBotKey: string | null = null
let showHiddenOverride: boolean | null = null
let showAddDrawer = false
let selectedAddWorkspaceId = ''
let customPathInput = ''
let isSubmittingAdd = false
let searchQuery = ''

let openProjectsByBot: Record<string, string[]> = {}
const expandedDirsByProject: Record<string, Set<string>> = {}
const dirCache: Record<string, DirCacheEntry> = {}
const loadingDirs = new Set<string>()

let selectedRow: { projectId: string; relativePath: string; isDirectory: boolean } | null = null
let contextTarget: ContextTarget | null = null
let inlineEdit: InlineEditState | null = null
let deleteConfirm: DeleteConfirmState | null = null
let moveConfirm: MoveConfirmState | null = null
let toastTimer: number | null = null

// 드래그앤드롭 런타임 상태 (dragover 중 전체 재렌더를 피하기 위해 DOM 속성으로 하이라이트 관리)
let activeDrag: DragSource | null = null
let currentDropEl: HTMLElement | null = null
let autoExpandTimer: number | null = null
let autoExpandKey: string | null = null
const DND_MIME = 'application/x-orca-bot-project-entry'

const appEl = document.getElementById('app') as HTMLDivElement
const menuEl = document.getElementById('context-menu') as HTMLDivElement
const modalBackdropEl = document.getElementById('modal-backdrop') as HTMLDivElement
const toastEl = document.getElementById('toast') as HTMLDivElement

function makeIcon(key: IconKey, extraClass = ''): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('class', extraClass ? `svg-icon ${extraClass}` : 'svg-icon')
  svg.innerHTML = SVG_PATHS[key]
  return svg
}

function fileIconKey(name: string): IconKey {
  const lower = name.toLowerCase()
  if (
    lower.endsWith('.md') ||
    lower.endsWith('.mdx') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.rst') ||
    lower.endsWith('.pdf')
  ) {
    return 'doc'
  }
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.py') ||
    lower.endsWith('.rs') ||
    lower.endsWith('.go') ||
    lower.endsWith('.c') ||
    lower.endsWith('.cpp') ||
    lower.endsWith('.h') ||
    lower.endsWith('.hpp') ||
    lower.endsWith('.java') ||
    lower.endsWith('.sh') ||
    lower.endsWith('.json') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.toml') ||
    lower.endsWith('.css') ||
    lower.endsWith('.html') ||
    lower.endsWith('.xml') ||
    lower.endsWith('.sql')
  ) {
    return 'code'
  }
  return 'file'
}

function cacheKey(projectPath: string, relativePath: string): string {
  return `${projectPath}::${relativePath}`
}

function compactPath(fullPath: string): string {
  return fullPath.replace(/^\/home\/[^/]+/, '~').replace(/^\/Users\/[^/]+/, '~')
}

function parentDirOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/')
  return idx >= 0 ? relPath.slice(0, idx) : ''
}

function joinFullPath(projectPath: string, relPath: string): string {
  if (!relPath) return projectPath
  return `${projectPath.replace(/\/+$/, '')}/${relPath}`
}

function showToast(message: string): void {
  toastEl.textContent = message
  toastEl.hidden = false
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer)
  }
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true
    toastTimer = null
  }, 2200)
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      showToast(`${label} 복사됨`)
      return
    }
  } catch {
    // 프레임 권한 제약 시 execCommand 폴백 사용
  }

  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    if (ok) {
      showToast(`${label} 복사됨`)
      return
    }
  } catch {
    // 무시
  }
  errorMessage = `${label} 복사에 실패했습니다.`
  render()
}

async function loadPersistedOpenProjects(): Promise<void> {
  try {
    const raw = await orca.storage.get(STORAGE_OPEN_PROJECTS_KEY)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const next: Record<string, string[]> = {}
      for (const [k, v] of Object.entries(raw)) {
        if (Array.isArray(v)) {
          next[k] = v.filter((x): x is string => typeof x === 'string')
        }
      }
      openProjectsByBot = next
    }
  } catch {
    // 저장소 미준비 시 메모리 기본값 유지
  }
}

function savePersistedOpenProjects(): void {
  void orca.storage.set(STORAGE_OPEN_PROJECTS_KEY, openProjectsByBot).catch(() => undefined)
}

function getExpandedSet(projectId: string): Set<string> {
  if (!expandedDirsByProject[projectId]) {
    expandedDirsByProject[projectId] = new Set<string>()
  }
  return expandedDirsByProject[projectId]
}

async function loadDirectory(
  projectPath: string,
  relativePath: string,
  force = false
): Promise<void> {
  const key = cacheKey(projectPath, relativePath)
  if (!force && (dirCache[key] || loadingDirs.has(key))) {
    return
  }

  loadingDirs.add(key)
  render()
  try {
    const showHidden = showHiddenOverride ?? state?.showHiddenFiles ?? false
    const result = await orca.plugin.request('dir.list', {
      projectPath,
      relativePath,
      showHidden
    })
    dirCache[key] = {
      entries: result.entries,
      truncatedCount: result.truncatedCount,
      error: result.error
    }
  } catch (err) {
    dirCache[key] = {
      entries: [],
      truncatedCount: 0,
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    loadingDirs.delete(key)
    render()
  }
}

async function refreshProjectDir(project: LinkedProject, targetRelPath?: string): Promise<void> {
  if (targetRelPath !== undefined) {
    delete dirCache[cacheKey(project.path, targetRelPath)]
    await loadDirectory(project.path, targetRelPath, true)
    return
  }

  const prefix = `${project.path}::`
  for (const key of Object.keys(dirCache)) {
    if (key.startsWith(prefix)) delete dirCache[key]
  }
  await loadDirectory(project.path, '', true)
  const expanded = getExpandedSet(project.id)
  for (const rel of expanded) {
    void loadDirectory(project.path, rel, true)
  }
}

async function refreshState(options?: {
  clearCache?: boolean
  botKey?: string | null
  resetOverride?: boolean
}): Promise<void> {
  if (options?.resetOverride) {
    overrideBotKey = null
  } else if (options?.botKey !== undefined) {
    overrideBotKey = options.botKey
  }

  if (options?.clearCache) {
    for (const k of Object.keys(dirCache)) delete dirCache[k]
  }

  isLoading = true
  render()
  try {
    const requestedBot = options?.botKey !== undefined ? options.botKey : overrideBotKey
    const next = await orca.plugin.request('state.get', {
      botKey: requestedBot,
      ...(showHiddenOverride !== null ? { showHiddenOverride } : {})
    })
    state = next
    errorMessage = null

    if (next.selectedBot) {
      const botKey = next.selectedBot.botKey
      let openIds = openProjectsByBot[botKey]
      if (openIds === undefined && next.projects.length === 1) {
        openIds = [next.projects[0].id]
        openProjectsByBot[botKey] = openIds
        savePersistedOpenProjects()
      }

      for (const proj of next.projects) {
        if (proj.exists && (openIds ?? []).includes(proj.id)) {
          void loadDirectory(proj.path, '', options?.clearCache === true)
        }
      }
    }
  } catch (err) {
    errorMessage = `연결 프로젝트 목록을 불러오지 못했습니다: ${
      err instanceof Error ? err.message : String(err)
    }`
  } finally {
    isLoading = false
    render()
  }
}

function toggleProjectOpen(botKey: string, project: LinkedProject): void {
  const current = openProjectsByBot[botKey] ?? []
  const isOpen = current.includes(project.id)
  openProjectsByBot[botKey] = isOpen
    ? current.filter((id) => id !== project.id)
    : [...current, project.id]
  savePersistedOpenProjects()

  if (!isOpen && project.exists) {
    void loadDirectory(project.path, '')
  }
  render()
}

function ensureProjectExpanded(project: LinkedProject): void {
  const botKey = state?.selectedBot?.botKey
  if (!botKey) return
  const current = openProjectsByBot[botKey] ?? []
  if (!current.includes(project.id)) {
    openProjectsByBot[botKey] = [...current, project.id]
    savePersistedOpenProjects()
  }
}

async function openProjectFile(project: LinkedProject, relativePath: string): Promise<void> {
  errorMessage = null
  try {
    const res = await orca.plugin.request('file.open', {
      workspaceId: project.workspaceId,
      projectPath: project.path,
      relativePath,
      ...(project.workspaceRelativePrefix
        ? { workspaceRelativePrefix: project.workspaceRelativePrefix }
        : {})
    })
    if (!res.ok) {
      errorMessage = res.error || '파일을 열지 못했습니다.'
      render()
    }
  } catch (err) {
    errorMessage = `파일 열기 오류: ${err instanceof Error ? err.message : String(err)}`
    render()
  }
}

async function focusWorkspace(workspaceId: string): Promise<void> {
  errorMessage = null
  try {
    const res = await orca.plugin.request('workspace.focus', { workspaceId })
    if (!res.ok) {
      errorMessage = res.error || '워크스페이스로 이동하지 못했습니다.'
      render()
    }
  } catch (err) {
    errorMessage = `워크스페이스 전환 오류: ${err instanceof Error ? err.message : String(err)}`
    render()
  }
}

async function handleAddWorkspace(): Promise<void> {
  const botKey = state?.selectedBot?.botKey
  if (!botKey || !selectedAddWorkspaceId) return
  isSubmittingAdd = true
  errorMessage = null
  render()
  try {
    const res = await orca.plugin.request('manual.add', {
      botKey,
      workspaceId: selectedAddWorkspaceId
    })
    if (!res.ok) {
      errorMessage = res.error || '프로젝트를 추가하지 못했습니다.'
      return
    }
    selectedAddWorkspaceId = ''
    showAddDrawer = false
    if (res.state) {
      state = res.state
    } else {
      await refreshState()
    }
    showToast('프로젝트를 수동 추가했습니다')
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err)
  } finally {
    isSubmittingAdd = false
    render()
  }
}

async function handleAddCustomPath(): Promise<void> {
  const botKey = state?.selectedBot?.botKey
  const trimmed = customPathInput.trim()
  if (!botKey || !trimmed) return
  isSubmittingAdd = true
  errorMessage = null
  render()
  try {
    const res = await orca.plugin.request('manual.add', {
      botKey,
      customPath: trimmed
    })
    if (!res.ok) {
      errorMessage = res.error || '폴더 경로를 추가하지 못했습니다.'
      return
    }
    customPathInput = ''
    showAddDrawer = false
    if (res.state) {
      state = res.state
    } else {
      await refreshState()
    }
    showToast('폴더 경로를 추가했습니다')
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err)
  } finally {
    isSubmittingAdd = false
    render()
  }
}

async function handleRemoveManual(botKey: string, manualId: string): Promise<void> {
  errorMessage = null
  try {
    const res = await orca.plugin.request('manual.remove', { botKey, manualId })
    if (!res.ok) {
      errorMessage = res.error || '연결을 해제하지 못했습니다.'
      render()
      return
    }
    if (res.state) {
      state = res.state
      render()
    } else {
      await refreshState()
    }
    showToast('수동 연결을 해제했습니다')
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err)
    render()
  }
}

// === 우클릭 메뉴 액션 ===

async function startInlineCreate(
  project: LinkedProject,
  parentRelativePath: string,
  kind: 'file' | 'folder'
): Promise<void> {
  ensureProjectExpanded(project)
  await loadDirectory(project.path, '')
  if (parentRelativePath) {
    getExpandedSet(project.id).add(parentRelativePath)
    await loadDirectory(project.path, parentRelativePath)
  }
  const depth = parentRelativePath ? parentRelativePath.split('/').length : 0
  inlineEdit = {
    mode: 'create',
    projectId: project.id,
    projectPath: project.path,
    parentRelativePath,
    kind,
    depth
  }
  render()
  focusInlineInput()
}

function startInlineRename(project: LinkedProject, entry: DirEntry): void {
  inlineEdit = {
    mode: 'rename',
    projectId: project.id,
    projectPath: project.path,
    relativePath: entry.relativePath,
    currentName: entry.name,
    isDirectory: entry.isDirectory
  }
  render()
  focusInlineInput(entry.isDirectory ? undefined : entry.name)
}

function focusInlineInput(filenameForStemSelection?: string): void {
  window.requestAnimationFrame(() => {
    const input = document.getElementById('inline-edit-input') as HTMLInputElement | null
    if (!input) return
    input.focus()
    if (filenameForStemSelection) {
      const dotIdx = filenameForStemSelection.lastIndexOf('.')
      if (dotIdx > 0) {
        input.setSelectionRange(0, dotIdx)
        return
      }
    }
    input.select()
  })
}

async function commitInlineEdit(rawValue: string): Promise<void> {
  const edit = inlineEdit
  if (!edit) return
  inlineEdit = null

  const trimmed = rawValue.trim()
  if (!trimmed) {
    render()
    return
  }

  const project = state?.projects.find((p) => p.id === edit.projectId)
  if (!project) {
    render()
    return
  }

  errorMessage = null
  if (edit.mode === 'create') {
    const res = await orca.plugin.request('fs.create', {
      projectPath: edit.projectPath,
      parentRelativePath: edit.parentRelativePath,
      name: trimmed,
      kind: edit.kind
    })
    if (!res.ok) {
      errorMessage = res.error || '생성에 실패했습니다.'
      render()
      return
    }
    await refreshProjectDir(project, edit.parentRelativePath)
    if (res.relativePath) {
      selectedRow = {
        projectId: project.id,
        relativePath: res.relativePath,
        isDirectory: edit.kind === 'folder'
      }
    }
    showToast(edit.kind === 'folder' ? '새 폴더를 만들었습니다' : '새 파일을 만들었습니다')
    render()
    return
  }

  if (trimmed === edit.currentName) {
    render()
    return
  }

  const res = await orca.plugin.request('fs.rename', {
    projectPath: edit.projectPath,
    relativePath: edit.relativePath,
    newName: trimmed
  })
  if (!res.ok) {
    errorMessage = res.error || '이름을 변경하지 못했습니다.'
    render()
    return
  }

  const parentRel = parentDirOf(edit.relativePath)
  // 폴더 이름이 변경된 경우 기존 하위 캐시/확장 상태도 정리
  if (edit.isDirectory) {
    const expanded = getExpandedSet(project.id)
    const oldPrefix = `${edit.relativePath}/`
    for (const rel of [...expanded]) {
      if (rel === edit.relativePath || rel.startsWith(oldPrefix)) {
        expanded.delete(rel)
      }
    }
  }
  await refreshProjectDir(project, parentRel)
  if (res.newRelativePath) {
    selectedRow = {
      projectId: project.id,
      relativePath: res.newRelativePath,
      isDirectory: edit.isDirectory
    }
  }
  showToast('이름을 변경했습니다')
  render()
}

async function handleDuplicate(project: LinkedProject, entry: DirEntry): Promise<void> {
  errorMessage = null
  const res = await orca.plugin.request('fs.duplicate', {
    projectPath: project.path,
    relativePath: entry.relativePath
  })
  if (!res.ok) {
    errorMessage = res.error || '복제하지 못했습니다.'
    render()
    return
  }
  await refreshProjectDir(project, parentDirOf(entry.relativePath))
  if (res.newRelativePath) {
    selectedRow = {
      projectId: project.id,
      relativePath: res.newRelativePath,
      isDirectory: entry.isDirectory
    }
  }
  showToast(`복제됨: ${res.newName ?? ''}`.trim())
  render()
}

function requestDeleteConfirm(project: LinkedProject, entry: DirEntry): void {
  deleteConfirm = {
    project,
    relativePath: entry.relativePath,
    name: entry.name,
    isDirectory: entry.isDirectory,
    permanentFallback: false
  }
  renderModal()
}

async function executeDelete(): Promise<void> {
  const pending = deleteConfirm
  if (!pending) return

  const res = await orca.plugin.request('fs.delete', {
    projectPath: pending.project.path,
    relativePath: pending.relativePath,
    permanent: pending.permanentFallback
  })

  if (!res.ok) {
    if (res.trashFailed && !pending.permanentFallback) {
      deleteConfirm = {
        ...pending,
        permanentFallback: true,
        reason: res.error
      }
      renderModal()
      return
    }
    deleteConfirm = null
    renderModal()
    errorMessage = res.error || '삭제하지 못했습니다.'
    render()
    return
  }

  deleteConfirm = null
  renderModal()

  if (
    selectedRow &&
    selectedRow.projectId === pending.project.id &&
    selectedRow.relativePath === pending.relativePath
  ) {
    selectedRow = null
  }
  if (pending.isDirectory) {
    const expanded = getExpandedSet(pending.project.id)
    const oldPrefix = `${pending.relativePath}/`
    for (const rel of [...expanded]) {
      if (rel === pending.relativePath || rel.startsWith(oldPrefix)) {
        expanded.delete(rel)
      }
    }
  }
  await refreshProjectDir(pending.project, parentDirOf(pending.relativePath))
  showToast(pending.permanentFallback ? '영구 삭제했습니다' : '휴지통으로 이동했습니다')
}

async function handleReveal(
  project: LinkedProject,
  relativePath: string,
  isDirectory: boolean
): Promise<void> {
  const res = await orca.plugin.request('fs.reveal', {
    projectPath: project.path,
    relativePath,
    isDirectory
  })
  if (!res.ok) {
    errorMessage = res.error || '파일 관리자를 열지 못했습니다.'
    render()
  }
}

function collapseSubtree(project: LinkedProject, folderRelPath: string): void {
  const expanded = getExpandedSet(project.id)
  if (!folderRelPath) {
    expanded.clear()
  } else {
    const prefix = `${folderRelPath}/`
    for (const rel of [...expanded]) {
      if (rel === folderRelPath || rel.startsWith(prefix)) {
        expanded.delete(rel)
      }
    }
  }
  render()
}

// === 드래그앤드롭 이동·복사 (같은 프로젝트 내 및 프로젝트 ↔ 프로젝트) ===

function clearAutoExpand(): void {
  if (autoExpandTimer !== null) {
    window.clearTimeout(autoExpandTimer)
    autoExpandTimer = null
  }
  autoExpandKey = null
}

function setDropHighlight(el: HTMLElement | null): void {
  if (currentDropEl === el) return
  if (currentDropEl) {
    currentDropEl.removeAttribute('data-drop-target')
  }
  currentDropEl = el
  if (currentDropEl) {
    currentDropEl.setAttribute('data-drop-target', 'true')
  }
}

function clearDragState(): void {
  clearAutoExpand()
  setDropHighlight(null)
  activeDrag = null
  for (const el of document.querySelectorAll('[data-dragging="true"]')) {
    el.removeAttribute('data-dragging')
  }
}

/**
 * 최상위 프로젝트 헤더 및 경로 표시줄을 Orca 챗창 입력란 등으로 드래그할 때
 * 프로젝트 절대 경로를 text/plain으로 전달한다.
 * - activeDrag는 비워 두어 패널 내부 이동/복사 드롭 대상으로 처리되지 않도록 한다.
 * - text/x-orca-file-path는 설정하지 않아 다른 워크스페이스 챗창 거부 및
 *   네이티브 FileExplorer의 폴더 이동 오작동을 방지한다.
 */
function bindProjectPathDrag(el: HTMLElement, projectPath: string): void {
  el.draggable = true
  el.addEventListener('dragstart', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) {
      e.preventDefault()
      return
    }
    closeContextMenu()
    activeDrag = null
    el.setAttribute('data-dragging', 'true')
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy'
      e.dataTransfer.setData('text/plain', projectPath)
    }
  })
  el.addEventListener('dragend', () => {
    clearDragState()
  })
}

function scheduleAutoExpand(key: string, action: () => void): void {
  if (autoExpandKey === key) return
  clearAutoExpand()
  autoExpandKey = key
  autoExpandTimer = window.setTimeout(() => {
    autoExpandTimer = null
    autoExpandKey = null
    if (activeDrag) action()
  }, 550)
}

function canDropInto(
  source: DragSource,
  targetProject: LinkedProject,
  targetDirRel: string,
  copyMode: boolean
): boolean {
  if (!targetProject.exists) return false

  const sameProject = source.project.path === targetProject.path
  if (!copyMode && sameProject && parentDirOf(source.entry.relativePath) === targetDirRel) {
    return false
  }

  // 자기 자신이나 자신의 하위 폴더로 이동·복사 방지
  if (source.entry.isDirectory && sameProject) {
    if (
      targetDirRel === source.entry.relativePath ||
      targetDirRel.startsWith(`${source.entry.relativePath}/`)
    ) {
      return false
    }
  }

  return true
}

async function executeMove(options: {
  sourceProject: LinkedProject
  sourceEntry: DirEntry
  targetProject: LinkedProject
  targetDirRelativePath: string
  mode: 'move' | 'copy'
}): Promise<void> {
  const { sourceProject, sourceEntry, targetProject, targetDirRelativePath, mode } = options
  errorMessage = null

  const res = await orca.plugin.request('fs.move', {
    sourceProjectPath: sourceProject.path,
    sourceRelativePath: sourceEntry.relativePath,
    targetProjectPath: targetProject.path,
    targetDirRelativePath,
    mode
  })

  if (!res.ok) {
    errorMessage = res.error || (mode === 'copy' ? '복사에 실패했습니다.' : '이동에 실패했습니다.')
    render()
    return
  }

  if (res.moved === false) {
    return
  }

  // 이동된 폴더의 기존 하위 확장 상태 정리
  if (mode === 'move' && sourceEntry.isDirectory) {
    const srcExpanded = getExpandedSet(sourceProject.id)
    const oldPrefix = `${sourceEntry.relativePath}/`
    for (const rel of [...srcExpanded]) {
      if (rel === sourceEntry.relativePath || rel.startsWith(oldPrefix)) {
        srcExpanded.delete(rel)
      }
    }
  }

  // 대상 프로젝트/폴더가 닫혀 있으면 자동으로 펼쳐 결과를 바로 보여줌
  ensureProjectExpanded(targetProject)
  if (targetDirRelativePath) {
    getExpandedSet(targetProject.id).add(targetDirRelativePath)
  }

  const refreshes: Promise<void>[] = [
    refreshProjectDir(targetProject, targetDirRelativePath)
  ]
  if (
    mode === 'move' &&
    (sourceProject.path !== targetProject.path ||
      parentDirOf(sourceEntry.relativePath) !== targetDirRelativePath)
  ) {
    refreshes.push(refreshProjectDir(sourceProject, parentDirOf(sourceEntry.relativePath)))
  }
  await Promise.all(refreshes)

  if (res.newRelativePath) {
    selectedRow = {
      projectId: targetProject.id,
      relativePath: res.newRelativePath,
      isDirectory: sourceEntry.isDirectory
    }
  }

  const verb = mode === 'copy' ? '복사됨' : '이동됨'
  const destLabel =
    sourceProject.path !== targetProject.path
      ? `${sourceProject.name} → ${targetProject.name}${targetDirRelativePath ? `/${targetDirRelativePath}` : ''}`
      : targetDirRelativePath || `${targetProject.name} (루트)`
  showToast(`${destLabel} ${verb}`)
  render()
}

function handleEntryDrop(
  event: DragEvent,
  targetProject: LinkedProject,
  targetDirRelativePath: string
): void {
  event.preventDefault()
  event.stopPropagation()

  const source = activeDrag
  const wantsCopy = event.ctrlKey || event.metaKey || event.altKey
  clearDragState()
  if (!source) return

  if (!canDropInto(source, targetProject, targetDirRelativePath, wantsCopy)) {
    return
  }

  const isCrossProject = source.project.path !== targetProject.path
  // 서로 다른 프로젝트 간 드래그는 기본 시 이동/복사 선택 모달로 안전하게 확인 (Ctrl/Alt 누른 채 드롭 시 즉시 복사)
  if (isCrossProject && !wantsCopy) {
    moveConfirm = {
      sourceProject: source.project,
      sourceEntry: source.entry,
      targetProject,
      targetDirRelativePath
    }
    renderModal()
    return
  }

  void executeMove({
    sourceProject: source.project,
    sourceEntry: source.entry,
    targetProject,
    targetDirRelativePath,
    mode: wantsCopy ? 'copy' : 'move'
  })
}

function bindDropTarget(options: {
  el: HTMLElement
  targetProject: LinkedProject
  targetDirRelativePath: string
  autoExpandKey?: string
  onAutoExpand?: () => void
}): void {
  const { el, targetProject, targetDirRelativePath } = options

  el.addEventListener('dragover', (e) => {
    if (!activeDrag) return
    const wantsCopy = e.ctrlKey || e.metaKey || e.altKey
    if (!canDropInto(activeDrag, targetProject, targetDirRelativePath, wantsCopy)) {
      if (currentDropEl === el) setDropHighlight(null)
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = wantsCopy ? 'copy' : 'move'
    }
    setDropHighlight(el)
    if (options.autoExpandKey && options.onAutoExpand) {
      scheduleAutoExpand(options.autoExpandKey, options.onAutoExpand)
    } else {
      clearAutoExpand()
    }
  })

  el.addEventListener('dragleave', (e) => {
    if (!activeDrag) return
    const related = e.relatedTarget as Node | null
    if (related && el.contains(related)) return
    if (currentDropEl === el) {
      setDropHighlight(null)
    }
    if (options.autoExpandKey && autoExpandKey === options.autoExpandKey) {
      clearAutoExpand()
    }
  })

  el.addEventListener('drop', (e) => {
    handleEntryDrop(e, targetProject, targetDirRelativePath)
  })
}

// === 컨텍스트 메뉴 렌더링 및 위치 보정 ===

function closeContextMenu(): void {
  if (!contextTarget && menuEl.hidden) return
  contextTarget = null
  menuEl.hidden = true
  menuEl.innerHTML = ''
  for (const el of document.querySelectorAll('[data-context-target="true"]')) {
    el.removeAttribute('data-context-target')
  }
}

function buildContextMenuItems(target: ContextTarget): MenuActionItem[] {
  if (target.kind === 'project') {
    const { project } = target
    const items: MenuActionItem[] = []
    if (project.workspaceId) {
      items.push({
        type: 'item',
        label: '워크스페이스로 이동',
        icon: 'external',
        onSelect: () => void focusWorkspace(project.workspaceId!)
      })
      items.push({ type: 'sep' })
    }
    items.push(
      {
        type: 'item',
        label: '새 파일',
        icon: 'newFile',
        disabled: !project.exists,
        onSelect: () => void startInlineCreate(project, '', 'file')
      },
      {
        type: 'item',
        label: '새 폴더',
        icon: 'newFolder',
        disabled: !project.exists,
        onSelect: () => void startInlineCreate(project, '', 'folder')
      },
      { type: 'sep' },
      {
        type: 'item',
        label: '경로 복사',
        icon: 'copy',
        onSelect: () => void copyText(project.path, '프로젝트 경로')
      },
      {
        type: 'item',
        label: '파일 관리자에서 열기',
        icon: 'folderOpenOs',
        disabled: !project.exists,
        onSelect: () => void handleReveal(project, '', true)
      },
      {
        type: 'item',
        label: '하위 폴더 모두 접기',
        icon: 'collapse',
        onSelect: () => collapseSubtree(project, '')
      },
      {
        type: 'item',
        label: '새로고침',
        icon: 'refresh',
        disabled: !project.exists,
        onSelect: () => void refreshProjectDir(project)
      }
    )

    if (project.source === 'manual' && project.manualId && state?.selectedBot) {
      const botKey = state.selectedBot.botKey
      const manualId = project.manualId
      items.push(
        { type: 'sep' },
        {
          type: 'item',
          label: '수동 연결 해제',
          icon: 'trash',
          danger: true,
          onSelect: () => void handleRemoveManual(botKey, manualId)
        }
      )
    }
    return items
  }

  const { project, entry } = target
  const fullPath = joinFullPath(project.path, entry.relativePath)
  const parentDir = entry.isDirectory ? entry.relativePath : parentDirOf(entry.relativePath)

  const items: MenuActionItem[] = []
  if (!entry.isDirectory) {
    items.push(
      {
        type: 'item',
        label: '열기',
        icon: 'external',
        shortcut: 'Enter',
        onSelect: () => void openProjectFile(project, entry.relativePath)
      },
      { type: 'sep' }
    )
  }

  items.push(
    {
      type: 'item',
      label: '새 파일',
      icon: 'newFile',
      onSelect: () => void startInlineCreate(project, parentDir, 'file')
    },
    {
      type: 'item',
      label: '새 폴더',
      icon: 'newFolder',
      onSelect: () => void startInlineCreate(project, parentDir, 'folder')
    },
    { type: 'sep' },
    {
      type: 'item',
      label: '경로 복사',
      icon: 'copy',
      onSelect: () => void copyText(fullPath, '절대 경로')
    },
    {
      type: 'item',
      label: '상대 경로 복사',
      icon: 'copy',
      onSelect: () => void copyText(entry.relativePath, '상대 경로')
    },
    {
      type: 'item',
      label: '복제',
      icon: 'duplicate',
      onSelect: () => void handleDuplicate(project, entry)
    },
    {
      type: 'item',
      label: '파일 관리자에서 열기',
      icon: 'folderOpenOs',
      onSelect: () => void handleReveal(project, entry.relativePath, entry.isDirectory)
    }
  )

  if (entry.isDirectory) {
    items.push(
      {
        type: 'item',
        label: '하위 폴더 모두 접기',
        icon: 'collapse',
        onSelect: () => collapseSubtree(project, entry.relativePath)
      },
      {
        type: 'item',
        label: '새로고침',
        icon: 'refresh',
        onSelect: () => void refreshProjectDir(project, entry.relativePath)
      }
    )
  }

  items.push(
    { type: 'sep' },
    {
      type: 'item',
      label: '이름 바꾸기',
      icon: 'rename',
      shortcut: 'F2',
      onSelect: () => startInlineRename(project, entry)
    },
    {
      type: 'item',
      label: '휴지통으로 이동',
      icon: 'trash',
      shortcut: 'Del',
      danger: true,
      onSelect: () => requestDeleteConfirm(project, entry)
    }
  )

  return items
}

function openContextMenu(
  event: MouseEvent,
  target: ContextTarget,
  anchorEl: HTMLElement
): void {
  event.preventDefault()
  event.stopPropagation()
  closeContextMenu()

  contextTarget = target
  anchorEl.setAttribute('data-context-target', 'true')

  const items = buildContextMenuItems(target)
  menuEl.innerHTML = ''
  for (const item of items) {
    if (item.type === 'sep') {
      const sep = document.createElement('div')
      sep.className = 'menu-sep'
      menuEl.appendChild(sep)
      continue
    }

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.role = 'menuitem'
    btn.className = item.danger ? 'menu-item danger' : 'menu-item'
    btn.disabled = Boolean(item.disabled)

    const left = document.createElement('span')
    left.className = 'menu-item-left'
    left.appendChild(makeIcon(item.icon))
    const labelSpan = document.createElement('span')
    labelSpan.textContent = item.label
    left.appendChild(labelSpan)
    btn.appendChild(left)

    if (item.shortcut) {
      const sc = document.createElement('span')
      sc.className = 'menu-shortcut'
      sc.textContent = item.shortcut
      btn.appendChild(sc)
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      closeContextMenu()
      item.onSelect()
    })
    menuEl.appendChild(btn)
  }

  menuEl.style.left = '0px'
  menuEl.style.top = '0px'
  menuEl.hidden = false

  // 사이드바 폭/높이 경계를 넘지 않도록 좌표 보정
  const rect = menuEl.getBoundingClientRect()
  const pad = 6
  const maxX = Math.max(pad, window.innerWidth - rect.width - pad)
  const maxY = Math.max(pad, window.innerHeight - rect.height - pad)
  const x = Math.min(Math.max(event.clientX, pad), maxX)
  const y = Math.min(Math.max(event.clientY, pad), maxY)
  menuEl.style.left = `${x}px`
  menuEl.style.top = `${y}px`
}

function renderModal(): void {
  if (!deleteConfirm && !moveConfirm) {
    modalBackdropEl.hidden = true
    modalBackdropEl.innerHTML = ''
    return
  }

  modalBackdropEl.innerHTML = ''

  // 1) 프로젝트 간 드래그앤드롭 이동/복사 확인 모달
  if (moveConfirm) {
    const pending = moveConfirm
    const modal = document.createElement('div')
    modal.className = 'modal'
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')

    const h3 = document.createElement('h3')
    h3.textContent = '다른 프로젝트로 이동 또는 복사'
    modal.appendChild(h3)

    const srcBox = document.createElement('div')
    srcBox.className = 'modal-target'
    srcBox.textContent = `${pending.sourceProject.name}/${pending.sourceEntry.relativePath}`
    modal.appendChild(srcBox)

    const arrow = document.createElement('div')
    arrow.className = 'modal-arrow'
    arrow.textContent = '↓'
    modal.appendChild(arrow)

    const dstBox = document.createElement('div')
    dstBox.className = 'modal-target'
    dstBox.textContent = pending.targetDirRelativePath
      ? `${pending.targetProject.name}/${pending.targetDirRelativePath}/`
      : `${pending.targetProject.name} (루트)`
    modal.appendChild(dstBox)

    const desc = document.createElement('p')
    desc.textContent =
      '이동하면 원본 프로젝트에서 항목이 제거됩니다. 원본을 유지하려면 복사를 선택하세요. (드래그 시 Ctrl 키를 누르면 바로 복사됩니다)'
    modal.appendChild(desc)

    const actions = document.createElement('div')
    actions.className = 'modal-actions'

    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'btn'
    cancelBtn.textContent = '취소'
    cancelBtn.addEventListener('click', () => {
      moveConfirm = null
      renderModal()
    })

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'btn'
    copyBtn.textContent = '복사'
    copyBtn.addEventListener('click', () => {
      const data = moveConfirm
      moveConfirm = null
      renderModal()
      if (data) void executeMove({ ...data, mode: 'copy' })
    })

    const moveBtn = document.createElement('button')
    moveBtn.type = 'button'
    moveBtn.className = 'btn primary'
    moveBtn.textContent = '이동'
    moveBtn.addEventListener('click', () => {
      const data = moveConfirm
      moveConfirm = null
      renderModal()
      if (data) void executeMove({ ...data, mode: 'move' })
    })

    actions.append(cancelBtn, copyBtn, moveBtn)
    modal.appendChild(actions)
    modalBackdropEl.appendChild(modal)
    modalBackdropEl.hidden = false
    moveBtn.focus()
    return
  }

  // 2) 삭제 확인 모달
  const pending = deleteConfirm!
  const modal = document.createElement('div')
  modal.className = 'modal'
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')

  const h3 = document.createElement('h3')
  h3.textContent = pending.permanentFallback
    ? '영구 삭제 확인'
    : pending.isDirectory
      ? '폴더를 휴지통으로 이동할까요?'
      : '파일을 휴지통으로 이동할까요?'
  modal.appendChild(h3)

  const targetBox = document.createElement('div')
  targetBox.className = 'modal-target'
  targetBox.textContent = `${pending.project.name}/${pending.relativePath}`
  modal.appendChild(targetBox)

  const desc = document.createElement('p')
  desc.textContent = pending.permanentFallback
    ? `${pending.reason ?? '휴지통으로 이동할 수 없습니다.'} 계속하면 실제 프로젝트에서 영구 삭제되며 되돌릴 수 없습니다.`
    : '실제 프로젝트 폴더의 항목이 시스템 휴지통으로 이동됩니다.'
  modal.appendChild(desc)

  const actions = document.createElement('div')
  actions.className = 'modal-actions'

  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'btn'
  cancelBtn.textContent = '취소'
  cancelBtn.addEventListener('click', () => {
    deleteConfirm = null
    renderModal()
  })

  const confirmBtn = document.createElement('button')
  confirmBtn.type = 'button'
  confirmBtn.className = 'btn danger'
  confirmBtn.textContent = pending.permanentFallback ? '영구 삭제' : '휴지통으로 이동'
  confirmBtn.addEventListener('click', () => {
    confirmBtn.disabled = true
    void executeDelete()
  })

  actions.append(cancelBtn, confirmBtn)
  modal.appendChild(actions)
  modalBackdropEl.appendChild(modal)
  modalBackdropEl.hidden = false
  confirmBtn.focus()
}

// === 트리 렌더링 ===

function hasMatchingEntry(
  projectPath: string,
  relativePath: string,
  normalizedQuery: string
): boolean {
  const cached = dirCache[cacheKey(projectPath, relativePath)]
  if (!cached) return false
  for (const entry of cached.entries) {
    if (entry.name.toLowerCase().includes(normalizedQuery)) return true
    if (entry.isDirectory && hasMatchingEntry(projectPath, entry.relativePath, normalizedQuery)) {
      return true
    }
  }
  return false
}

function buildInlineInputRow(
  icon: IconKey,
  depth: number,
  initialValue: string,
  placeholder: string
): HTMLElement {
  const row = document.createElement('div')
  row.className = 'inline-edit-row'
  row.style.paddingLeft = `${depth * 14 + 22}px`

  row.appendChild(makeIcon(icon))

  const input = document.createElement('input')
  input.id = 'inline-edit-input'
  input.className = 'inline-input'
  input.type = 'text'
  input.value = initialValue
  input.placeholder = placeholder

  let finished = false
  const finish = (commit: boolean) => {
    if (finished) return
    finished = true
    if (commit) {
      void commitInlineEdit(input.value)
    } else {
      inlineEdit = null
      render()
    }
  }

  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      finish(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      finish(false)
    }
  })
  input.addEventListener('blur', () => finish(false))

  row.appendChild(input)
  return row
}

function renderDirectoryChildren(
  container: HTMLElement,
  project: LinkedProject,
  parentRelPath: string,
  depth: number,
  normalizedQuery: string
): void {
  const expanded = getExpandedSet(project.id)

  // 새 파일/폴더 인라인 입력 행이 이 디렉터리에 속하면 최상단에 표시
  if (
    inlineEdit &&
    inlineEdit.mode === 'create' &&
    inlineEdit.projectId === project.id &&
    inlineEdit.parentRelativePath === parentRelPath
  ) {
    container.appendChild(
      buildInlineInputRow(
        inlineEdit.kind === 'folder' ? 'folder' : 'file',
        depth,
        '',
        inlineEdit.kind === 'folder' ? '새 폴더 이름 (Enter)' : '새 파일 이름 (Enter)'
      )
    )
  }

  const key = cacheKey(project.path, parentRelPath)
  const cached = dirCache[key]
  const isDirLoading = loadingDirs.has(key)

  if (isDirLoading && !cached) {
    const row = document.createElement('div')
    row.className = 'tree-info-row'
    row.style.paddingLeft = `${depth * 14 + 22}px`
    row.textContent = '불러오는 중...'
    container.appendChild(row)
    return
  }

  if (cached?.error) {
    const row = document.createElement('div')
    row.className = 'tree-info-row'
    row.style.paddingLeft = `${depth * 14 + 22}px`
    row.textContent = cached.error
    container.appendChild(row)
    return
  }

  const entries = cached?.entries ?? []
  let shownCount = 0

  for (const entry of entries) {
    if (normalizedQuery) {
      const selfMatch = entry.name.toLowerCase().includes(normalizedQuery)
      const childMatch =
        entry.isDirectory && hasMatchingEntry(project.path, entry.relativePath, normalizedQuery)
      if (!selfMatch && !childMatch) continue
    }
    shownCount += 1

    // 이름 바꾸기 인라인 편집 중인 항목이면 입력 행으로 대체
    if (
      inlineEdit &&
      inlineEdit.mode === 'rename' &&
      inlineEdit.projectId === project.id &&
      inlineEdit.relativePath === entry.relativePath
    ) {
      container.appendChild(
        buildInlineInputRow(
          entry.isDirectory ? 'folder' : fileIconKey(entry.name),
          depth,
          inlineEdit.currentName,
          '새 이름 입력'
        )
      )
      continue
    }

    const isDirExpanded = entry.isDirectory && expanded.has(entry.relativePath)
    const row = document.createElement('div')
    row.className = 'tree-row'
    row.role = 'treeitem'
    row.tabIndex = 0
    row.draggable = true
    row.style.paddingLeft = `${depth * 14 + 6}px`

    const isSelected =
      selectedRow?.projectId === project.id && selectedRow.relativePath === entry.relativePath
    if (isSelected) row.setAttribute('data-selected', 'true')
    if (
      activeDrag &&
      activeDrag.project.id === project.id &&
      activeDrag.entry.relativePath === entry.relativePath
    ) {
      row.setAttribute('data-dragging', 'true')
    }
    if (
      contextTarget?.kind === 'entry' &&
      contextTarget.project.id === project.id &&
      contextTarget.entry.relativePath === entry.relativePath
    ) {
      row.setAttribute('data-context-target', 'true')
    }

    const slot = document.createElement('span')
    slot.className = 'tree-indent-slot'
    if (entry.isDirectory) {
      slot.appendChild(makeIcon('chevron', isDirExpanded ? 'chevron open' : 'chevron'))
    }
    row.appendChild(slot)

    row.appendChild(
      makeIcon(
        entry.isDirectory ? (isDirExpanded ? 'folderOpen' : 'folder') : fileIconKey(entry.name)
      )
    )

    const label = document.createElement('span')
    label.className = 'tree-label'
    label.textContent = entry.name
    label.title = entry.relativePath
    row.appendChild(label)

    if (entry.isSymlink) {
      const tag = document.createElement('span')
      tag.className = 'tree-tag'
      tag.textContent = '링크'
      row.appendChild(tag)
    }

    row.addEventListener('click', () => {
      closeContextMenu()
      selectedRow = {
        projectId: project.id,
        relativePath: entry.relativePath,
        isDirectory: entry.isDirectory
      }
      if (entry.isDirectory) {
        if (isDirExpanded) {
          expanded.delete(entry.relativePath)
          render()
        } else {
          expanded.add(entry.relativePath)
          void loadDirectory(project.path, entry.relativePath)
          render()
        }
      } else {
        render()
        void openProjectFile(project, entry.relativePath)
      }
    })

    row.addEventListener('contextmenu', (e) => {
      selectedRow = {
        projectId: project.id,
        relativePath: entry.relativePath,
        isDirectory: entry.isDirectory
      }
      openContextMenu(e, { kind: 'entry', project, entry }, row)
    })

    // 드래그 시작/종료: 파일 및 폴더 모두 드래그 가능 (같은 프로젝트 내 + 프로젝트 간 이동/복사)
    row.addEventListener('dragstart', (e) => {
      closeContextMenu()
      activeDrag = { project, entry }
      row.setAttribute('data-dragging', 'true')
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove'
        e.dataTransfer.setData(
          DND_MIME,
          JSON.stringify({ projectPath: project.path, relativePath: entry.relativePath })
        )
        e.dataTransfer.setData('text/plain', joinFullPath(project.path, entry.relativePath))
      }
    })

    row.addEventListener('dragend', () => {
      clearDragState()
    })

    // 폴더 행은 자기 자신으로 드롭(닫힌 폴더 호버 시 550ms 후 자동 펼침), 파일 행은 같은 부모 폴더로 드롭
    const dropDirRel = entry.isDirectory ? entry.relativePath : parentDirOf(entry.relativePath)
    bindDropTarget({
      el: row,
      targetProject: project,
      targetDirRelativePath: dropDirRel,
      ...(entry.isDirectory && !isDirExpanded
        ? {
            autoExpandKey: `dir:${project.id}:${entry.relativePath}`,
            onAutoExpand: () => {
              expanded.add(entry.relativePath)
              void loadDirectory(project.path, entry.relativePath)
              render()
            }
          }
        : {})
    })

    row.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault()
        startInlineRename(project, entry)
      } else if (e.key === 'Delete') {
        e.preventDefault()
        requestDeleteConfirm(project, entry)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (entry.isDirectory) {
          if (isDirExpanded) expanded.delete(entry.relativePath)
          else {
            expanded.add(entry.relativePath)
            void loadDirectory(project.path, entry.relativePath)
          }
          render()
        } else {
          void openProjectFile(project, entry.relativePath)
        }
      }
    })

    container.appendChild(row)

    if (isDirExpanded) {
      renderDirectoryChildren(container, project, entry.relativePath, depth + 1, normalizedQuery)
    }
  }

  if (cached && cached.truncatedCount > 0) {
    const info = document.createElement('div')
    info.className = 'tree-info-row'
    info.style.paddingLeft = `${depth * 14 + 22}px`
    info.textContent = `... 외 ${cached.truncatedCount}개 항목 생략됨`
    container.appendChild(info)
  } else if (shownCount === 0 && !inlineEdit) {
    const empty = document.createElement('div')
    empty.className = 'tree-info-row'
    empty.style.paddingLeft = `${depth * 14 + 22}px`
    empty.textContent = normalizedQuery ? '일치하는 파일이 없습니다.' : '비어 있는 폴더입니다.'
    container.appendChild(empty)
  }
}

// === 전체 패널 렌더링 ===

function render(): void {
  // 검색어 입력 포커스 보존
  const activeId = document.activeElement?.id
  const activeSelStart =
    document.activeElement instanceof HTMLInputElement
      ? document.activeElement.selectionStart
      : null
  const activeSelEnd =
    document.activeElement instanceof HTMLInputElement ? document.activeElement.selectionEnd : null

  const prevScrollTop = appEl.querySelector('.content')?.scrollTop ?? 0
  appEl.innerHTML = ''

  const selectedBot = state?.selectedBot ?? null
  const bots = state?.bots ?? []
  const projects = state?.projects ?? []
  const availableWorkspaces = state?.availableWorkspaces ?? []
  const showHidden = showHiddenOverride ?? state?.showHiddenFiles ?? false
  const openIds = selectedBot ? openProjectsByBot[selectedBot.botKey] ?? [] : []

  // 1) 상단 헤더
  const header = document.createElement('div')
  header.className = 'header'

  const titleWrap = document.createElement('div')
  titleWrap.className = 'header-title'
  const h1 = document.createElement('h1')
  h1.textContent = selectedBot ? selectedBot.name : 'Bot Projects'
  const badge = document.createElement('span')
  badge.className = projects.length > 0 ? 'badge accent' : 'badge'
  badge.textContent = String(projects.length)
  titleWrap.append(h1, badge)

  const headerActions = document.createElement('div')
  headerActions.className = 'header-actions'

  const hiddenBtn = document.createElement('button')
  hiddenBtn.type = 'button'
  hiddenBtn.className = showHidden ? 'icon-btn active' : 'icon-btn'
  hiddenBtn.title = showHidden ? '숨김 파일 표시 중 (클릭해 숨기기)' : '숨김 파일 숨김 (클릭해 표시)'
  hiddenBtn.appendChild(makeIcon(showHidden ? 'eye' : 'eyeOff'))
  hiddenBtn.addEventListener('click', () => {
    showHiddenOverride = !showHidden
    void refreshState({ clearCache: true })
  })

  const refreshBtn = document.createElement('button')
  refreshBtn.type = 'button'
  refreshBtn.className = 'icon-btn'
  refreshBtn.title = '연결 프로젝트 및 폴더 목록 새로고침'
  refreshBtn.appendChild(makeIcon('refresh'))
  refreshBtn.addEventListener('click', () => void refreshState({ clearCache: true }))

  headerActions.append(hiddenBtn, refreshBtn)

  if (selectedBot) {
    const addBtn = document.createElement('button')
    addBtn.type = 'button'
    addBtn.className = showAddDrawer ? 'icon-btn active' : 'icon-btn'
    addBtn.title = showAddDrawer ? '추가 창 닫기' : '이 봇에 프로젝트 수동 추가'
    addBtn.appendChild(makeIcon(showAddDrawer ? 'close' : 'plus'))
    addBtn.addEventListener('click', () => {
      showAddDrawer = !showAddDrawer
      render()
    })
    headerActions.appendChild(addBtn)
  }

  header.append(titleWrap, headerActions)
  appEl.appendChild(header)

  // 2) 보조 컨트롤 영역
  const toolbar = document.createElement('div')
  toolbar.className = 'toolbar-section'

  // 비-봇 워크스페이스일 때 봇 선택 및 봇으로 돌아가기 바
  if (state && !state.isBotWorkspace && bots.length > 0) {
    const bar = document.createElement('div')
    bar.className = 'context-bar'

    const top = document.createElement('div')
    top.className = 'context-bar-top'
    const lbl = document.createElement('span')
    lbl.className = 'muted-label'
    lbl.textContent = '봇 컨텍스트 전환'
    top.appendChild(lbl)

    if (selectedBot) {
      const backBtn = document.createElement('button')
      backBtn.type = 'button'
      backBtn.className = 'btn'
      backBtn.appendChild(makeIcon('bot'))
      const backText = document.createElement('span')
      backText.textContent = '봇으로 돌아가기'
      backBtn.appendChild(backText)
      backBtn.addEventListener('click', () => void focusWorkspace(selectedBot.botKey))
      top.appendChild(backBtn)
    }
    bar.appendChild(top)

    if (bots.length > 1) {
      const botSelect = document.createElement('select')
      botSelect.className = 'select'
      botSelect.setAttribute('aria-label', '대상 봇 선택')
      for (const b of bots) {
        const opt = document.createElement('option')
        opt.value = b.botKey
        opt.textContent = b.name
        if (b.botKey === selectedBot?.botKey) opt.selected = true
        botSelect.appendChild(opt)
      }
      botSelect.addEventListener('change', () => void refreshState({ botKey: botSelect.value }))
      bar.appendChild(botSelect)
    }
    toolbar.appendChild(bar)
  }

  if (errorMessage) {
    const errBox = document.createElement('div')
    errBox.className = 'notice error'
    const txt = document.createElement('span')
    txt.textContent = errorMessage
    const closeErr = document.createElement('button')
    closeErr.type = 'button'
    closeErr.className = 'icon-btn'
    closeErr.appendChild(makeIcon('close'))
    closeErr.addEventListener('click', () => {
      errorMessage = null
      render()
    })
    errBox.append(txt, closeErr)
    toolbar.appendChild(errBox)
  }

  if (state?.dbNotice) {
    const noticeBox = document.createElement('div')
    noticeBox.className = 'notice'
    noticeBox.textContent = state.dbNotice
    toolbar.appendChild(noticeBox)
  }

  // 수동 추가 드로어
  if (showAddDrawer && selectedBot) {
    const drawer = document.createElement('div')
    drawer.className = 'drawer'

    const dt = document.createElement('div')
    dt.className = 'drawer-title'
    dt.textContent = `${selectedBot.name}에 프로젝트 수동 추가`
    drawer.appendChild(dt)

    if (availableWorkspaces.length > 0) {
      const fg1 = document.createElement('div')
      fg1.className = 'field-group'
      const l1 = document.createElement('label')
      l1.className = 'field-label'
      l1.textContent = 'Orca 워크스페이스에서 선택'
      const sel = document.createElement('select')
      sel.className = 'select'
      const placeholderOpt = document.createElement('option')
      placeholderOpt.value = ''
      placeholderOpt.textContent = '워크스페이스를 선택하세요...'
      sel.appendChild(placeholderOpt)
      for (const ws of availableWorkspaces) {
        const opt = document.createElement('option')
        opt.value = ws.workspaceId
        opt.textContent = ws.branch ? `${ws.name} (${ws.branch})` : ws.name
        if (ws.workspaceId === selectedAddWorkspaceId) opt.selected = true
        sel.appendChild(opt)
      }
      sel.addEventListener('change', () => {
        selectedAddWorkspaceId = sel.value
        render()
      })
      const btn1 = document.createElement('button')
      btn1.type = 'button'
      btn1.className = 'btn primary'
      btn1.disabled = !selectedAddWorkspaceId || isSubmittingAdd
      btn1.textContent = '선택한 워크스페이스 추가'
      btn1.addEventListener('click', () => void handleAddWorkspace())
      fg1.append(l1, sel, btn1)
      drawer.appendChild(fg1)
    } else {
      const noWs = document.createElement('span')
      noWs.className = 'muted-label'
      noWs.textContent = '추가 가능한 로컬 Orca 워크스페이스가 모두 연결되어 있습니다.'
      drawer.appendChild(noWs)
    }

    const div = document.createElement('div')
    div.className = 'divider'
    drawer.appendChild(div)

    const fg2 = document.createElement('div')
    fg2.className = 'field-group'
    const l2 = document.createElement('label')
    l2.className = 'field-label'
    l2.textContent = '로컬 폴더 경로 직접 입력'
    const pathInput = document.createElement('input')
    pathInput.id = 'custom-path-input'
    pathInput.className = 'input'
    pathInput.type = 'text'
    pathInput.placeholder = '~/projects/my-app'
    pathInput.value = customPathInput
    pathInput.addEventListener('input', () => {
      customPathInput = pathInput.value
      btn2.disabled = !customPathInput.trim() || isSubmittingAdd
    })
    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && customPathInput.trim()) {
        e.preventDefault()
        void handleAddCustomPath()
      }
    })
    const btn2 = document.createElement('button')
    btn2.type = 'button'
    btn2.className = 'btn'
    btn2.disabled = !customPathInput.trim() || isSubmittingAdd
    btn2.textContent = '폴더 경로 추가'
    btn2.addEventListener('click', () => void handleAddCustomPath())
    fg2.append(l2, pathInput, btn2)
    drawer.appendChild(fg2)

    toolbar.appendChild(drawer)
  }

  // 검색 입력
  if (projects.length > 0) {
    const searchInput = document.createElement('input')
    searchInput.id = 'search-input'
    searchInput.className = 'input'
    searchInput.type = 'search'
    searchInput.placeholder = '프로젝트·열린 파일 검색...'
    searchInput.value = searchQuery
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value
      render()
    })
    toolbar.appendChild(searchInput)
  }

  if (toolbar.childElementCount > 0) {
    appEl.appendChild(toolbar)
  }

  // 3) 본문: 프로젝트별 드롭다운 리스트
  const content = document.createElement('div')
  content.className = 'content'

  if (!state && isLoading) {
    const empty = document.createElement('div')
    empty.className = 'empty-state'
    const p = document.createElement('p')
    p.textContent = '연결된 프로젝트를 불러오는 중...'
    empty.appendChild(p)
    content.appendChild(empty)
  } else if (!selectedBot) {
    const empty = document.createElement('div')
    empty.className = 'empty-state'
    const h2 = document.createElement('h2')
    h2.textContent = '선택된 봇이 없습니다'
    const p = document.createElement('p')
    p.textContent =
      'Orca에서 봇을 선택하면 연결된 프로젝트 폴더가 여기에 프로젝트별 드롭다운으로 표시됩니다.'
    empty.append(h2, p)
    content.appendChild(empty)
  } else if (projects.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'empty-state'
    const h2 = document.createElement('h2')
    h2.textContent = '연결된 프로젝트가 없습니다'
    const p = document.createElement('p')
    p.textContent = `${selectedBot.name}에 자동 연결된 프로젝트가 없습니다. 상단 + 버튼으로 프로젝트를 수동 추가할 수 있습니다.`
    const addNow = document.createElement('button')
    addNow.type = 'button'
    addNow.className = 'btn primary'
    addNow.textContent = '프로젝트 추가'
    addNow.addEventListener('click', () => {
      showAddDrawer = true
      render()
    })
    empty.append(h2, p, addNow)
    content.appendChild(empty)
  } else {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    const visibleProjects = normalizedQuery
      ? projects.filter(
          (proj) =>
            proj.name.toLowerCase().includes(normalizedQuery) ||
            hasMatchingEntry(proj.path, '', normalizedQuery)
        )
      : projects

    if (visibleProjects.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'empty-state'
      const h2 = document.createElement('h2')
      h2.textContent = '일치하는 항목이 없습니다'
      const p = document.createElement('p')
      p.textContent = '검색어를 지우거나 프로젝트 드롭다운을 펼쳐 내부 폴더를 불러와 보세요.'
      empty.append(h2, p)
      content.appendChild(empty)
    } else {
      for (const project of visibleProjects) {
        const isOpen = openIds.includes(project.id)
        const card = document.createElement('div')
        card.className = 'project-card'

        const projHeader = document.createElement('div')
        projHeader.className = 'project-header'
        projHeader.title = `${project.path} (챗창으로 드래그하여 경로 입력)`
        if (contextTarget?.kind === 'project' && contextTarget.project.id === project.id) {
          projHeader.setAttribute('data-context-target', 'true')
        }
        bindProjectPathDrag(projHeader, project.path)

        projHeader.appendChild(makeIcon('chevron', isOpen ? 'chevron open' : 'chevron'))
        projHeader.appendChild(makeIcon(isOpen ? 'folderOpen' : 'folder'))

        const meta = document.createElement('div')
        meta.className = 'project-meta'
        const nameEl = document.createElement('div')
        nameEl.className = 'project-name'
        nameEl.textContent = project.name
        const subParts: string[] = []
        if (project.branch) subParts.push(project.branch)
        subParts.push(project.source === 'auto' ? '자동' : '수동')
        if (!project.exists) subParts.push('경로 없음')
        if (!project.workspaceId) subParts.push('외부 폴더')
        const subEl = document.createElement('div')
        subEl.className = 'project-sub'
        subEl.textContent = subParts.join(' · ')
        meta.append(nameEl, subEl)
        projHeader.appendChild(meta)

        const actions = document.createElement('div')
        actions.className = 'project-actions'

        if (project.exists) {
          const nfBtn = document.createElement('button')
          nfBtn.type = 'button'
          nfBtn.className = 'icon-btn'
          nfBtn.title = '루트에 새 파일 만들기'
          nfBtn.appendChild(makeIcon('newFile'))
          nfBtn.addEventListener('click', (e) => {
            e.stopPropagation()
            void startInlineCreate(project, '', 'file')
          })

          const ndBtn = document.createElement('button')
          ndBtn.type = 'button'
          ndBtn.className = 'icon-btn'
          ndBtn.title = '루트에 새 폴더 만들기'
          ndBtn.appendChild(makeIcon('newFolder'))
          ndBtn.addEventListener('click', (e) => {
            e.stopPropagation()
            void startInlineCreate(project, '', 'folder')
          })

          const rfBtn = document.createElement('button')
          rfBtn.type = 'button'
          rfBtn.className = 'icon-btn'
          rfBtn.title = '폴더 새로고침'
          rfBtn.appendChild(makeIcon('refresh'))
          rfBtn.addEventListener('click', (e) => {
            e.stopPropagation()
            void refreshProjectDir(project)
          })
          actions.append(nfBtn, ndBtn, rfBtn)
        }

        if (project.workspaceId) {
          const goBtn = document.createElement('button')
          goBtn.type = 'button'
          goBtn.className = 'icon-btn'
          goBtn.title = '이 프로젝트 워크스페이스로 이동'
          goBtn.appendChild(makeIcon('external'))
          goBtn.addEventListener('click', (e) => {
            e.stopPropagation()
            void focusWorkspace(project.workspaceId!)
          })
          actions.appendChild(goBtn)
        }

        if (project.source === 'manual' && project.manualId) {
          const delBtn = document.createElement('button')
          delBtn.type = 'button'
          delBtn.className = 'icon-btn danger'
          delBtn.title = '수동 연결 해제 (실제 폴더는 삭제되지 않음)'
          delBtn.appendChild(makeIcon('trash'))
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation()
            void handleRemoveManual(selectedBot.botKey, project.manualId!)
          })
          actions.appendChild(delBtn)
        }

        projHeader.appendChild(actions)
        projHeader.addEventListener('click', () => {
          closeContextMenu()
          toggleProjectOpen(selectedBot.botKey, project)
        })
        projHeader.addEventListener('contextmenu', (e) => {
          openContextMenu(e, { kind: 'project', project }, projHeader)
        })
        // 프로젝트 드롭다운 헤더로 드롭 시 프로젝트 루트로 이동/복사 (접힌 프로젝트 위 550ms 호버 시 자동 펼침)
        bindDropTarget({
          el: projHeader,
          targetProject: project,
          targetDirRelativePath: '',
          ...(!isOpen && project.exists
            ? {
                autoExpandKey: `proj:${project.id}`,
                onAutoExpand: () => {
                  toggleProjectOpen(selectedBot.botKey, project)
                }
              }
            : {})
        })
        card.appendChild(projHeader)

        if (isOpen) {
          const body = document.createElement('div')
          body.className = 'project-body'
          bindDropTarget({
            el: body,
            targetProject: project,
            targetDirRelativePath: ''
          })

          const pathBar = document.createElement('div')
          pathBar.className = 'project-path-bar'
          pathBar.textContent = compactPath(project.path)
          pathBar.title = `${project.path} (챗창으로 드래그하여 경로 입력)`
          bindProjectPathDrag(pathBar, project.path)
          body.appendChild(pathBar)

          if (!project.exists) {
            const missing = document.createElement('div')
            missing.className = 'tree-info-row'
            missing.textContent = '로컬 디스크에서 폴더를 찾을 수 없습니다.'
            body.appendChild(missing)
          } else {
            const treeList = document.createElement('div')
            treeList.className = 'tree-list'
            treeList.role = 'tree'
            treeList.setAttribute('aria-label', `${project.name} 파일 트리`)
            renderDirectoryChildren(treeList, project, '', 0, normalizedQuery)
            body.appendChild(treeList)
          }
          card.appendChild(body)
        }

        content.appendChild(card)
      }
    }
  }

  appEl.appendChild(content)
  content.scrollTop = prevScrollTop

  // 검색창·경로입력창 타이핑 포커스 유지
  if (activeId === 'search-input' || activeId === 'custom-path-input') {
    const restored = document.getElementById(activeId) as HTMLInputElement | null
    if (restored) {
      restored.focus()
      if (activeSelStart !== null && activeSelEnd !== null) {
        restored.setSelectionRange(activeSelStart, activeSelEnd)
      }
    }
  }
}

// === 전역 이벤트 바인딩 ===

document.addEventListener('click', () => closeContextMenu())
modalBackdropEl.addEventListener('click', (e) => {
  if (e.target === modalBackdropEl && (deleteConfirm || moveConfirm)) {
    deleteConfirm = null
    moveConfirm = null
    renderModal()
  }
})
document.addEventListener('contextmenu', (e) => {
  if (!(e.target instanceof Element) || !e.target.closest('.tree-row, .project-header')) {
    closeContextMenu()
  }
})
window.addEventListener('blur', () => {
  closeContextMenu()
  clearDragState()
})
document.addEventListener('dragend', () => clearDragState())
document.addEventListener('drop', (e) => {
  if (activeDrag) {
    e.preventDefault()
    clearDragState()
  }
})
window.addEventListener('resize', () => closeContextMenu())
document.addEventListener(
  'scroll',
  () => closeContextMenu(),
  true
)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!menuEl.hidden) {
      closeContextMenu()
    } else if (deleteConfirm || moveConfirm) {
      deleteConfirm = null
      moveConfirm = null
      renderModal()
    } else if (activeDrag) {
      clearDragState()
    }
  }
})

// Orca 호스트 이벤트 구독 및 초기화
async function boot(): Promise<void> {
  await loadPersistedOpenProjects()

  orca.on('workspace.changed', () => {
    void refreshState({ resetOverride: true })
  })
  orca.plugin.on('state.invalidated', () => {
    void refreshState()
  })
  orca.settings.onDidChange(() => {
    showHiddenOverride = null
    void refreshState({ clearCache: true })
  })

  await refreshState()
}

void boot()
