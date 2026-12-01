// 패널(src/panel.ts)과 워커(src/worker.ts)가 공유하는 요청·이벤트 계약 정의
export type BotSummary = {
  /** 봇 폴더 워크스페이스 키 (예: folder:<folderWorkspaceId>) */
  botKey: string
  /** 봇 고유 ID */
  botId: string
  /** 봇 표시 이름 */
  name: string
  /** 봇 홈 디렉터리 절대 경로 */
  folderPath: string
}

export type LinkedProject = {
  /** 프로젝트 항목 고유 키 (봇 내 중복 방지) */
  id: string
  /** 표시 이름 */
  name: string
  /** 로컬 절대 경로 */
  path: string
  /** Orca 워크스페이스 ID (workspace.open / editor.open 대상; 미등록 외부 폴더면 null) */
  workspaceId: string | null
  /** Git 브랜치명 (일반 폴더면 null) */
  branch: string | null
  /** 자동 연결(profile-state.db) vs 수동 추가(storage) */
  source: 'auto' | 'manual'
  /** 수동 항목 삭제용 저장 ID */
  manualId?: string
  /** 워크스페이스 루트 대비 하위 경로 접두사 (특정 하위 폴더를 직접 추가한 경우) */
  workspaceRelativePrefix?: string
  /** 경로 실제 존재 여부 */
  exists: boolean
}

export type AvailableWorkspace = {
  workspaceId: string
  name: string
  project: string | null
  path: string
  branch: string | null
  kind: 'worktree' | 'folder'
}

export type BotProjectsState = {
  /** 현재 Orca에서 포커스된 워크스페이스 ID */
  activeWorkspaceId: string | null
  /** 현재 활성 워크스페이스가 봇 페이지인지 여부 */
  isBotWorkspace: boolean
  /** 현재 화면에서 선택된 대상 봇 */
  selectedBot: BotSummary | null
  /** 로컬 Orca에 등록된 전체 봇 목록 */
  bots: BotSummary[]
  /** 선택된 봇에 연결된 프로젝트 목록 (자동 + 수동 병합) */
  projects: LinkedProject[]
  /** 수동 추가 드롭다운에 표시할 로컬 Orca 워크스페이스 목록 */
  availableWorkspaces: AvailableWorkspace[]
  /** 숨김 파일 표시 여부 */
  showHiddenFiles: boolean
  /** 자동 연결 DB 읽기 상태 안내 메시지 (정상이면 null) */
  dbNotice: string | null
}

export type DirEntry = {
  /** 디렉터리 기준 파일/폴더명 */
  name: string
  /** 프로젝트 루트 기준 POSIX 상대 경로 */
  relativePath: string
  /** 디렉터리 여부 */
  isDirectory: boolean
  /** 심볼릭 링크 여부 */
  isSymlink: boolean
}

export type DirListOutput = {
  entries: DirEntry[]
  /** 항목 수 제한으로 생략된 개수 */
  truncatedCount: number
  /** 읽기 실패 시 안내 메시지 */
  error?: string
}

export type ActionResult = {
  ok: boolean
  error?: string
}

export {}

declare module 'orca' {
  interface PluginRequests {
    /** 현재 봇/워크스페이스 컨텍스트와 연결 프로젝트 목록 조회 */
    'state.get': {
      input?: { botKey?: string | null; showHiddenOverride?: boolean }
      output: BotProjectsState
    }
    /** 특정 프로젝트 내부 디렉터리의 1단계 항목 지연 조회 */
    'dir.list': {
      input: { projectPath: string; relativePath: string; showHidden?: boolean }
      output: DirListOutput
    }
    /** 파일 클릭 시 해당 프로젝트 워크스페이스로 전환하고 Orca 에디터로 열기 */
    'file.open': {
      input: {
        workspaceId: string | null
        projectPath: string
        relativePath: string
        workspaceRelativePrefix?: string
      }
      output: ActionResult
    }
    /** 특정 워크스페이스(프로젝트 또는 봇)로 바로 전환 */
    'workspace.focus': {
      input: { workspaceId: string }
      output: ActionResult
    }
    /** 선택된 봇에 프로젝트(Orca 워크스페이스 또는 로컬 폴더 경로) 수동 추가 */
    'manual.add': {
      input: {
        botKey: string
        workspaceId?: string
        customPath?: string
        displayName?: string
      }
      output: ActionResult & { state?: BotProjectsState }
    }
    /** 선택된 봇에서 수동 추가한 프로젝트 연결 해제 */
    'manual.remove': {
      input: { botKey: string; manualId: string }
      output: ActionResult & { state?: BotProjectsState }
    }
    /** 우클릭 메뉴: 새 파일 또는 새 폴더 생성 */
    'fs.create': {
      input: {
        projectPath: string
        parentRelativePath: string
        name: string
        kind: 'file' | 'folder'
      }
      output: ActionResult & { relativePath?: string }
    }
    /** 우클릭 메뉴: 파일/폴더 이름 바꾸기 */
    'fs.rename': {
      input: {
        projectPath: string
        relativePath: string
        newName: string
      }
      output: ActionResult & { newRelativePath?: string }
    }
    /** 우클릭 메뉴: 파일/폴더 복제 */
    'fs.duplicate': {
      input: {
        projectPath: string
        relativePath: string
      }
      output: ActionResult & { newRelativePath?: string; newName?: string }
    }
    /** 우클릭 메뉴: 파일/폴더 삭제 (기본 휴지통 이동, 실패 시 영구 삭제 확인) */
    'fs.delete': {
      input: {
        projectPath: string
        relativePath: string
        permanent?: boolean
      }
      output: ActionResult & { trashFailed?: boolean }
    }
    /** 우클릭 메뉴: OS 파일 관리자에서 열기 */
    'fs.reveal': {
      input: {
        projectPath: string
        relativePath: string
        isDirectory: boolean
      }
      output: ActionResult
    }
    /** 드래그앤드롭: 같은 프로젝트 내 또는 프로젝트 간 파일/폴더 이동·복사 */
    'fs.move': {
      input: {
        sourceProjectPath: string
        sourceRelativePath: string
        targetProjectPath: string
        targetDirRelativePath: string
        mode?: 'move' | 'copy'
      }
      output: ActionResult & {
        newRelativePath?: string
        newName?: string
        moved?: boolean
      }
    }
  }

  interface PluginPanelEvents {
    /** 워커에서 워크스페이스 변경·수동 편집 발생 시 패널 갱신 알림 */
    'state.invalidated': { reason: string }
  }
}
