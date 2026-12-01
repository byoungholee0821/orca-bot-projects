// 프로젝트 디렉터리 지연 탐색(1-depth) 및 경로 안전성 검증 유틸리티
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { DirEntry, DirListOutput } from './protocol'

/** 디렉터리당 최대 반환 항목 수 (Orca 컴포넌트 노드 상한 5,000 보호) */
export const MAX_DIR_ENTRIES = 300

export const DEFAULT_EXCLUDE_PATTERNS = [
  'node_modules',
  '.git',
  '.venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  '.cache'
]

/** 쉼표 구분 제외 목록 문자열을 Set으로 변환 */
export function parseExcludePatterns(raw?: string): Set<string> {
  if (!raw || !raw.trim()) {
    return new Set(DEFAULT_EXCLUDE_PATTERNS)
  }
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  )
}

/** 상대 경로를 POSIX 슬래시 형태로 정규화하고 루트 탈출(..) 여부를 검사 */
export function resolveContainedPath(
  rootPath: string,
  relativePath: string
): { fullPath: string; normalizedRelative: string } | null {
  if (!rootPath || rootPath.includes('\0') || relativePath.includes('\0')) {
    return null
  }
  const resolvedRoot = path.resolve(rootPath)
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  const fullPath = cleaned ? path.resolve(resolvedRoot, cleaned) : resolvedRoot
  const rel = path.relative(resolvedRoot, fullPath)
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return null
  }
  const normalizedRelative = rel ? rel.split(path.sep).join('/') : ''
  return { fullPath, normalizedRelative }
}

/** 지정된 프로젝트 루트 내부의 특정 디렉터리 1단계 항목을 안전하게 조회 */
export async function listProjectDirectory(options: {
  projectPath: string
  relativePath: string
  showHidden: boolean
  excludeNames: Set<string>
  maxEntries?: number
}): Promise<DirListOutput> {
  const contained = resolveContainedPath(options.projectPath, options.relativePath)
  if (!contained) {
    return {
      entries: [],
      truncatedCount: 0,
      error: '프로젝트 경로 범위를 벗어난 디렉터리 요청이 차단되었습니다.'
    }
  }

  try {
    const rawEntries = await readdir(contained.fullPath, { withFileTypes: true })
    const filtered: DirEntry[] = []

    for (const dirent of rawEntries) {
      const name = dirent.name
      if (options.excludeNames.has(name)) continue
      if (!options.showHidden && name.startsWith('.')) continue

      const isSymlink = dirent.isSymbolicLink()
      let isDirectory = !isSymlink && dirent.isDirectory()

      // 심볼릭 링크가 디렉터리인지 안전하게 판별 (깨진 링크/순환 링크는 파일로 취급)
      if (isSymlink) {
        try {
          const targetStat = await stat(path.join(contained.fullPath, name))
          isDirectory = targetStat.isDirectory()
        } catch {
          isDirectory = false
        }
      }

      const rel = contained.normalizedRelative
        ? `${contained.normalizedRelative}/${name}`
        : name

      filtered.push({
        name,
        relativePath: rel,
        isDirectory,
        isSymlink
      })
    }

    // 디렉터리 우선, 이후 이름 오름차순(자연 정렬)
    filtered.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' })
    })

    const limit = options.maxEntries ?? MAX_DIR_ENTRIES
    if (filtered.length > limit) {
      return {
        entries: filtered.slice(0, limit),
        truncatedCount: filtered.length - limit
      }
    }

    return {
      entries: filtered,
      truncatedCount: 0
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      entries: [],
      truncatedCount: 0,
      error: `폴더를 읽지 못했습니다: ${message}`
    }
  }
}
