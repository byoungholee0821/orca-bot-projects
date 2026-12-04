# Bot Projects for Orca

A build-free Orca right-sidebar plugin that lets you browse every project linked to your **Orca Bot** in per-project collapsible dropdowns — instead of seeing only the bot's own home folder (`~/.orca/bots/<bot>`).

![Bot Projects running in Orca's right sidebar beside a Bot chat with demo data](assets/cover.png)

## Highlights

- **Automatic Linked-Project Discovery**: Reads Orca's local `profile-state.db` in strict **read-only** mode (`workspaceLineageByChildKey`) to automatically list every project attached to the active Bot.
- **Manual Add & Remove**: Add extra local Orca workspaces from a dropdown or type any local folder path directly (`+` button). Manual additions are stored in the plugin's own storage (`storage:own`) and can be detached anytime without deleting actual folders.
- **Per-Project Collapsible Dropdowns & 1-Depth Lazy Tree**: Each linked project expands into its own lazy-loaded directory tree (1 level at a time, excluding `.git`, `node_modules`, `.venv`, `dist`, `build`, etc., capped at 300 entries per directory for responsive navigation).
- **Click to Open in Editor + Back-to-Bot Return**: Clicking a file switches to its project workspace (`workspace.open`) and opens it directly in Orca's editor (`editor.open`). While viewing a linked project workspace, a **Back to Bot** (`봇으로 돌아가기`) bar lets you jump straight back to the Bot chat in one click.
- **Full Right-Click Context Menu**: File, folder, and project header menus for Open (`Enter`), New File, New Folder, Copy Path, Copy Relative Path, Duplicate, Reveal in File Manager, Collapse Subtree, Refresh, Rename (`F2` inline), and Move to Trash (`Del` with confirmation dialog).
- **Same-Project & Cross-Project Drag and Drop**: Drag files or folders within a project or across different linked projects. Hovering over a collapsed project header or folder for 550 ms auto-expands it so you can drop straight into nested folders. Cross-project drops show a safe **Move / Copy / Cancel** dialog (hold `Ctrl`/`Alt` to copy immediately).
- **Drag Path into Chat**: Drag any top-level project folder header (or any nested file/folder) into Orca's chat input box to insert its full local path directly.
- **Native Theme Parity**: Uses Orca's `--orca-*` CSS variables to match both dark and light themes automatically.

---

## Install

Install from the Orca Community Marketplace (**Settings → Plugins**) or via CLI:

```sh
orca plugin install byoungholee0821/orca-bot-projects@v0.3.1
```

Review the requested access and approve with the fingerprint Orca prints. Then open any Bot page in Orca and select the **Bot Projects** tab in the right sidebar (or run `orca plugin open byoungholee0821.bot-projects`).

Requires Orca `>=1.4.248`. Designed for local macOS and Linux workspaces.

---

## Screenshots

![Auto-linked project dropdowns and manual project add drawer](assets/screenshot-dropdown.png)
*Per-project collapsible dropdowns with the manual workspace/folder add drawer (demo data).*

![Cross-project drag and drop confirmation dialog](assets/screenshot-dnd.png)
*Cross-project drag-and-drop confirmation dialog supporting Move or Copy (demo data).*

![Bot Projects in Orca light theme](assets/screenshot-light.png)
*Light theme rendered with Orca's native `--orca-*` theme tokens (demo data).*

---

## Right-Click Menu & Drag-and-Drop Reference

### Context Menu Actions

| Target | Actions |
| --- | --- |
| **File** | Open (`Enter`), New File, New Folder, Copy Path, Copy Relative Path, Duplicate, Reveal in File Manager, Rename (`F2`), Move to Trash (`Del`) |
| **Folder** | New File, New Folder, Copy Path, Copy Relative Path, Duplicate, Reveal in File Manager, Collapse Subtree, Refresh, Rename (`F2`), Move to Trash (`Del`) |
| **Project Header** | Open Workspace, New File, New Folder, Copy Path, Reveal in File Manager, Collapse Subtree, Refresh, Detach Manual Link (manual entries only) |

### Drag-and-Drop Behavior

| Drop Scenario | Default Drop | Holding `Ctrl` / `Alt` |
| --- | --- | --- |
| **Within same project** | Moves immediately | Copies immediately (auto-numbered on name collision) |
| **Across linked projects** | Opens **Move / Copy / Cancel** confirmation modal | Copies immediately |
| **Top-level project header → Chat input** | Inserts the project's full local path (`text/plain`) without triggering internal folder moves | Same |

---

## Settings

Configure under **Settings → Plugins → Bot Projects**:

| Setting Key | Default | Description |
| --- | --- | --- |
| `profileDbPath` | `""` (auto-detect) | Path to Orca's `profile-state.db` for read-only auto-discovery. Defaults to `~/.config/orca/profiles/local-default/profile-state.db` on Linux or `~/Library/Application Support/orca/profiles/local-default/profile-state.db` on macOS. |
| `showHiddenFiles` | `false` | Show dotfiles and dot-directories in project trees (can also be toggled inline via the eye icon). |
| `excludePatterns` | `node_modules,.git,.venv,__pycache__,dist,build,.next,.cache` | Comma-separated folder names excluded from directory listings. |

---

## Access, Capabilities & Security

Because this plugin inspects local project directories and executes file actions requested by the user, it runs under Orca's `trusted-worker` profile.

| Access | Why it is needed |
| --- | --- |
| `workspace:read` | Reads the active Bot/workspace context (`workspace.readContext`), lists local workspaces (`workspace.list`), and listens to `workspace.changed` / `created` / `removed` events. |
| `workspace:write` | Switches to the target project workspace (`workspace.open`) and opens clicked files in Orca's editor (`editor.open`), and powers the Back-to-Bot button. |
| `storage:own` | Persists per-bot manually added projects, last selected bot context, and expanded project dropdown state inside the plugin's own storage. |
| `settings:own` | Reads plugin settings (`profileDbPath`, `showHiddenFiles`, `excludePatterns`). |

**Safety guarantees in the worker**:
- **Read-only profile DB access**: `profile-state.db` is opened strictly read-only (`node:sqlite` `DatabaseSync({ readOnly: true })` with `python3` `sqlite3` `mode=ro` fallback). The plugin never writes to Orca's internal database.
- **Path containment**: Every directory list, create, rename, duplicate, move, and delete request validates containment within the target project root (blocking `..` traversal, NUL bytes, project-root deletion/renaming, and cyclic folder moves).
- **Trash-first deletion**: Deleting files or folders moves them to the OS Trash (`gio trash` on Linux, Finder Trash on macOS). Permanent deletion is never performed silently and requires an explicit fallback confirmation only if OS Trash fails. Symlinks are unlinked without touching target directories.
- **Zero network requests**: All logic runs locally; no telemetry or external network calls are made.

---

## Local Development & Testing

```sh
git clone https://github.com/byoungholee0821/orca-bot-projects.git
cd orca-bot-projects
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
orca plugin dev load . --json
```

---

## Limits & Notes

- Supports **local** workspaces (SSH / remote runtime workspaces are excluded from local filesystem browsing).
- Files inside manually added folders that are not registered as an Orca workspace can still be browsed, managed via right-click, and revealed in the file manager, but cannot be opened directly in Orca's editor until the folder is added as a project in Orca.
- Automatic Bot-to-project discovery reads Orca's `workspaceLineageByChildKey` document from `profile-state.db`. If Orca changes its internal DB schema in a future release, manual project linking continues to work unaffected.

---

## 한국어 안내 (Korean Summary)

**Bot Projects**는 Orca 봇(Bot) 화면 우측 사이드바에서 봇 홈 폴더뿐만 아니라 **봇에 연결된 모든 프로젝트 폴더를 프로젝트별 드롭다운 트리**로 탐색하고 관리할 수 있는 플러그인입니다.

- **자동 연결 읽기 + 수동 추가**: Orca 로컬 `profile-state.db`를 읽기 전용으로 조회해 연결된 프로젝트를 자동 표시하며, 상단 `+` 버튼으로 Orca 워크스페이스나 로컬 폴더 경로를 수동 추가·해제할 수 있습니다.
- **파일 클릭 열기 및 봇 복귀**: 파일을 클릭하면 해당 프로젝트 워크스페이스로 전환하며 Orca 에디터로 바로 열고, 프로젝트 화면에서도 **봇으로 돌아가기** 버튼으로 즉시 복귀합니다.
- **우클릭 파일 메뉴**: 열기(`Enter`), 새 파일, 새 폴더, 절대/상대 경로 복사, 복제, 파일 관리자에서 열기, 하위 폴더 모두 접기, 새로고침, 인라인 이름 바꾸기(`F2`), 휴지통 이동(`Del`)을 지원합니다.
- **프로젝트 내·프로젝트 간 드래그앤드롭 및 챗창 경로 입력**: 같은 프로젝트 내부 이동은 즉시 수행(`Ctrl`/`Alt` 시 복사), 서로 다른 연결 프로젝트 간 드롭 시에는 **`이동 / 복사 / 취소` 확인 모달**을 제공하며, 접힌 프로젝트·폴더 위 0.55초 호버 시 자동으로 펼쳐집니다. 또한 **최상위 프로젝트 폴더 헤더(및 하위 파일·폴더)**를 Orca 챗창 입력란으로 드래그하면 해당 절대 경로가 자동으로 입력됩니다.
