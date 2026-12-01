// 워커 통합 단위 테스트: 임시 SQLite DB + 임시 프로젝트 폴더 + mockHost 검증
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Fixture = {
  rootDir: string
  dbPath: string
  projADir: string
  projBDir: string
  projBSubDir: string
  botKey: string
  wsAId: string
  wsBId: string
  cleanup: () => void
}

/** 임시 profile-state.db와 프로젝트 폴더 픽스처 생성 */
function createFixture(): Fixture {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'orca-bot-projects-test-'))
  const projADir = path.join(rootDir, 'AlphaProject')
  const projBDir = path.join(rootDir, 'BetaProject')
  const projBSubDir = path.join(projBDir, 'packages', 'web')
  const botDir = path.join(rootDir, 'bots', 'my-bot')

  mkdirSync(path.join(projADir, 'src'), { recursive: true })
  mkdirSync(path.join(projADir, 'node_modules', 'pkg'), { recursive: true })
  mkdirSync(projBSubDir, { recursive: true })
  mkdirSync(botDir, { recursive: true })

  writeFileSync(path.join(projADir, 'README.md'), '# Alpha\n')
  writeFileSync(path.join(projADir, '.env'), 'SECRET=1\n')
  writeFileSync(path.join(projADir, 'src', 'index.ts'), 'export const x = 1\n')
  writeFileSync(path.join(projBSubDir, 'app.tsx'), 'export default function App() {}\n')

  const botFolderId = 'bot-folder-111'
  const botKey = `folder:${botFolderId}`
  const wsAId = `repo-a::${projADir}`
  const wsBId = `repo-b::${projBDir}`
  const dbPath = path.join(rootDir, 'profile-state.db')

  const docs: Record<string, unknown> = {
    bots: [
      {
        id: 'bot-uuid-1',
        name: 'TestBot',
        folder: 'my-bot',
        folderWorkspaceId: botFolderId,
        sidebarOrder: 1
      }
    ],
    folderWorkspaces: [
      { id: botFolderId, name: 'TestBot', folderPath: botDir }
    ],
    repos: [
      { id: 'repo-a', path: projADir, displayName: 'AlphaProject', kind: 'git' },
      { id: 'repo-b', path: projBDir, displayName: 'BetaProject', kind: 'git' }
    ],
    workspaceLineageByChildKey: {
      [`worktree:${wsAId}`]: {
        childWorkspaceKey: `worktree:${wsAId}`,
        parentWorkspaceKey: botKey,
        origin: 'manual',
        createdAt: 1000
      }
    }
  }

  // python3 sqlite3로 테스트용 profile-state.db 생성
  const py = `
import json, sqlite3, sys
db_path, docs_json = sys.argv[1], sys.argv[2]
docs = json.loads(docs_json)
conn = sqlite3.connect(db_path)
conn.execute("""
CREATE TABLE profile_state_documents (
  domain TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL,
  domain_version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  content_hash TEXT NOT NULL
)
""")
for k, v in docs.items():
  conn.execute(
    "INSERT INTO profile_state_documents VALUES (?, ?, 1, 1, 1, 'hash')",
    (k, json.dumps(v, ensure_ascii=False)),
  )
conn.commit()
conn.close()
`
  execFileSync('python3', ['-c', py, dbPath, JSON.stringify(docs)])

  return {
    rootDir,
    dbPath,
    projADir,
    projBDir,
    projBSubDir,
    botKey,
    wsAId,
    wsBId,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true })
  }
}

