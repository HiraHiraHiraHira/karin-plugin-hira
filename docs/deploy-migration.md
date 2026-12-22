# karin-plugin-hira 部署迁移指南（tarball → Git 插件）

目标：将 `node_modules` 下的 pnpm tarball 安装迁移为 `plugins/karin-plugin-hira` 的 Git 仓库形态，消除 Karin 定时检查 npm 404 日志并让 `#Hira更新` 可用。

**为何不用 `file:` 依赖**：pnpm 会把 `file:` 硬链接进 `node_modules/.pnpm/`，Karin 会同时加载 `node_modules` 副本导致热更新不一致，跨分区时硬链接还会退化为复制。

## 0. 前置检查与备份

- 环境要求：Node >= 20（见 `package.json` `engines.node`）、Karin >= 1.14。
- 下文 `$KARIN` 表示 Karin 项目根目录。插件配置存放在 `$KARIN/@karinjs/karin-plugin-hira/config/`，不在插件源码目录内。

```bash
node -v && pnpm -v
ls -d "$KARIN/node_modules/karin-plugin-hira" 2>/dev/null && \
  test ! -d "$KARIN/node_modules/karin-plugin-hira/.git" && echo "CONFIRMED: tarball install"
cp -a "$KARIN/@karinjs/karin-plugin-hira/config" "$KARIN/@karinjs/karin-plugin-hira/config.bak.$(date +%Y%m%d%H%M%S)"
```

## 1. 移除 tarball 并克隆到 `plugins/`

```bash
cd "$KARIN"
pnpm remove karin-plugin-hira
rm -rf node_modules/karin-plugin-hira

mkdir -p plugins
test -e plugins/karin-plugin-hira && echo "ABORT: 目标已存在" && exit 1
git clone git@github.com:HiraHiraHiraHira/karin-plugin-hira.git plugins/karin-plugin-hira
```

> 使用 HTTPS 克隆时，确认机器未配置 `url.git@github.com:.insteadOf` 强制改写为 SSH，否则 `#Hira更新` fetch 会失败。

## 2. 安装依赖并核对产物

`lib/` 和 `resources/web/` 随仓库提交，无需在服务器本地执行 `pnpm build`：

```bash
cd "$KARIN/plugins/karin-plugin-hira"
pnpm install
test -f lib/index.js && test -f lib/apps/update.js && test -f resources/web/index.html && echo "artifacts OK"
```

## 3. 重启并验证

1. 重启 Karin，确认日志识别为 `git:karin-plugin-hira`（而非 `npm:karin-plugin-hira`）。
2. 观察日志 ≥ 7 分钟，确认不再出现 `404 Not Found` / `checkPkgUpdate` 报错（若仍有，用 `pnpm why karin-plugin-hira` 排查残留依赖）。
3. 以主人身份在 QQ 发送 `#Hira更新`，期望返回「当前已是最新版本」卡片。
4. 可选预检 fetch 权限：`cd "$KARIN/plugins/karin-plugin-hira" && git fetch origin && git status -uno`（应为 `up to date`；若报权限错，补好 SSH/deploy key）。

## 4. 回滚

```bash
cd "$KARIN"
rm -rf plugins/karin-plugin-hira
pnpm add karin-plugin-hira@<旧版本>
cp -a "$KARIN/@karinjs/karin-plugin-hira/config.bak.<时间戳>/." "$KARIN/@karinjs/karin-plugin-hira/config/"
# 重启 Karin（回到 tarball 后 npm 404 日志会恢复，属预期）
```

## 运维约束

- **不要手改 `lib/`**：它是入库构建产物，手改会导致 `git pull` 冲突（可用 `git checkout -- .` 恢复）。
- **不要 shallow clone（`--depth`）**：更新检查需读取落后提交摘要，浅克隆会导致 `#Hira更新` 报错。
- **不要停留在游离 HEAD**：更新检查依赖跟踪分支的 upstream 状态。
- 后续日常更新：`cd "$KARIN/plugins/karin-plugin-hira" && git pull` + 重启 Karin。
