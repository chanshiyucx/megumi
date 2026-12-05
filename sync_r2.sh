#!/bin/bash

# 本地资源 → Cloudflare R2。
#   fast（默认）：只上传上次成功后新增/修改的文件，并删除本地已移除的文件；不列举整个桶。
#   full：对比整个桶，上传缺失/变化的文件，删除远端多余的文件。
#   --dry-run：只预览，不上传、不删除、不同步标签、不更新同步状态。
#   --yes：删除数量超过保护阈值时不再询问。
# 发布顺序遵循 ADR 0001：先上传内容，再上传根 manifest.json，最后删除旧文件，
# 读者看到的 manifest 不会指向尚未上传或已经删除的文件。
# 远端 .megumi/ 由 Worker 维护（tags.json），任何模式都不会删除它。
set -euo pipefail

LOCAL="/Volumes/Xin T7/Megumi"
REMOTE="cf-r2:megumi"
LOG="$HOME/rclone-r2-sync-megumi.log"
STATE_DIR="$LOCAL/.megumi"
SYNC_STATE="$STATE_DIR/r2-sync.state.json"
FILE_LIST="$STATE_DIR/r2-sync.files.txt"
CUTOFF_MARKER="$STATE_DIR/r2-sync.cutoff"
LOCK_DIR="$STATE_DIR/r2-sync.lock"
TAG_PATCHES="$STATE_DIR/tag-patches.json"
LEGACY_TAG_PRUNES="$STATE_DIR/tag-prunes.json"
TAGS_API_URL="${MEGUMI_TAGS_API_URL:-https://megumi-tags.chanshiyucx.workers.dev}"
ROOT_MANIFEST="manifest.json"
# 一次删除超过这个数量，或超过本地文件数的 10%，需要确认（防止目录读取异常时误删）。
DELETE_LIMIT="${MEGUMI_R2_DELETE_LIMIT:-300}"

MODE="fast"
DRY_RUN=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    fast|full) MODE="$arg" ;;
    --dry-run) DRY_RUN=1 ;;
    --yes) ASSUME_YES=1 ;;
    *) echo "用法: $0 [fast|full] [--dry-run] [--yes]" >&2; exit 1 ;;
  esac
done

# 防止硬盘未挂载时把整个桶当成多余文件删除。
if [ ! -d "$LOCAL" ]; then
  echo "❌ 本地路径不存在: $LOCAL；请确认硬盘已连接并挂载" >&2
  exit 1
fi
command -v rclone >/dev/null || { echo "❌ 未安装 rclone" >&2; exit 1; }

mkdir -p "$STATE_DIR"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  echo "❌ 同步已在运行；若上次被强制终止，请确认没有同步进程后移除 $LOCK_DIR" >&2
  exit 1
