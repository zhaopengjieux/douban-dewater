# 豆瓣脱水 — 自然科学版

Chrome 扩展（Manifest V3）：在豆瓣书籍详情页抓取短评，用 Gemini 生成结构化「准入指南」；悬浮面板展示，支持 30 天缓存、脱水中停止、离开页面不中断。

## 项目结构

```
douban/
├── manifest.json   # 扩展配置
├── background.js  # Service Worker：Gemini 调用、缓存、取消脱水
├── content.js      # 注入页：悬浮 iframe、抓短评
├── panel.html      # 悬浮面板 UI（主界面）
├── panel.js        # 面板逻辑：脱水、最小化、停止
├── popup.html      # 弹窗 UI（可选）
├── popup.js
├── sidepanel.html  # 侧边栏 UI（可选）
├── sidepanel.js
├── icons/          # 扩展图标 16/32/48/128
└── README.md
```

## 部署到 GitHub

### 1. 在 GitHub 新建仓库

- 打开 [GitHub New Repository](https://github.com/new)
- 仓库名例如：`douban-dewater` 或 `douban`
- 选 Public，不勾选 “Add a README”（本地已有）

### 2. 本地初始化并推送

在项目目录执行：

```bash
cd "/Users/pengjie.zhao/code testing/douban"

git init
git add .
git commit -m "Initial commit: 豆瓣脱水 Chrome 扩展"

# 替换为你的仓库地址
git remote add origin https://github.com/你的用户名/douban-dewater.git

git branch -M main
git push -u origin main
```

若使用 SSH：`git remote add origin git@github.com:你的用户名/douban-dewater.git`

### 3. 版本与发布

- **日常提交**：改完代码后 `git add .` → `git commit -m "描述"` → `git push`
- **打标签**：`git tag v1.0.0` → `git push origin v1.0.0`
- **发 Release**：仓库页 → Releases → Create a new release，选 tag，写更新说明

## 本地安装扩展

1. 克隆或下载本仓库到本地
2. 打开 Chrome → 扩展程序 → 管理扩展程序 → 开启「开发者模式」
3. 点击「加载已解压的扩展程序」，选择本仓库的 `douban` 文件夹

## 使用说明

1. 在扩展里配置 **Gemini API Key**（仅存本地）
2. 打开任意豆瓣书籍详情页（如 `https://book.douban.com/subject/...`）
3. 点击浏览器工具栏的扩展图标，打开悬浮面板
4. 点击「开始脱水」：抓取短评 → 调用 Gemini 生成准入指南 → 展示结果（同书 30 天内走缓存）
5. 脱水中可点击「停止」终止；切到其他标签页不会中断本次脱水

## 注意事项

- 需自备 [Gemini API Key](https://aistudio.google.com/apikey)
- 图标需包含 `icons/icon16.png`、`icon32.png`、`icon48.png`、`icon128.png`（若缺 `icon128`，可在 manifest 中移除对应项或补图）
