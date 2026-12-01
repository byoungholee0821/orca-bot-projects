// 우클릭 컨텍스트 메뉴용 파일시스템 조작 유틸리티 (생성, 이름변경, 복제, 휴지통 삭제, 탐색기 열기)
import { execFile, spawn } from 'node:child_process'
import { cp, lstat, mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { resolveContainedPath } from './fs-tree'
import type { ActionResult } from './protocol'

const execFileAsync = promisify(execFile)

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await lstat(targetPath)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false
    throw err
  }
}

/** 생성용 상대 이름 검증 (하위 경로 생성 허용: 예 `src/utils.ts`, 단 `..`·`.`·빈 세그먼트·NUL 차단) */
function sanitizeCreateName(rawName: string): string | null {
  const normalized = rawName.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!normalized || normalized.includes('\0')) return null
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null
  }
  return segments.join('/')
}

/** 이름 변경용 단일 세그먼트 검증 (경로 구분자 금지) */
function sanitizeSingleName(rawName: string): string | null {
  const trimmed = rawName.trim()
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    return null
  }
  return trimmed
}

/** 새 파일 또는 새 폴더 생성 */
export async function createEntry(options: {
  projectPath: string
  parentRelativePath: string
  name: string
  kind: 'file' | 'folder'
}): Promise<ActionResult & { relativePath?: string }> {
  const cleanName = sanitizeCreateName(options.name)
  if (!cleanName) {
    return { ok: false, error: '유효하지 않은 파일 또는 폴더 이름입니다.' }
  }

  const parentClean = options.parentRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const targetRel = parentClean ? `${parentClean}/${cleanName}` : cleanName
  const contained = resolveContainedPath(options.projectPath, targetRel)
  if (!contained || !contained.normalizedRelative) {
    return { ok: false, error: '프로젝트 폴더 범위를 벗어난 경로입니다.' }
  }

  try {
    if (await pathExists(contained.fullPath)) {
      return { ok: false, error: `이미 같은 이름의 항목이 존재합니다: ${cleanName}` }
    }

    if (options.kind === 'folder') {
      await mkdir(contained.fullPath, { recursive: true })
    } else {
      await mkdir(path.dirname(contained.fullPath), { recursive: true })
      await writeFile(contained.fullPath, '', { flag: 'wx' })
    }

    return { ok: true, relativePath: contained.normalizedRelative }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `생성 실패: ${message}` }
  }
}

/** 파일 또는 폴더 이름 바꾸기 */
export async function renameEntry(options: {
  projectPath: string
  relativePath: string
  newName: string
}): Promise<ActionResult & { newRelativePath?: string }> {
  const cleanNewName = sanitizeSingleName(options.newName)
  if (!cleanNewName) {
    return { ok: false, error: '유효하지 않은 이름입니다. 슬래시(/)나 상위 경로(..)는 사용할 수 없습니다.' }
  }

  const src = resolveContainedPath(options.projectPath, options.relativePath)
  if (!src || !src.normalizedRelative) {
    return { ok: false, error: '프로젝트 루트 폴더 자체의 이름은 변경할 수 없습니다.' }
  }

  const parentRel = path.posix.dirname(src.normalizedRelative)
  const dstRel = parentRel === '.' ? cleanNewName : `${parentRel}/${cleanNewName}`
  const dst = resolveContainedPath(options.projectPath, dstRel)
  if (!dst || !dst.normalizedRelative) {
    return { ok: false, error: '대상 경로가 유효하지 않습니다.' }
  }

  if (src.fullPath === dst.fullPath) {
    return { ok: true, newRelativePath: src.normalizedRelative }
  }

  try {
    if (!(await pathExists(src.fullPath))) {
      return { ok: false, error: '원본 항목을 찾을 수 없습니다.' }
    }
    if (await pathExists(dst.fullPath)) {
      return { ok: false, error: `이미 같은 이름의 항목이 존재합니다: ${cleanNewName}` }
    }
    await rename(src.fullPath, dst.fullPath)
    return { ok: true, newRelativePath: dst.normalizedRelative }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `이름 변경 실패: ${message}` }
  }
}