fi
WORK_DIR=""
cleanup() {
  [ -z "$WORK_DIR" ] || rm -rf "$WORK_DIR"
  rmdir "$LOCK_DIR" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
WORK_DIR="$(mktemp -d "$STATE_DIR/r2-sync.run.XXXXXX")"

COMMON_FLAGS=(--log-file="$LOG" --log-level INFO --transfers 8)
[ "$DRY_RUN" -eq 0 ] || COMMON_FLAGS+=(--dry-run)
PROGRESS=(--progress)

count_lines() {
  wc -l < "$1" | tr -d ' '
}

# 列出要发布的本地文件（相对路径，按字节排序）。额外参数会传给 find，例如 -cnewer。
# 本地状态目录、.DS_Store 和资源目录里的脚本不上传。
list_local_files() {
  (
    cd "$LOCAL"
    find . -type f \
      ! -path "./.megumi/*" \
      ! -name ".DS_Store" \
      ! -path "./build.sh" \
      ! -path "./sync_r2.sh" \
      "$@" -print
  ) | sed 's#^\./##' | LC_ALL=C sort
}

# 把清单拆成内容文件和根 manifest；返回 0 表示清单里包含根 manifest。
split_root_manifest() {
  local list="$1" content="$2"
  grep -vxF "$ROOT_MANIFEST" "$list" > "$content" || true
  grep -qxF "$ROOT_MANIFEST" "$list"
}

upload_content() {
  local list="$1"
  shift
  [ -s "$list" ] || return 0
  echo "   上传内容文件: $(count_lines "$list") 个候选"
  rclone copy "$LOCAL" "$REMOTE" "${COMMON_FLAGS[@]}" "${PROGRESS[@]}" \
    --files-from-raw "$list" "$@"
}

upload_root_manifest() {
  echo "   上传根 manifest.json"
  rclone copyto "$LOCAL/$ROOT_MANIFEST" "$REMOTE/$ROOT_MANIFEST" "${COMMON_FLAGS[@]}"
}

confirm_deletes() {
  local list="$1" total="$2" count
  count="$(count_lines "$list")"
  echo "   待删除远端文件: $count"
  head -n 20 "$list" | sed 's/^/     - /'
  [ "$count" -le 20 ] || echo "     ……（完整清单见日志）"
  { echo "---- $(date '+%Y-%m-%d %H:%M:%S') 删除候选 ($count) ----"; cat "$list"; } >> "$LOG"

  if [ "$count" -le "$DELETE_LIMIT" ] && [ $((count * 10)) -le "$total" ]; then
    return 0
  fi
  [ "$DRY_RUN" -eq 0 ] || return 0
  [ "$ASSUME_YES" -eq 0 ] || return 0
  echo "⚠️  删除数量超过保护阈值（${DELETE_LIMIT} 个或本地文件数的 10%）"
  if [ -t 0 ]; then
    local answer
    read -r -p "   确认删除这 $count 个远端文件？[y/N] " answer
    [ "$answer" = y ] || [ "$answer" = Y ]
  else
    echo "   非交互运行；确认无误后加 --yes 重新运行" >&2
    return 1
  fi
}

delete_remote() {
  local list="$1" total="$2" path
  [ -s "$list" ] || return 0
  # 快照和远端列表之间可能隔了很久（full 模式要检查整个桶），期间新出现的本地文件
  # 不能删；不该发布的文件（脚本、.DS_Store）即使本地存在也要从远端删除。
  while IFS= read -r path; do
    case "$path" in
      build.sh|sync_r2.sh|.DS_Store|*/.DS_Store) printf '%s\n' "$path" ;;
      *) [ -e "$LOCAL/$path" ] || printf '%s\n' "$path" ;;
    esac
  done < "$list" > "$list.confirmed"
  mv "$list.confirmed" "$list"
  [ -s "$list" ] || return 0
  confirm_deletes "$list" "$total" || { echo "❌ 已取消删除" >&2; return 1; }
  rclone delete "$REMOTE" "${COMMON_FLAGS[@]}" --files-from-raw "$list"
}

read_last_success_epoch() {
  [ -f "$SYNC_STATE" ] || return 1
  local epoch
  epoch="$(sed -n 's/.*"last_success_epoch"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$SYNC_STATE" | head -n 1)"
  [[ "$epoch" =~ ^[0-9]+$ ]] || return 1
  printf '%s\n' "$epoch"
}

write_sync_state() {
  local epoch="$1" iso_time tmp_state
  iso_time="$(TZ=UTC date -r "$epoch" '+%Y-%m-%dT%H:%M:%SZ')"
  tmp_state="$WORK_DIR/state.json"
  {
    printf '{\n'
    printf '  "version": 1,\n'
    printf '  "mode": "%s",\n' "$MODE"
    printf '  "last_success_epoch": %s,\n' "$epoch"
    printf '  "last_success_at": "%s"\n' "$iso_time"
    printf '}\n'
  } > "$tmp_state"
  mv "$WORK_DIR/files.txt" "$FILE_LIST"
  mv "$tmp_state" "$SYNC_STATE"
}

sync_tag_patch_file() {
  local patch_file="$1"
  [ -s "$patch_file" ] || return 0
  curl --fail --silent --show-error \
    --request PATCH \
    --header "Content-Type: application/json" \
    --data-binary "@$patch_file" \
    "${TAGS_API_URL%/}/tags" >> "$LOG" 2>&1 || return 1
  rm -f "$patch_file"
}

sync_tag_patches_to_remote() {
  [ -s "$LEGACY_TAG_PRUNES" ] || [ -s "$TAG_PATCHES" ] || return 0
  echo ""
  echo "🏷️  同步 build 发现的标签删除和重命名"
  sync_tag_patch_file "$LEGACY_TAG_PRUNES" && sync_tag_patch_file "$TAG_PATCHES"
}

sync_tags_to_local() {
  echo ""
  echo "🏷️  同步 tags.json: R2 -> 本地"
  rclone copyto "$REMOTE/.megumi/tags.json" "$STATE_DIR/tags.json" \
    --ignore-times --log-file="$LOG" --log-level INFO
}

echo "🔄 开始同步: $(date '+%Y-%m-%d %H:%M:%S')"
echo "   本地: $LOCAL"
echo "   远端: $REMOTE"
echo "   模式: $MODE"
[ "$DRY_RUN" -eq 0 ] || echo "   预览模式：不上传、不删除、不同步标签、不更新同步状态"

if [ -n "$(cd "$LOCAL" && find . -name $'*\n*' -print -quit)" ]; then
  echo "❌ 存在含换行符的文件名，无法用于 rclone 文件清单" >&2
  exit 1
fi