test('profile-state.db 자동 연결 프로젝트를 읽고 수동 추가·제거 및 파일 열기가 동작한다', async () => {
  const fx = createFixture()
  try {
    const host = mockHost({
      capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
      settings: {
        profileDbPath: fx.dbPath,
        showHiddenFiles: false,
        excludePatterns: 'node_modules,.git'
      },
      results: {
        'workspace.readContext': {
          workspaceId: fx.botKey,
          branch: '',
          displayName: 'TestBot',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: fx.botKey,
              kind: 'folder',
              name: 'TestBot',
              path: path.join(fx.rootDir, 'bots', 'my-bot'),
              branch: null,
              hostId: 'local'
            },
            {
              id: fx.wsAId,
              kind: 'worktree',
              name: 'main',
              project: 'AlphaProject',
              projectId: 'repo:repo-a',
              path: fx.projADir,
              branch: 'refs/heads/main',
              hostId: 'local'
            },
            {
              id: fx.wsBId,
              kind: 'worktree',
              name: 'main',
              project: 'BetaProject',
              projectId: 'repo:repo-b',
              path: fx.projBDir,
              branch: 'refs/heads/dev',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'workspace.open': { opened: true },
        'editor.open': { opened: true }
      }
    })

    const worker = await mountWorker(main, {
      host,
      events: ['workspace.changed', 'workspace.created', 'workspace.removed']
    })

    // 1) 자동 연결 프로젝트 로드 확인
    const state1 = await worker.request('state.get')
    assert.equal(state1.isBotWorkspace, true)
    assert.equal(state1.selectedBot?.name, 'TestBot')
    assert.equal(state1.projects.length, 1)
    assert.equal(state1.projects[0].name, 'AlphaProject')
    assert.equal(state1.projects[0].source, 'auto')
    assert.equal(state1.projects[0].branch, 'main')
    assert.equal(state1.availableWorkspaces.length, 1)
    assert.equal(state1.availableWorkspaces[0].workspaceId, fx.wsBId)

    // 2) 디렉터리 지연 로딩: node_modules/.env 제외 및 폴더 우선 정렬
    const dirDefault = await worker.request('dir.list', {
      projectPath: fx.projADir,
      relativePath: ''
    })
    assert.deepEqual(
      dirDefault.entries.map((e) => e.name),
      ['src', 'README.md']
    )

    // 숨김 파일 표시 시 .env 포함 확인
    const dirWithHidden = await worker.request('dir.list', {
      projectPath: fx.projADir,
      relativePath: '',
      showHidden: true
    })
    assert.deepEqual(
      dirWithHidden.entries.map((e) => e.name),
      ['src', '.env', 'README.md']
    )

    // 경로 탈출(..) 차단 확인
    const escaped = await worker.request('dir.list', {
      projectPath: fx.projADir,
      relativePath: '../BetaProject'
    })
    assert.equal(escaped.entries.length, 0)
    assert.ok(escaped.error)

    // 3) 워크스페이스 기반 수동 추가 + 중복 방지
    const addWs = await worker.request('manual.add', {
      botKey: fx.botKey,
      workspaceId: fx.wsBId
    })
    assert.equal(addWs.ok, true)
    assert.equal(addWs.state?.projects.length, 2)
    assert.equal(addWs.state?.projects[1].source, 'manual')
    assert.equal(addWs.state?.projects[1].name, 'BetaProject')

    const dup = await worker.request('manual.add', {
      botKey: fx.botKey,
      workspaceId: fx.wsBId
    })
    assert.equal(dup.ok, false)

    // 4) 하위 폴더 경로 직접 추가 시 상위 워크스페이스 매핑 및 상대 경로 접두사 보존 확인
    const addSub = await worker.request('manual.add', {
      botKey: fx.botKey,
      customPath: fx.projBSubDir,
      displayName: 'Beta Web'
    })
    assert.equal(addSub.ok, true)
    const subProj = addSub.state?.projects.find((p) => p.name === 'Beta Web')
    assert.ok(subProj)
    assert.equal(subProj?.workspaceId, fx.wsBId)
    assert.equal(subProj?.workspaceRelativePrefix, 'packages/web')

    // 5) 파일 클릭 시 workspace.open -> editor.open 순서로 호출되는지 검증
    const openRes = await worker.request('file.open', {
      workspaceId: subProj!.workspaceId,
      projectPath: subProj!.path,
      relativePath: 'app.tsx',
      workspaceRelativePrefix: subProj!.workspaceRelativePrefix
    })
    assert.equal(openRes.ok, true)

    const wsOpenCalls = host.callsOf('workspace.open')
    const edOpenCalls = host.callsOf('editor.open')
    assert.equal(wsOpenCalls.length, 1)
    assert.deepEqual(wsOpenCalls[0], { workspaceId: fx.wsBId })
    assert.equal(edOpenCalls.length, 1)
    assert.deepEqual(edOpenCalls[0], {
      workspaceId: fx.wsBId,
      path: 'packages/web/app.tsx'
    })

    // 6) 수동 항목 제거 확인
    const removed = await worker.request('manual.remove', {
      botKey: fx.botKey,
      manualId: subProj!.manualId!
    })
    assert.equal(removed.ok, true)
    assert.equal(removed.state?.projects.length, 2)

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    fx.cleanup()
  }
})


test('우클릭 파일 메뉴 작업(생성·이름변경·복제·삭제·보안검증)이 안전하게 동작한다', async () => {
  const fx = createFixture()
  try {
    const host = mockHost({
      capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
      settings: {
        profileDbPath: fx.dbPath,
        showHiddenFiles: true,
        excludePatterns: 'node_modules,.git'
      },
      results: {
        'workspace.readContext': {
          workspaceId: fx.botKey,
          branch: '',
          displayName: 'TestBot',
          terminals: []
        },
        'workspace.list': { workspaces: [], truncated: false }
      }
    })

    const worker = await mountWorker(main, {
      host,
      events: ['workspace.changed', 'workspace.created', 'workspace.removed']
    })

    // 1) 새 폴더 및 새 파일 생성
    const mkDir = await worker.request('fs.create', {
      projectPath: fx.projADir,
      parentRelativePath: 'src',
      name: 'utils',
      kind: 'folder'
    })
    assert.equal(mkDir.ok, true)
    assert.equal(mkDir.relativePath, 'src/utils')

    const mkFile = await worker.request('fs.create', {
      projectPath: fx.projADir,
      parentRelativePath: 'src/utils',
      name: 'helper.ts',
      kind: 'file'
    })
    assert.equal(mkFile.ok, true)
    assert.equal(mkFile.relativePath, 'src/utils/helper.ts')

    // 중복 이름 및 경로 탈출 차단
    const dupCreate = await worker.request('fs.create', {
      projectPath: fx.projADir,
      parentRelativePath: 'src/utils',
      name: 'helper.ts',
      kind: 'file'
    })
    assert.equal(dupCreate.ok, false)

    const escapeCreate = await worker.request('fs.create', {
      projectPath: fx.projADir,
      parentRelativePath: '',
      name: '../evil.txt',
      kind: 'file'
    })
    assert.equal(escapeCreate.ok, false)

    // 2) 복제 (1차: helper copy.ts, 2차: helper copy 2.ts)
    const copy1 = await worker.request('fs.duplicate', {
      projectPath: fx.projADir,
      relativePath: 'src/utils/helper.ts'
    })
    assert.equal(copy1.ok, true)
    assert.equal(copy1.newRelativePath, 'src/utils/helper copy.ts')

    const copy2 = await worker.request('fs.duplicate', {
      projectPath: fx.projADir,
      relativePath: 'src/utils/helper.ts'
    })
    assert.equal(copy2.ok, true)
    assert.equal(copy2.newRelativePath, 'src/utils/helper copy 2.ts')

    // 3) 이름 바꾸기 + 슬래시/루트 보호
    const ren = await worker.request('fs.rename', {
      projectPath: fx.projADir,
      relativePath: 'src/utils/helper copy.ts',
      newName: 'renamed.ts'
    })
    assert.equal(ren.ok, true)
    assert.equal(ren.newRelativePath, 'src/utils/renamed.ts')

    const badRen = await worker.request('fs.rename', {
      projectPath: fx.projADir,
      relativePath: 'src/utils/renamed.ts',
      newName: '../outside.ts'
    })
    assert.equal(badRen.ok, false)

    const rootDel = await worker.request('fs.delete', {
      projectPath: fx.projADir,
      relativePath: '',
      permanent: true
    })
    assert.equal(rootDel.ok, false)

    // 4) 영구 삭제 (테스트 환경에서 휴지통 오염 없이 임시 파일 정리)
    const delFile = await worker.request('fs.delete', {
      projectPath: fx.projADir,
      relativePath: 'src/utils/renamed.ts',
      permanent: true
    })
    assert.equal(delFile.ok, true)

    const dirAfter = await worker.request('dir.list', {
      projectPath: fx.projADir,
      relativePath: 'src/utils'
    })
    assert.deepEqual(
      dirAfter.entries.map((e) => e.name),
      ['helper copy 2.ts', 'helper.ts']
    )

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    fx.cleanup()
  }
})


test('드래그앤드롭 이동·복사(같은 프로젝트 내 및 프로젝트 간)와 안전 차단이 동작한다', async () => {
  const fx = createFixture()
  try {
    const host = mockHost({
      capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
      settings: {
        profileDbPath: fx.dbPath,
        showHiddenFiles: false,
        excludePatterns: 'node_modules,.git'
      },
      results: {
        'workspace.readContext': {
          workspaceId: fx.botKey,
          branch: '',
          displayName: 'TestBot',
          terminals: []
        },
        'workspace.list': { workspaces: [], truncated: false }
      }
    })

    const worker = await mountWorker(main, {
      host,
      events: ['workspace.changed', 'workspace.created', 'workspace.removed']
    })

    // 1) 같은 프로젝트 내 이동: src/index.ts -> 루트
    const sameMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projADir,
      sourceRelativePath: 'src/index.ts',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: '',
      mode: 'move'
    })
    assert.equal(sameMove.ok, true)
    assert.equal(sameMove.moved, true)
    assert.equal(sameMove.newRelativePath, 'index.ts')

    // 같은 부모 폴더로 재이동 시 no-op (moved: false)
    const noopMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projADir,
      sourceRelativePath: 'index.ts',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: '',
      mode: 'move'
    })
    assert.equal(noopMove.ok, true)
    assert.equal(noopMove.moved, false)

    // 2) 프로젝트 <-> 프로젝트 간 이동: AlphaProject/index.ts -> BetaProject/packages/web/
    const crossMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projADir,
      sourceRelativePath: 'index.ts',
      targetProjectPath: fx.projBDir,
      targetDirRelativePath: 'packages/web',
      mode: 'move'
    })
    assert.equal(crossMove.ok, true)
    assert.equal(crossMove.moved, true)
    assert.equal(crossMove.newRelativePath, 'packages/web/index.ts')

    const alphaRoot = await worker.request('dir.list', {
      projectPath: fx.projADir,
      relativePath: ''
    })
    assert.equal(
      alphaRoot.entries.some((e) => e.name === 'index.ts'),
      false
    )

    // 3) 프로젝트 간 복사 + 중복 이름 시 자동 넘버링(`index copy.ts`)
    const crossCopy1 = await worker.request('fs.move', {
      sourceProjectPath: fx.projBDir,
      sourceRelativePath: 'packages/web/index.ts',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: 'src',
      mode: 'copy'
    })
    assert.equal(crossCopy1.ok, true)
    assert.equal(crossCopy1.newRelativePath, 'src/index.ts')

    const crossCopy2 = await worker.request('fs.move', {
      sourceProjectPath: fx.projBDir,
      sourceRelativePath: 'packages/web/index.ts',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: 'src',
      mode: 'copy'
    })
    assert.equal(crossCopy2.ok, true)
    assert.equal(crossCopy2.newRelativePath, 'src/index copy.ts')

    // 이동 모드에서 동일 이름 충돌 시 덮어쓰지 않고 거부
    const collideMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projBDir,
      sourceRelativePath: 'packages/web/index.ts',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: 'src',
      mode: 'move'
    })
    assert.equal(collideMove.ok, false)

    // 4) 자기 하위 폴더로의 순환 이동 및 프로젝트 루트 이동 차단
    await worker.request('fs.create', {
      projectPath: fx.projADir,
      parentRelativePath: 'src',
      name: 'nested',
      kind: 'folder'
    })
    const cyclicMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projADir,
      sourceRelativePath: 'src',
      targetProjectPath: fx.projADir,
      targetDirRelativePath: 'src/nested',
      mode: 'move'
    })
    assert.equal(cyclicMove.ok, false)

    const rootMove = await worker.request('fs.move', {
      sourceProjectPath: fx.projADir,
      sourceRelativePath: '',
      targetProjectPath: fx.projBDir,
      targetDirRelativePath: '',
      mode: 'move'
    })
    assert.equal(rootMove.ok, false)

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    fx.cleanup()
  }
})