/** 중복되지 않는 복제본 이름 생성 (예: `foo.ts` -> `foo copy.ts` -> `foo copy 2.ts`) */
async function buildDuplicateTarget(srcFullPath: string, isDirectory: boolean): Promise<{
  dstFullPath: string
  dstName: string
}> {
  const dir = path.dirname(srcFullPath)
  const base = path.basename(srcFullPath)
  const ext = isDirectory ? '' : path.extname(base)
  // `.env`처럼 점으로 시작하고 확장자가 따로 없는 숨김 파일 처리
  const hasRealExt = !isDirectory && ext.length > 0 && ext !== base
  const stem = hasRealExt ? base.slice(0, -ext.length) : base
  const suffixExt = hasRealExt ? ext : ''

  for (let i = 1; i <= 500; i += 1) {
    const candidateName = i === 1 ? `${stem} copy${suffixExt}` : `${stem} copy ${i}${suffixExt}`
    const candidatePath = path.join(dir, candidateName)
    if (!(await pathExists(candidatePath))) {
      return { dstFullPath: candidatePath, dstName: candidateName }
    }
  }
  throw new Error('복제본 이름을 생성하지 못했습니다.')
}

/** 파일 또는 폴더 복제 */
export async function duplicateEntry(options: {
  projectPath: string
  relativePath: string
}): Promise<ActionResult & { newRelativePath?: string; newName?: string }> {
  const src = resolveContainedPath(options.projectPath, options.relativePath)
  if (!src || !src.normalizedRelative) {
    return { ok: false, error: '프로젝트 루트 폴더 자체는 복제할 수 없습니다.' }
  }

  try {
    const st = await lstat(src.fullPath)
    const isDir = st.isDirectory()
    const { dstFullPath, dstName } = await buildDuplicateTarget(src.fullPath, isDir)

    await cp(src.fullPath, dstFullPath, {
      recursive: isDir,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true
    })

    const parentRel = path.posix.dirname(src.normalizedRelative)
    const newRelativePath = parentRel === '.' ? dstName : `${parentRel}/${dstName}`
    return { ok: true, newRelativePath, newName: dstName }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `복제 실패: ${message}` }
  }
}

/** OS 휴지통으로 안전하게 이동 (Linux: gio trash, macOS: Finder 휴지통) */
async function moveToOsTrash(fullPath: string): Promise<void> {
  if (process.platform === 'linux') {
    await execFileAsync('gio', ['trash', '--', fullPath], { timeout: 10000 })
    return
  }
  if (process.platform === 'darwin') {
    const escaped = fullPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    await execFileAsync(
      'osascript',
      ['-e', `tell application "Finder" to delete POSIX file "${escaped}"`],
      { timeout: 10000 }
    )
    return
  }
  throw new Error('현재 OS에서 자동 휴지통 이동을 지원하지 않습니다.')
}

/** 파일 또는 폴더 삭제 (기본: 휴지통 이동, 실패 시 permanent: true로 재확인 후 영구 삭제) */
export async function deleteEntry(options: {
  projectPath: string
  relativePath: string
  permanent?: boolean
}): Promise<ActionResult & { trashFailed?: boolean }> {
  const target = resolveContainedPath(options.projectPath, options.relativePath)
  if (!target || !target.normalizedRelative) {
    return { ok: false, error: '프로젝트 루트 폴더 자체는 삭제할 수 없습니다.' }
  }

  try {
    const st = await lstat(target.fullPath)

    if (options.permanent === true) {
      // 심볼릭 링크는 대상 폴더가 아닌 링크 자체만 안전하게 제거
      if (st.isSymbolicLink()) {
        await unlink(target.fullPath)
      } else {
        await rm(target.fullPath, { recursive: st.isDirectory(), force: false })
      }
      return { ok: true }
    }

    try {
      await moveToOsTrash(target.fullPath)
      return { ok: true }
    } catch (trashErr) {
      const msg = trashErr instanceof Error ? trashErr.message : String(trashErr)
      return {
        ok: false,
        trashFailed: true,
        error: `휴지통으로 이동하지 못했습니다: ${msg}`
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { ok: true }
    }
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `삭제 실패: ${message}` }
  }
}

/** OS 파일 관리자에서 폴더 열기 (파일이면 상위 폴더 열기) */
export async function revealInFileManager(options: {
  projectPath: string
  relativePath: string
  isDirectory: boolean
}): Promise<ActionResult> {
  const target = resolveContainedPath(options.projectPath, options.relativePath)
  if (!target) {
    return { ok: false, error: '유효하지 않은 경로입니다.' }
  }

  const openDir = options.isDirectory ? target.fullPath : path.dirname(target.fullPath)
  try {
    if (!(await pathExists(openDir))) {
      return { ok: false, error: `폴더를 찾을 수 없습니다: ${openDir}` }
    }

    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
    const args = process.platform === 'darwin' && !options.isDirectory
      ? ['-R', target.fullPath]
      : [openDir]

    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `파일 관리자를 열지 못했습니다: ${message}` }
  }
}