# 快照在传输前生成，成功后才提交；传输期间发生的变化会在下次被选中。
sync_start_epoch="$(date +%s)"
list_local_files > "$WORK_DIR/files.txt"
total="$(count_lines "$WORK_DIR/files.txt")"
echo "   本地文件: $total"
echo ""

status=0
last_success_epoch="$(read_last_success_epoch || true)"

if [ "$MODE" = full ] || [ -z "$last_success_epoch" ]; then
  if [ "$MODE" = fast ]; then
    echo "   未找到同步状态：检查全部本地文件，建立增量基线"
  fi
  manifest_changed=0
  split_root_manifest "$WORK_DIR/files.txt" "$WORK_DIR/content.txt" && manifest_changed=1
  upload_content "$WORK_DIR/content.txt" --checkers 32 --fast-list || status=$?
  if [ "$status" -eq 0 ] && [ "$manifest_changed" -eq 1 ]; then
    upload_root_manifest || status=$?
  fi
  if [ "$status" -eq 0 ] && [ "$MODE" = full ]; then
    echo "   对比远端文件列表"
    # 只排除 Worker 维护的 .megumi/；以前误传的脚本、.DS_Store 等会被当成多余文件删除。
    if rclone lsf -R --files-only --fast-list --exclude "/.megumi/**" \
        --log-file="$LOG" --log-level INFO "$REMOTE" > "$WORK_DIR/remote.txt"; then
      LC_ALL=C sort -o "$WORK_DIR/remote.txt" "$WORK_DIR/remote.txt"
      LC_ALL=C comm -23 "$WORK_DIR/remote.txt" "$WORK_DIR/files.txt" > "$WORK_DIR/deleted.txt"
      delete_remote "$WORK_DIR/deleted.txt" "$total" || status=$?
    else
      status=1
    fi
  fi
else
  echo "   上次成功同步: $(date -r "$last_success_epoch" '+%Y-%m-%d %H:%M:%S')"
  touch -t "$(date -r "$last_success_epoch" '+%Y%m%d%H%M.%S')" "$CUTOFF_MARKER"
  # -cnewer 覆盖新增、修改、单个文件改名和 cp -p；但移动整个文件夹时，里面文件的
  # ctime 不变，所以还要把基线里没有的新路径一并算作变化。
  list_local_files -cnewer "$CUTOFF_MARKER" > "$WORK_DIR/changed.txt"
  if [ -f "$FILE_LIST" ]; then
    LC_ALL=C comm -13 "$FILE_LIST" "$WORK_DIR/files.txt" > "$WORK_DIR/added.txt"
    LC_ALL=C sort -u -o "$WORK_DIR/changed.txt" "$WORK_DIR/changed.txt" "$WORK_DIR/added.txt"
    LC_ALL=C comm -23 "$FILE_LIST" "$WORK_DIR/files.txt" > "$WORK_DIR/deleted.txt"
  else
    echo "   尚无文件列表基线：本次不删除远端文件，也识别不到整个移动的文件夹（运行一次 full 可补齐）"
    : > "$WORK_DIR/deleted.txt"
  fi

  manifest_changed=0
  split_root_manifest "$WORK_DIR/changed.txt" "$WORK_DIR/content.txt" && manifest_changed=1

  if [ "$manifest_changed" -eq 0 ] && [ ! -s "$WORK_DIR/content.txt" ] && [ ! -s "$WORK_DIR/deleted.txt" ]; then
    echo "   本地无新增、修改或删除的文件，跳过远端检查"
  else
    upload_content "$WORK_DIR/content.txt" --checkers 16 --no-traverse || status=$?
    if [ "$status" -eq 0 ] && [ "$manifest_changed" -eq 1 ]; then
      upload_root_manifest || status=$?
    fi
    if [ "$status" -eq 0 ]; then
      delete_remote "$WORK_DIR/deleted.txt" "$total" || status=$?
    fi
  fi
fi

echo ""
if [ "$status" -ne 0 ]; then
  echo "❌ 资源同步出错，同步状态未更新；请查看日志: $LOG" >&2
  exit 1
fi
if [ "$DRY_RUN" -eq 1 ]; then
  echo "✅ 预览完成: $(date '+%Y-%m-%d %H:%M:%S')"
  exit 0
fi

if ! sync_tag_patches_to_remote; then
  echo "❌ 标签同步失败；资源同步已完成，同步状态未更新。请查看日志: $LOG" >&2
  exit 1
fi
write_sync_state "$sync_start_epoch"
if ! sync_tags_to_local; then
  echo "❌ tags.json 下载失败；资源同步已完成。请查看日志: $LOG" >&2
  exit 1
fi

echo ""
echo "✅ 同步完成: $(date '+%Y-%m-%d %H:%M:%S')"