/** 파일 또는 폴더 이동/복사 (같은 프로젝트 내부 및 프로젝트 ↔ 프로젝트 간 지원) */
export async function moveEntry(options: {
  sourceProjectPath: string
  sourceRelativePath: string
  targetProjectPath: string
  targetDirRelativePath: string
  mode?: 'move' | 'copy'
}): Promise<ActionResult & { newRelativePath?: string; newName?: string; moved?: boolean }> {
  const mode = options.mode === 'copy' ? 'copy' : 'move'

  const src = resolveContainedPath(options.sourceProjectPath, options.sourceRelativePath)
  if (!src || !src.normalizedRelative) {
    return { ok: false, error: '프로젝트 루트 폴더 자체는 이동하거나 복사할 수 없습니다.' }
  }

  const targetDir = resolveContainedPath(
    options.targetProjectPath,
    options.targetDirRelativePath
  )
  if (!targetDir) {
    return { ok: false, error: '대상 폴더 경로가 유효하지 않습니다.' }
  }

  try {
    const srcStat = await lstat(src.fullPath)
    const targetDirStat = await lstat(targetDir.fullPath)
    if (!targetDirStat.isDirectory()) {
      return { ok: false, error: '드롭 대상이 폴더가 아닙니다.' }
    }

    const baseName = path.basename(src.fullPath)
    let dstName = baseName
    let dstFullPath = path.join(targetDir.fullPath, dstName)

    // 같은 부모 폴더로의 단순 이동이면 아무 작업 없이 종료
    if (mode === 'move' && path.resolve(path.dirname(src.fullPath)) === path.resolve(targetDir.fullPath)) {
      return { ok: true, newRelativePath: src.normalizedRelative, newName: baseName, moved: false }
    }

    // 자기 자신 또는 자신의 하위 폴더 안으로 이동/복사하는 순환 구조 차단
    if (srcStat.isDirectory()) {
      const relToTarget = path.relative(src.fullPath, targetDir.fullPath)
      if (
        relToTarget === '' ||
        (!relToTarget.startsWith('..') && !path.isAbsolute(relToTarget))
      ) {
        return {
          ok: false,
          error: '폴더를 자기 자신이나 자신의 하위 폴더로 이동·복사할 수 없습니다.'
        }
      }
    }

    if (await pathExists(dstFullPath)) {
      if (mode === 'copy') {
        // 복사 모드에서는 기존 파일을 덮어쓰지 않고 고유한 이름(`name copy.ext`)을 자동 부여
        const candidate = await buildDuplicateTarget(dstFullPath, srcStat.isDirectory())
        dstFullPath = candidate.dstFullPath
        dstName = candidate.dstName
      } else {
        return {
          ok: false,
          error: `대상 폴더에 이미 같은 이름의 항목이 존재합니다: ${dstName}`
        }
      }
    }

    const dstRel = targetDir.normalizedRelative
      ? `${targetDir.normalizedRelative}/${dstName}`
      : dstName
    const dstContained = resolveContainedPath(options.targetProjectPath, dstRel)
    if (!dstContained || !dstContained.normalizedRelative) {
      return { ok: false, error: '대상 경로가 프로젝트 범위를 벗어났습니다.' }
    }

    if (mode === 'copy') {
      await cp(src.fullPath, dstContained.fullPath, {
        recursive: srcStat.isDirectory(),
        errorOnExist: true,
        force: false,
        verbatimSymlinks: true
      })
    } else {
      try {
        await rename(src.fullPath, dstContained.fullPath)
      } catch (renErr) {
        // 다른 마운트/디스크 간 이동(EXDEV) 시 복사 후 원본 제거 폴백
        if ((renErr as NodeJS.ErrnoException)?.code !== 'EXDEV') {
          throw renErr
        }
        await cp(src.fullPath, dstContained.fullPath, {
          recursive: srcStat.isDirectory(),
          errorOnExist: true,
          force: false,
          verbatimSymlinks: true
        })
        if (srcStat.isSymbolicLink()) {
          await unlink(src.fullPath)
        } else {
          await rm(src.fullPath, { recursive: srcStat.isDirectory(), force: false })
        }
      }
    }

    return {
      ok: true,
      newRelativePath: dstContained.normalizedRelative,
      newName: dstName,
      moved: true
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: `${mode === 'copy' ? '복사' : '이동'} 실패: ${message}`
    }
  }
}
