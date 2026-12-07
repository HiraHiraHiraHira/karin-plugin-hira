import { t as Root } from "./root.js";
import { t as Config, u as atomicWriteFileSync } from "./config.js";
import { karinPathHtml, logger, render, segment } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import { karinPathBase } from "node-karin/root";
import crypto from "node:crypto";
// src/services/cardRender/styles.ts
const createDocument = (body, width = 920) => `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head style="display:none!important">
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, initial-scale=1">
<style style="display:none!important">
* { box-sizing: border-box; }

:root {
  --hira-bg: #f8f9fb;
  --hira-fg: #0f172a;
  --hira-muted: #64748b;
  --hira-border: rgba(15, 23, 42, 0.1);
  --hira-surface: #ffffff;
  --hira-surface-strong: #ffffff;

  --hira-blue: #3b82f6;
  --hira-violet: #8b5cf6;
  --hira-teal: #14b8a6;
  --hira-pink: #ec4899;
  --hira-amber: #f59e0b;
  --hira-green: #10b981;
  --hira-red: #ef4444;

  --hira-shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.08);
  --hira-shadow-md: 0 4px 12px rgba(0, 0, 0, 0.08);
  --hira-shadow-lg: 0 12px 32px rgba(0, 0, 0, 0.12);
}
html {
  background: var(--hira-bg);
}
body {
  margin: 0;
  width: ${width}px;
  background: var(--hira-bg);
  color: var(--hira-fg);
  font-family: "HarmonyOS Sans SC", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  line-height: 1.6;
}
#container {
  width: ${width}px;
  padding: 20px;
  background: var(--hira-bg);
}
.hira-render-shell {
  position: relative;
  isolation: isolate;
  width: 100%;
  min-height: 360px;
  border-radius: 16px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
  box-shadow: var(--hira-shadow-lg);
  overflow: hidden;
}
.hira-render-shell::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  opacity: 0.03;
  background-image:
    linear-gradient(var(--hira-fg) 1px, transparent 1px),
    linear-gradient(90deg, var(--hira-fg) 1px, transparent 1px);
  background-size: 32px 32px;
}
.render-content {
  position: relative;
  z-index: 2;
  padding: 32px;
}
.render-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  margin-bottom: 28px;
  padding-bottom: 20px;
  border-bottom: 2px solid var(--hira-border);
}
.system-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  margin-bottom: 12px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--hira-blue) 10%, transparent);
  color: var(--hira-blue);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.system-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.hero-word {
  margin: 0;
  color: var(--hira-fg);
  font-size: 42px;
  line-height: 1.2;
  font-weight: 900;
  letter-spacing: 0;
}
.module-meta {
  min-width: 180px;
  text-align: right;
}
.header-label {
  display: block;
  margin-bottom: 6px;
  color: var(--hira-muted);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.module-title {
  color: var(--hira-fg);
  font-size: 18px;
  line-height: 1.3;
  font-weight: 800;
}
.module-subtitle {
  margin-top: 8px;
  color: var(--hira-muted);
  font-size: 14px;
  line-height: 1.5;
  font-weight: 500;
}
.guide-watermark {
  position: absolute;
  top: 60px;
  right: 24px;
  z-index: 0;
  color: color-mix(in srgb, var(--hira-fg) 3%, transparent);
  font-size: 96px;
  line-height: 1;
  font-weight: 900;
  letter-spacing: 0;
  writing-mode: vertical-rl;
  user-select: none;
  pointer-events: none;
}
.corner-code {
  position: absolute;
  top: 20px;
  right: 24px;
  z-index: 0;
  color: color-mix(in srgb, var(--hira-fg) 20%, transparent);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 10px;
  letter-spacing: 0;
  user-select: none;
  pointer-events: none;
}
.dot-matrix {
  position: absolute;
  top: 20px;
  left: 24px;
  z-index: 0;
  display: grid;
  grid-template-columns: repeat(3, 4px);
  gap: 5px;
  opacity: 0.15;
}
.dot-matrix span {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--hira-fg);
}
.section-list {
  display: grid;
  gap: 32px;
  padding-bottom: 12px;
}
.command-section {
  position: relative;
}
.section-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 20px;
}
.section-bar {
  width: 4px;
  height: 32px;
  border-radius: 4px;
  background: var(--section-color, var(--hira-blue));
}
.section-title {
  margin: 0;
  color: var(--hira-fg);
  font-size: 32px;
  line-height: 1.2;
  font-weight: 900;
  letter-spacing: 0;
}
.subgroup-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 24px 0 16px;
  color: var(--hira-muted);
  font-size: 18px;
  line-height: 1.3;
  font-weight: 800;
}
.subgroup-title::before {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}
.command-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.command-item {
  display: flex;
  gap: 16px;
  min-height: 88px;
  padding: 18px;
  border-radius: 12px;
  background: var(--hira-surface-strong);
  border: 1px solid var(--hira-border);
}
.command-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  color: var(--section-color, var(--hira-blue));
  background: color-mix(in srgb, var(--section-color, var(--hira-blue)) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--section-color, var(--hira-blue)) 20%, transparent);
  font-size: 20px;
  font-weight: 900;
  line-height: 1;
}
.command-body {
  flex: 1;
  min-width: 0;
}
.command-title {
  margin: 0 0 6px;
  color: var(--hira-fg);
  font-size: 18px;
  line-height: 1.3;
  font-weight: 800;
  overflow-wrap: anywhere;
}
.command-desc {
  margin: 0;
  color: var(--hira-muted);
  font-size: 14px;
  line-height: 1.6;
  font-weight: 500;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.status-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.status-item {
  min-height: 110px;
  padding: 18px;
  border-radius: 12px;
  background: var(--hira-surface-strong);
  border: 1px solid var(--hira-border);
}
.status-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.status-label {
  color: var(--hira-muted);
  font-size: 13px;
  line-height: 1.4;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.status-pill {
  flex-shrink: 0;
  min-width: 52px;
  padding: 4px 10px;
  border-radius: 8px;
  text-align: center;
  font-size: 11px;
  line-height: 1.3;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0;
}
.status-ok {
  color: var(--hira-green);
  background: color-mix(in srgb, var(--hira-green) 12%, transparent);
}
.status-off {
  color: var(--hira-muted);
  background: color-mix(in srgb, var(--hira-muted) 12%, transparent);
}
.status-warn {
  color: var(--hira-amber);
  background: color-mix(in srgb, var(--hira-amber) 12%, transparent);
}
.status-info {
  color: var(--hira-blue);
  background: color-mix(in srgb, var(--hira-blue) 12%, transparent);
}
.status-value {
  margin: 0 0 8px;
  color: var(--hira-fg);
  font-size: 26px;
  line-height: 1.2;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.status-detail {
  margin: 0;
  color: var(--hira-muted);
  font-size: 14px;
  line-height: 1.5;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.update-panel {
  display: grid;
  gap: 20px;
}
.update-summary {
  display: grid;
  gap: 18px;
  padding: 20px;
  border-radius: 12px;
  background: var(--hira-surface-strong);
  border: 1px solid var(--hira-border);
}
.update-state-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.update-state-badge,
.update-source-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.3;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0;
}
.update-state-available {
  color: var(--hira-blue);
  background: color-mix(in srgb, var(--hira-blue) 12%, transparent);
}
.update-state-latest {
  color: var(--hira-green);
  background: color-mix(in srgb, var(--hira-green) 12%, transparent);
}
.update-state-preview {
  color: var(--hira-amber);
  background: color-mix(in srgb, var(--hira-amber) 12%, transparent);
}
.update-state-error {
  color: var(--hira-red);
  background: color-mix(in srgb, var(--hira-red) 12%, transparent);
}
.update-source-badge {
  color: var(--hira-violet);
  background: color-mix(in srgb, var(--hira-violet) 12%, transparent);
}
.update-flow {
  display: grid;
  grid-template-columns: 1fr 48px 1fr;
  align-items: stretch;
  gap: 14px;
}
.update-node {
  min-height: 96px;
  padding: 16px;
  border-radius: 12px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
}
.update-node-label {
  color: var(--hira-muted);
  font-size: 12px;
  line-height: 1.3;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.update-node-value {
  margin-top: 12px;
  color: var(--hira-fg);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 24px;
  line-height: 1.2;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.update-arrow {
  display: grid;
  place-items: center;
  border-radius: 12px;
  background: color-mix(in srgb, var(--hira-fg) 5%, transparent);
  color: var(--hira-muted);
  font-size: 24px;
  line-height: 1;
  font-weight: 900;
}
.update-meta-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.update-meta-card {
  min-height: 76px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
}
.update-meta-label {
  color: var(--hira-muted);
  font-size: 12px;
  line-height: 1.3;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.update-meta-value {
  margin-top: 10px;
  color: var(--hira-fg);
  font-size: 18px;
  line-height: 1.3;
  font-weight: 800;
  overflow-wrap: anywhere;
}
.update-change-list {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.update-change-list li {
  display: grid;
  grid-template-columns: 40px 1fr;
  align-items: start;
  gap: 14px;
  min-height: 52px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
}
.update-change-index {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--hira-blue), var(--hira-violet));
  color: #fff;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 13px;
  line-height: 1;
  font-weight: 900;
}
.update-change-text {
  color: var(--hira-fg);
  font-size: 15px;
  line-height: 1.5;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.update-empty,
.update-tip {
  margin: 0;
  padding: 14px 18px;
  border-radius: 12px;
  font-size: 14px;
  line-height: 1.6;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.update-empty {
  color: var(--hira-muted);
  background: color-mix(in srgb, var(--hira-muted) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--hira-muted) 15%, transparent);
}
.update-tip {
  color: var(--hira-teal);
  background: color-mix(in srgb, var(--hira-teal) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--hira-teal) 20%, transparent);
}
.resolver-card {
  display: grid;
  gap: 20px;
}
.resolver-summary {
  display: grid;
  gap: 14px;
  padding: 20px;
  border-radius: 12px;
  background: var(--hira-surface-strong);
  border: 1px solid var(--hira-border);
}
.resolver-platform {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--hira-blue) 12%, transparent);
  color: var(--hira-blue);
  font-size: 13px;
  line-height: 1.3;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0;
}
.resolver-title {
  margin: 0;
  color: var(--hira-fg);
  font-size: 30px;
  line-height: 1.3;
  font-weight: 900;
  overflow-wrap: anywhere;
}
.resolver-author,
.resolver-desc,
.resolver-url {
  margin: 0;
  color: var(--hira-muted);
  font-size: 15px;
  line-height: 1.6;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.resolver-desc {
  color: var(--hira-fg);
  font-weight: 500;
  white-space: pre-line;
}
.resolver-url {
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 12px;
}
.resolver-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.metric-card {
  min-height: 86px;
  padding: 16px;
  border-radius: 12px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
}
.metric-label {
  color: var(--hira-muted);
  font-size: 12px;
  line-height: 1.3;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0;
}
.metric-value {
  margin-top: 10px;
  color: var(--hira-fg);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 28px;
  line-height: 1.1;
  font-weight: 900;
}
.error-panel {
  display: grid;
  gap: 18px;
}
.error-reason {
  padding: 20px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--hira-red) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--hira-red) 20%, transparent);
}
.error-label {
  color: var(--hira-red);
  font-size: 12px;
  line-height: 1.3;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0;
}
.error-text {
  margin: 10px 0 0;
  color: var(--hira-red);
  font-size: 18px;
  line-height: 1.5;
  font-weight: 800;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.error-suggestion {
  padding: 16px 18px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--hira-amber) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--hira-amber) 20%, transparent);
  color: var(--hira-amber);
  font-size: 15px;
  line-height: 1.6;
  font-weight: 700;
}
.error-detail-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.error-detail-list li {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--hira-surface);
  border: 1px solid var(--hira-border);
  color: var(--hira-muted);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.render-footer {
  display: flex;
  justify-content: center;
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--hira-border);
  color: var(--hira-muted);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
}
</style>
</head>
<body>
${body}
</body>
</html>`;
// src/services/cardRender/types.ts
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const compactText = (value, maxLength) => {
	const text = value.replace(/\s+/g, " ").trim();
	return text.length > maxLength ? `${text.slice(0, maxLength - 1)}...` : text;
};
// src/services/cardRender/templates.ts
const iconText = (item) => compactText(item.icon || item.title.replace(/^#?/, "").trim().slice(0, 2) || "?", 2);
const dotMatrixHtml = `<div class="dot-matrix" aria-hidden="true">${"<span></span>".repeat(9)}</div>`;
const renderTemplateHtml = ({ eyebrow, hero, title, subtitle, watermark = hero, body, footer, width = 920 }) => createDocument(`<main id="container" data-template-engine="html-static">
  <section class="hira-render-shell">
    ${dotMatrixHtml}
    <div class="corner-code" aria-hidden="true">SYS.32.91</div>
    <div class="guide-watermark" aria-hidden="true">${escapeHtml(watermark)}</div>
    <div class="render-content">
      <header class="render-header">
        <div>
          <div class="system-line"><span class="system-dot"></span>${escapeHtml(eyebrow)}</div>
          <h1 class="hero-word">${escapeHtml(hero)}</h1>
        </div>
        <div class="module-meta">
          <span class="header-label">CURRENT MODULE</span>
          <div class="module-title">${escapeHtml(title)}</div>
          ${subtitle ? `<div class="module-subtitle">${escapeHtml(subtitle)}</div>` : ""}
        </div>
      </header>
      <div>${body}</div>
      ${footer ? `<footer class="render-footer">${escapeHtml(footer)}</footer>` : ""}
    </div>
  </section>
</main>`, width);
const sectionColors = [
	"#2563eb",
	"#f31260",
	"#0d9488",
	"#7c3aed",
	"#d97706"
];
const renderCommandItems = (items) => `
  <div class="command-grid">
    ${items.map((item) => `
    <article class="command-item">
      <div class="command-icon">${escapeHtml(iconText(item))}</div>
      <div class="command-body">
        <h3 class="command-title">${escapeHtml(item.title)}</h3>
        <p class="command-desc">${escapeHtml(item.description)}</p>
      </div>
    </article>`).join("")}
  </div>`;
const buildHelpCardHtml = (groups) => renderTemplateHtml({
	eyebrow: "SYSTEM READY",
	hero: "HELP",
	title: "插件帮助",
	subtitle: "常用命令、点歌、多平台解析和轻量功能一览",
	watermark: "GUIDE",
	footer: "Generated by karin-plugin-hira",
	body: `
    <div class="section-list">
      ${groups.map((group, index) => `
      <section class="command-section" style="--section-color: ${sectionColors[index % sectionColors.length]}">
        <div class="section-heading">
          <div class="section-bar"></div>
          <h2 class="section-title">${escapeHtml(group.title)}</h2>
        </div>
        ${renderCommandItems(group.items)}
        ${(group.subGroups || []).map((subGroup) => `
        <div class="subgroup">
          <h3 class="subgroup-title">${escapeHtml(subGroup.title)}</h3>
          ${renderCommandItems(subGroup.items)}
        </div>`).join("")}
      </section>`).join("")}
    </div>`
});
const statusText = (status) => ({
	ok: "ONLINE",
	off: "OFFLINE",
	warn: "WARNING",
	info: "INFO"
})[status || "info"];
const buildStatusCardHtml = (options) => renderTemplateHtml({
	eyebrow: options.eyebrow || "SYSTEM STATUS",
	hero: "STATUS",
	title: options.title,
	subtitle: options.subtitle,
	watermark: "STATE",
	footer: options.footer || "Generated by karin-plugin-hira",
	body: `
    <div class="status-grid">
      ${options.items.map((item) => {
		const status = item.status || "info";
		return `
        <article class="status-item">
          <div class="status-head">
            <div class="status-label">${escapeHtml(item.label)}</div>
            <div class="status-pill status-${status}">${statusText(status)}</div>
          </div>
          <div class="status-value">${escapeHtml(item.value)}</div>
          ${item.detail ? `<p class="status-detail">${escapeHtml(item.detail)}</p>` : ""}
        </article>`;
	}).join("")}
    </div>`
});
const updateStateText = (state) => ({
	available: "可更新",
	latest: "已最新",
	preview: "预览版",
	error: "异常"
})[state];
const updateActionText = (state) => ({
	available: "准备更新",
	latest: "无需操作",
	preview: "保持当前版本",
	error: "等待处理"
})[state];
const updateLagText = (options) => {
	if (typeof options.lagCount === "number") return `${options.lagCount} 次`;
	if (options.state === "latest") return "0 次";
	return options.latest && options.latest !== options.current ? "待确认" : "无差异";
};
const buildUpdateCardHtml = (options) => {
	const source = options.source || "Karin";
	const latest = options.latest || options.current;
	const details = (options.details || []).map((item) => compactText(item, 118)).filter(Boolean).slice(0, 6);
	const metaItems = [
		{
			label: "更新源",
			value: source
		},
		{
			label: "差异",
			value: updateLagText(options)
		},
		{
			label: "动作",
			value: updateActionText(options.state)
		},
		...options.meta || []
	].filter((item) => item.value);
	return renderTemplateHtml({
		eyebrow: "UPDATE CHECK",
		hero: "UPDATE",
		title: options.title,
		subtitle: options.subtitle || `${source} 更新检查结果`,
		watermark: "SYNC",
		footer: options.footer || "Generated by karin-plugin-hira",
		body: `
      <section class="update-panel">
        <div class="update-summary">
          <div class="update-state-row">
            <div class="update-state-badge update-state-${options.state}">${escapeHtml(updateStateText(options.state))}</div>
            <div class="update-source-badge">${escapeHtml(source)}</div>
          </div>
          <div class="update-flow">
            <article class="update-node">
              <div class="update-node-label">当前版本</div>
              <div class="update-node-value">${escapeHtml(options.current)}</div>
            </article>
            <div class="update-arrow">→</div>
            <article class="update-node">
              <div class="update-node-label">${options.state === "available" ? "目标版本" : "远程版本"}</div>
              <div class="update-node-value">${escapeHtml(latest)}</div>
            </article>
          </div>
          <div class="update-meta-grid">
            ${metaItems.map((item) => `
            <article class="update-meta-card">
              <div class="update-meta-label">${escapeHtml(item.label)}</div>
              <div class="update-meta-value">${escapeHtml(item.value)}</div>
            </article>`).join("")}
          </div>
        </div>
        ${details.length > 0 ? `<ul class="update-change-list">${details.map((detail, index) => `
          <li>
            <span class="update-change-index">${String(index + 1).padStart(2, "0")}</span>
            <span class="update-change-text">${escapeHtml(detail)}</span>
          </li>`).join("")}</ul>` : "<p class=\"update-empty\">远程没有返回可展示的变更摘要，当前只显示版本检查结果</p>"}
        ${options.tip ? `<p class="update-tip">${escapeHtml(options.tip)}</p>` : ""}
      </section>`
	});
};
const buildErrorCardHtml = (options) => renderTemplateHtml({
	eyebrow: "SYSTEM ERROR",
	hero: "ERROR",
	title: "诊断卡片",
	subtitle: options.subtitle || options.title,
	watermark: "FAIL",
	footer: "Generated by karin-plugin-hira",
	body: `
    <section class="error-panel">
      <div class="error-reason">
        <div class="error-label">${escapeHtml(options.title)}</div>
        <p class="error-text">${escapeHtml(options.reason)}</p>
      </div>
      ${options.suggestion ? `<div class="error-suggestion">${escapeHtml(options.suggestion)}</div>` : ""}
      ${(options.details || []).length > 0 ? `<ul class="error-detail-list">${(options.details || []).map((detail) => `<li>${escapeHtml(detail)}</li>`).join("")}</ul>` : ""}
    </section>`
});
// src/resolvers/media.ts
const trimUrl = (url) => url.trim().replace(/\\+$/g, "");
const resizeQueryPattern = /(?:imageView2|imageMogr2|x-oss-process|resize|thumbnail|thumb|blur|format\/webp|[?&](?:w|h|width|height|size)=)/i;
const normalizeMediaKey = (url) => {
	const clean = trimUrl(url);
	try {
		const parsed = new URL(clean);
		const rawSearch = parsed.search;
		if (rawSearch && resizeQueryPattern.test(rawSearch)) parsed.search = "";
		parsed.hash = "";
		return parsed.toString();
	} catch {
		return clean.replace(/[?#].*$/u, "");
	}
};
const widthFromUrl = (url) => {
	for (const pattern of [
		/(?:^|[/?&,])w[=_/-]?(\d{2,5})(?:\D|$)/i,
		/(?:^|[/?&,])width[=_-]?(\d{2,5})(?:\D|$)/i,
		/\/(\d{2,5})x\d{2,5}(?:\D|$)/i
	]) {
		const value = Number(url.match(pattern)?.[1]);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return 0;
};
const imageQuality = (url) => {
	const clean = trimUrl(url).toLowerCase();
	if (!clean) return "blurred";
	if (/blur|blurred|mosaic|placeholder|blurhash|imageMogr2\/blur/i.test(clean)) return "blurred";
	if (/\/(?:thumb|thumbnail|preview|small)(?:[/?#]|$)|(?:^|[?&])thumb=|\/s\d{2,3}\//i.test(clean)) return "thumbnail";
	const width = widthFromUrl(clean);
	if (width > 0 && width <= 320) return "thumbnail";
	if (/original|origin|large|raw|1080|1440|2160/i.test(clean)) return "original";
	return "normal";
};
const qualityBaseScore = (quality) => ({
	original: 4e3,
	normal: 3e3,
	thumbnail: 1e3,
	blurred: 0
})[quality];
const imageScore = (url) => qualityBaseScore(imageQuality(url)) + Math.min(widthFromUrl(url), 3e3);
const isUsableImageUrl = (url) => {
	const quality = imageQuality(url);
	return quality === "original" || quality === "normal";
};
const selectBestImageUrl = (values) => {
	const candidates = values.map((value) => typeof value === "string" ? value.trim() : "").filter(Boolean);
	if (candidates.length === 0) return void 0;
	return candidates.sort((left, right) => imageScore(right) - imageScore(left))[0];
};
const dedupeImageUrls = (urls, options = {}) => {
	const bestByKey = /* @__PURE__ */ new Map();
	for (const url of urls) {
		if (!url.trim()) continue;
		const key = normalizeMediaKey(url);
		const current = bestByKey.get(key);
		if (!current || imageScore(url) > imageScore(current)) bestByKey.set(key, url);
	}
	const values = [...bestByKey.values()];
	if (options.filterLowQuality === false) return values;
	const usable = values.filter(isUsableImageUrl);
	if (usable.length > 0) return usable;
	return values.filter((url) => imageQuality(url) !== "blurred");
};
const dedupeRichContentBlocks = (blocks, options = {}) => {
	if (options.dedupe === false) return blocks.filter((block) => {
		if (block.type === "text") return Boolean(block.text.trim());
		if (options.filterLowQuality === false) return Boolean(block.url.trim());
		return imageQuality(block.url) !== "blurred";
	});
	const bestImageByKey = /* @__PURE__ */ new Map();
	for (const block of blocks) {
		if (block.type !== "image") continue;
		const key = normalizeMediaKey(block.url);
		const current = bestImageByKey.get(key);
		if (!current || imageScore(block.url) > imageScore(current)) bestImageByKey.set(key, block.url);
	}
	const seenImages = /* @__PURE__ */ new Set();
	return blocks.filter((block) => {
		if (block.type === "text") return Boolean(block.text.trim());
		const key = normalizeMediaKey(block.url);
		if (seenImages.has(key)) return false;
		if (bestImageByKey.get(key) !== block.url) return false;
		if (options.filterLowQuality !== false && imageQuality(block.url) === "blurred") return false;
		seenImages.add(key);
		return true;
	});
};
// src/services/cardRender/resolverCards.ts
const mediaCount = (items) => Array.isArray(items) ? items.length : 0;
const metricCard = (label, value) => `
  <article class="metric-card">
    <div class="metric-label">${escapeHtml(label)}</div>
    <div class="metric-value">${escapeHtml(value)}</div>
  </article>`;
const resolverCountText = (value, unit) => value > 0 ? `${value} ${unit}` : "";
const stripResolverCommentSections = (value) => value.replace(/\n\n热门(?:评论|回复)\n[\s\S]*$/u, "").trim();
const resolverPreviewDocument = (body, width = 920) => `<!doctype html>
<html lang="zh-CN">
<head style="display:none!important">
<meta charset="utf-8">
<meta name="viewport" content="width=${width}, initial-scale=1">
<style style="display:none!important">
* { box-sizing: border-box; }
html {
  background: #f4f4f5;
}
body {
  margin: 0;
  width: ${width}px;
  background: #f4f4f5;
  color: #18181b;
  font-family: HarmonyOSHans-Regular, "HarmonyOS Sans SC", "Microsoft YaHei", "PingFang SC", Arial, sans-serif;
}
#container {
  width: ${width}px;
  padding: 8px;
  background: #f4f4f5;
}
.resolver-preview-shell {
  width: 100%;
  min-height: 360px;
  padding: 20px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid rgba(24, 24, 27, 0.08);
  box-shadow: none;
  overflow: hidden;
}
.resolver-preview-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}
.resolver-preview-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #52525b;
  font-size: 13px;
  line-height: 1.35;
  font-weight: 850;
}
.resolver-preview-brand-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--resolver-accent, #22c55e);
}
.resolver-preview-source {
  color: #a1a1aa;
  font-size: 12px;
  line-height: 1.35;
  font-weight: 800;
}
.resolver-preview-main {
  display: grid;
  grid-template-columns: 168px 1fr;
  gap: 20px;
  align-items: start;
}
.resolver-preview-main-no-cover {
  display: block;
}
.resolver-preview-cover {
  width: 168px;
  height: 168px;
  border-radius: 8px;
  object-fit: cover;
  background: #f4f4f5;
}
.resolver-preview-title {
  margin: 0;
  color: #18181b;
  font-size: 30px;
  line-height: 1.22;
  font-weight: 900;
  letter-spacing: 0;
  overflow-wrap: anywhere;
}
.resolver-preview-author {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 13px;
}
.resolver-preview-avatar,
.resolver-preview-avatar-fallback {
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: 999px;
}
.resolver-preview-avatar {
  object-fit: cover;
  background: #f4f4f5;
}
.resolver-preview-avatar-fallback {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--resolver-accent, #22c55e) 14%, white);
  color: var(--resolver-accent-strong, #14532d);
  font-size: 14px;
  font-weight: 900;
}
.resolver-preview-author-name {
  color: #27272a;
  font-size: 14px;
  line-height: 1.35;
  font-weight: 850;
}
.resolver-preview-author-meta {
  margin-top: 2px;
  color: #71717a;
  font-size: 12px;
  line-height: 1.35;
  font-weight: 650;
}
.resolver-preview-desc {
  margin: 16px 0 0;
  color: #3f3f46;
  font-size: 16px;
  line-height: 1.68;
  font-weight: 520;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.resolver-preview-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 15px;
}
.resolver-preview-chip {
  padding: 5px 9px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--resolver-accent, #22c55e) 9%, #f4f4f5);
  color: #3f3f46;
  font-size: 12px;
  line-height: 1.35;
  font-weight: 800;
}
.resolver-preview-divider {
  height: 1px;
  margin: 20px 0 14px;
  background: #e4e4e7;
}
.resolver-preview-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.resolver-preview-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  color: #71717a;
  font-size: 13px;
  line-height: 1.35;
  font-weight: 800;
}
.resolver-preview-mark {
  color: #d4d4d8;
  font-size: 11px;
  line-height: 1.35;
  font-weight: 850;
}
</style>
</head>
<body>
${body}
</body>
</html>`;
const resolverPlatformTones = {
	bilibili: {
		accent: "#00a1d6",
		strong: "#0369a1"
	},
	kuaishou: {
		accent: "#ff5f00",
		strong: "#c2410c"
	},
	xiaoheihe: {
		accent: "#16a34a",
		strong: "#14532d"
	},
	xiaohongshu: {
		accent: "#e11d48",
		strong: "#9f1239"
	},
	weibo: {
		accent: "#f59e0b",
		strong: "#92400e"
	},
	tieba: {
		accent: "#2563eb",
		strong: "#1e40af"
	},
	general: {
		accent: "#64748b",
		strong: "#334155"
	}
};
const resolverPlatformTone = (platform) => resolverPlatformTones[platform] || {
	accent: "#2563eb",
	strong: "#1e40af"
};
const resolverPreviewCover = (post) => {
	const cover = selectBestImageUrl([post.extras?.coverUrl, ...post.images]);
	return cover && isUsableImageUrl(cover) ? cover : void 0;
};
const avatarInitial = (author) => author.trim().slice(0, 1) || "?";
const buildResolverPreviewCardHtml = (post, defaultDescription, options = {}) => {
	const extras = post.extras || {};
	const commentsEnabled = options.commentsEnabled ?? true;
	const cover = resolverPreviewCover(post);
	const tags = (extras.tags || []).slice(0, 4);
	const title = compactText(post.title || post.displayName, 58);
	const rawDescription = commentsEnabled ? post.description : stripResolverCommentSections(post.description || "");
	const description = compactText(rawDescription || defaultDescription || `已识别${post.displayName}分享，完整内容将随后发送。`, 150);
	const author = post.author || post.displayName;
	const avatarText = avatarInitial(author);
	const meta = [extras.location, extras.createdAt ? String(extras.createdAt) : void 0].filter(Boolean).join(" · ");
	const images = dedupeImageUrls(post.images);
	const stats = [
		resolverCountText(mediaCount(images), "张图片"),
		resolverCountText(mediaCount(post.videos), "个视频"),
		commentsEnabled ? resolverCountText(mediaCount(extras.commentBlocks), "条评论") : ""
	].filter(Boolean);
	const tone = resolverPlatformTone(post.platform);
	return resolverPreviewDocument(`
    <main id="container">
      <article class="resolver-preview-shell" data-platform="${escapeHtml(post.platform)}" style="--resolver-accent: ${tone.accent}; --resolver-accent-strong: ${tone.strong};">
        <header class="resolver-preview-topbar">
          <div class="resolver-preview-brand"><span class="resolver-preview-brand-dot"></span>${escapeHtml(post.displayName)}</div>
          <div class="resolver-preview-source">Hira Resolver</div>
        </header>
        <section class="${cover ? "resolver-preview-main" : "resolver-preview-main-no-cover"}">
          ${cover ? `<img class="resolver-preview-cover" src="${escapeHtml(cover)}" alt="">` : ""}
          <div class="resolver-preview-content">
            <h1 class="resolver-preview-title">${escapeHtml(title)}</h1>
            <div class="resolver-preview-author">
              ${extras.authorAvatar ? `<img class="resolver-preview-avatar" src="${escapeHtml(extras.authorAvatar)}" alt="">` : `<div class="resolver-preview-avatar-fallback">${escapeHtml(avatarText)}</div>`}
              <div>
                <div class="resolver-preview-author-name">${escapeHtml(author)}</div>
                ${meta ? `<div class="resolver-preview-author-meta">${escapeHtml(meta)}</div>` : ""}
              </div>
            </div>
            <p class="resolver-preview-desc">${escapeHtml(description)}</p>
            ${tags.length > 0 ? `<div class="resolver-preview-chips">${tags.map((tag) => `<span class="resolver-preview-chip">#${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
          </div>
        </section>
        ${stats.length > 0 ? `
        <div class="resolver-preview-divider"></div>
        <footer class="resolver-preview-footer">
          <div class="resolver-preview-stats">${stats.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>
          <div class="resolver-preview-mark">karin-plugin-hira</div>
        </footer>` : ""}
      </article>
    </main>`);
};
const buildResolverCardHtml = (post) => {
	const title = post.title || `${post.displayName}解析结果`;
	const description = post.description ? compactText(post.description, 260) : "已识别分享链接，媒体内容将随卡片一并发送";
	return renderTemplateHtml({
		eyebrow: "RESOLVER RESULT",
		hero: "RESOLVE",
		title: "解析结果",
		subtitle: post.displayName,
		watermark: "POST",
		footer: "Generated by karin-plugin-hira",
		body: `
      <section class="resolver-card">
        <div class="resolver-summary">
          <div class="resolver-platform">${escapeHtml(post.displayName)}</div>
          <h2 class="resolver-title">${escapeHtml(compactText(title, 72))}</h2>
          ${post.author ? `<p class="resolver-author">作者：${escapeHtml(post.author)}</p>` : ""}
          <p class="resolver-desc">${escapeHtml(description)}</p>
          ${post.pageUrl ? `<p class="resolver-url">${escapeHtml(post.pageUrl)}</p>` : ""}
        </div>
        <div class="resolver-metrics">
          ${metricCard("平台", post.platform)}
          ${metricCard("图片", mediaCount(post.images))}
          ${metricCard("视频", mediaCount(post.videos))}
        </div>
      </section>`
	});
};
// src/services/cardRender.ts
const maxRetainedHtmlFilesPerCard = 20;
const pruneOldCardHtmlFiles = (dir, keepFile, limit = maxRetainedHtmlFilesPerCard) => {
	try {
		const entries = fs.readdirSync(dir).filter((entry) => entry.endsWith(".html")).map((entry) => {
			const fullPath = path.join(dir, entry);
			try {
				return {
					fullPath,
					mtimeMs: fs.statSync(fullPath).mtimeMs
				};
			} catch {
				return;
			}
		}).filter((item) => Boolean(item));
		if (entries.length <= limit) return;
		entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
		const keepNormalized = path.resolve(keepFile);
		for (const item of entries.slice(limit)) {
			if (path.resolve(item.fullPath) === keepNormalized) continue;
			fs.rmSync(item.fullPath, { force: true });
		}
	} catch (error) {
		logger.debug(`[${Root.pluginName}] Failed to prune card html dir ${dir}: ${error instanceof Error ? error.message : String(error)}`);
	}
};
const writeCardHtmlFile = (html, name) => {
	const safeName = name.replace(/[^\w.-]+/g, "_") || "card";
	const dir = path.join(karinPathHtml, Root.pluginName, `card-${safeName}`);
	fs.mkdirSync(dir, { recursive: true });
	const contentHash = crypto.createHash("md5").update(html).digest("hex").slice(0, 8);
	const file = path.join(dir, `${safeName}-${contentHash}.html`);
	if (fs.existsSync(file)) {
		const now = /* @__PURE__ */ new Date();
		fs.utimesSync(file, now, now);
		return file;
	}
	fs.writeFileSync(file, html, "utf8");
	pruneOldCardHtmlFiles(dir, file);
	return file;
};
/**
* 相同 HTML(+宽度) 直接复用上次截图, 参考 R apps/help.js:31-42 的 md5 缓存.
* 截图成本高且状态卡/帮助卡在短时间内高度重复; 限制条数避免常驻内存膨胀.
* 一次性卡片(点歌列表/解析预览)的 HTML 每次不同, 首次渲染不入缓存, 第二次遇到同一 key
* 才说明会被复用 (评审 I3), 避免 64 个 LRU 槽被一次性卡片挤满.
*/
const cardImageCache = /* @__PURE__ */ new Map();
const pendingCardImageKeys = /* @__PURE__ */ new Set();
const cardImageCacheLimit = 64;
const pendingCardKeysLimit = 256;
const readCardImageCache = (key) => {
	const cached = cardImageCache.get(key);
	if (!cached) return void 0;
	cardImageCache.delete(key);
	cardImageCache.set(key, cached);
	return cached;
};
const writeCardImageCache = (key, images) => {
	cardImageCache.set(key, images);
	while (cardImageCache.size > cardImageCacheLimit) {
		const oldest = cardImageCache.keys().next().value;
		if (oldest === void 0) break;
		cardImageCache.delete(oldest);
	}
};
const trackPendingCardKey = (key) => {
	pendingCardImageKeys.add(key);
	while (pendingCardImageKeys.size > pendingCardKeysLimit) {
		const oldest = pendingCardImageKeys.values().next().value;
		if (oldest === void 0) break;
		pendingCardImageKeys.delete(oldest);
	}
};
const renderCardImage = async ({ name, html, width = 760, writeHtml = writeCardHtmlFile, render: render$1 = render.render.bind(render) }) => {
	const cacheKey = crypto.createHash("md5").update(`${width}\n${html}`).digest("hex");
	const cached = readCardImageCache(cacheKey);
	if (cached) {
		logger.debug(`[${Root.pluginName}] Render card ${name}: cache hit`);
		return cached;
	}
	const file = writeHtml(html, name);
	const result = await render$1({
		name: `${Root.pluginName}/card-${name}`,
		file,
		selector: "#container",
		fullPage: false,
		type: "png",
		captureBeyondViewport: true,
		omitBackground: true,
		setViewport: {
			width,
			height: 900,
			deviceScaleFactor: 1
		},
		pageGotoParams: {
			waitUntil: "load",
			timeout: 1e4
		}
	});
	const images = (Array.isArray(result) ? result : [result]).map((image) => segment.image(`base64://${image}`));
	if (pendingCardImageKeys.delete(cacheKey)) writeCardImageCache(cacheKey, images);
	else trackPendingCardKey(cacheKey);
	logger.debug(`[${Root.pluginName}] Render card ${name}: ${file}, images=${images.length}`);
	return images;
};
const logCardRenderFailure = (name, error) => {
	const message = error instanceof Error ? error.stack || error.message : String(error);
	logger.error(`[${Root.pluginName}] Render card ${name} failed: ${message}`);
};
// src/switches/modules.ts
/**
* 顺序即 `#开关` 状态列表顺序。
*
* 解析拆成「平台级」而不是一个整体：群里往往只想关抖音，不想关 B站。
* `resolve` 作为上位模块保留，`#解析关闭` 一次关掉下面全部平台。
*/
const switchModules = [
	{
		id: "music",
		label: "点歌",
		aliases: [
			"点歌",
			"音乐",
			"点歌功能"
		]
	},
	{
		id: "resolve",
		label: "解析（全部平台）",
		aliases: [
			"解析",
			"链接解析",
			"解析功能"
		]
	},
	{
		id: "resolve:bilibili",
		label: "B站解析",
		aliases: [
			"B站",
			"b站",
			"哔哩哔哩",
			"哔哩",
			"bilibili"
		],
		parent: "resolve"
	},
	{
		id: "resolve:douyin",
		label: "抖音解析",
		aliases: ["抖音", "douyin"],
		parent: "resolve"
	},
	{
		id: "resolve:kuaishou",
		label: "快手解析",
		aliases: ["快手", "kuaishou"],
		parent: "resolve"
	},
	{
		id: "resolve:xiaohongshu",
		label: "小红书解析",
		aliases: [
			"小红书",
			"xhs",
			"xiaohongshu"
		],
		parent: "resolve"
	},
	{
		id: "resolve:weibo",
		label: "微博解析",
		aliases: ["微博", "weibo"],
		parent: "resolve"
	},
	{
		id: "resolve:tieba",
		label: "贴吧解析",
		aliases: ["贴吧", "tieba"],
		parent: "resolve"
	},
	{
		id: "resolve:xiaoheihe",
		label: "小黑盒解析",
		aliases: ["小黑盒", "xiaoheihe"],
		parent: "resolve"
	},
	{
		id: "resolve:general",
		label: "通用解析",
		aliases: [
			"通用解析",
			"通用",
			"其他平台"
		],
		parent: "resolve"
	},
	{
		id: "light",
		label: "轻量功能",
		aliases: ["轻量", "轻量功能"]
	},
	{
		id: "light:fun",
		label: "娱乐（全部）",
		aliases: ["娱乐"],
		parent: "light"
	},
	{
		id: "light:cat",
		label: "猫图",
		aliases: ["猫图", "cat"],
		parent: "light:fun"
	},
	{
		id: "light:buyer",
		label: "买家秀",
		aliases: ["买家秀"],
		parent: "light:fun"
	},
	{
		id: "light:tired",
		label: "累了",
		aliases: ["累了"],
		parent: "light:fun"
	},
	{
		id: "light:query",
		label: "查询（医药/软件）",
		aliases: [
			"查询",
			"医药",
			"医药查询",
			"推荐软件"
		],
		parent: "light"
	},
	{
		id: "translate",
		label: "翻译",
		aliases: ["翻译", "translate"]
	},
	{
		id: "summary",
		label: "AI 总结",
		aliases: [
			"总结",
			"AI总结",
			"ai总结",
			"网页总结"
		]
	}
];
/** 命令里可用的「关」动词，长的在前，保证 `打开` 不会被 `开` 抢先切掉。 */
const offVerbs = [
	"关闭",
	"禁用",
	"停用",
	"关掉",
	"关"
];
const onVerbs = [
	"开启",
	"启用",
	"打开",
	"开"
];
/** 模块 id → 定义 */
const moduleById = new Map(switchModules.map((module) => [module.id, module]));
/** 命令词（小写）→ 模块 id；同一命令词只允许指向一个模块 */
const moduleByAlias = /* @__PURE__ */ new Map();
for (const module of switchModules) for (const alias of module.aliases) moduleByAlias.set(alias.toLowerCase(), module.id);
/** 顶层根模块（无上位模块），`#全部关闭` 禁用这些即可覆盖全部子模块 */
const rootModuleIds = switchModules.filter((module) => !module.parent).map((module) => module.id);
switchModules.filter((module) => !switchModules.some((child) => child.parent === module.id)).map((module) => module.id);
/** 递归收集某个模块的所有子孙模块 id（不含自身） */
const collectDescendantIds = (moduleId) => {
	const result = [];
	const queue = [moduleId];
	const seen = /* @__PURE__ */ new Set([moduleId]);
	while (queue.length > 0) {
		const parentId = queue.shift();
		for (const candidate of switchModules) if (candidate.parent === parentId && !seen.has(candidate.id)) {
			seen.add(candidate.id);
			result.push(candidate.id);
			queue.push(candidate.id);
		}
	}
	return result;
};
switchModules.map((module) => module.id);
// src/switches/store.ts
const dataDir = () => path.join(karinPathBase, Root.pluginName, "data");
const file = () => path.join(dataDir(), "group-switches.json");
let cache;
const emptyFile = () => ({});
/** 读文件，按 mtime + size 缓存；手改文件后立刻生效，不用重启 */
const readFile = () => {
	try {
		const target = file();
		const stat = fs.statSync(target);
		if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.data;
		const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
		const data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : emptyFile();
		cache = {
			mtimeMs: stat.mtimeMs,
			size: stat.size,
			data
		};
		return data;
	} catch (error) {
		if (error?.code !== "ENOENT") logger.warn(`[karin-plugin-hira] 读取群开关配置失败，已回退为空状态: ${error}`);
		return emptyFile();
	}
};
/** 原子写：先写临时文件再 rename，兼容 Windows 覆盖冲突，避免进程被杀时留下半个 JSON */
const writeFile = (data) => {
	atomicWriteFileSync(file(), `${JSON.stringify(data, null, 2)}\n`);
	cache = void 0;
};
const groupSwitchKey = (selfId, groupId) => `${selfId}:${groupId}`;
const getGroupProfile = (selfId, groupId) => {
	const entry = readFile()[groupSwitchKey(selfId, groupId)];
	return {
		disabled: Array.isArray(entry?.disabled) ? entry.disabled.filter((id) => typeof id === "string") : [],
		updatedAt: entry?.updatedAt,
		updatedBy: entry?.updatedBy
	};
};
/**
* 模块是否生效：自己没被关，且链路上任何一个上位模块也没被关。
* 例如关掉 `解析` 后，`resolve:bilibili` 即使没写进 disabled 也算关闭。
*/
const isModuleEnabled = (selfId, groupId, moduleId) => {
	const disabled = getGroupProfile(selfId, groupId).disabled;
	if (!disabled.length) return true;
	let current = moduleId;
	const seen = /* @__PURE__ */ new Set();
	while (current && !seen.has(current)) {
		if (disabled.includes(current)) return false;
		seen.add(current);
		current = moduleById.get(current)?.parent;
	}
	return true;
};
/**
* 批量改开关。返回值里带上真正发生变化的条目，命令层用它拼回执。
* 关一个上位模块时，把下位模块里的同向记录清掉，避免「先关B站再关解析再开解析」留下历史残留。
*/
const applySwitchChanges = (selfId, groupId, changes, operator) => {
	const data = structuredClone(readFile());
	const key = groupSwitchKey(selfId, groupId);
	const current = new Set(data[key]?.disabled ?? []);
	const before = new Set(current);
	for (const change of changes) {
		if (change.enabled) {
			current.delete(change.moduleId);
			continue;
		}
		current.add(change.moduleId);
		for (const descendantId of collectDescendantIds(change.moduleId)) current.delete(descendantId);
	}
	const changed = changes.filter((change) => before.has(change.moduleId) === change.enabled).map((change) => ({
		moduleId: change.moduleId,
		enabled: change.enabled
	}));
	if (!changed.length) return [];
	data[key] = {
		disabled: [...current],
		updatedAt: Date.now(),
		updatedBy: operator
	};
	if (!data[key].disabled.length) delete data[key];
	writeFile(data);
	return changed;
};
const setAllModules = (selfId, groupId, enabled, operator) => {
	const data = structuredClone(readFile());
	const key = groupSwitchKey(selfId, groupId);
	if (enabled) {
		if (!data[key]) return false;
		delete data[key];
		writeFile(data);
		return true;
	}
	const current = new Set(data[key]?.disabled ?? []);
	if (rootModuleIds.every((id) => current.has(id)) && current.size === rootModuleIds.length) return false;
	data[key] = {
		disabled: [...rootModuleIds],
		updatedAt: Date.now(),
		updatedBy: operator
	};
	writeFile(data);
	return true;
};
const snapshotGroupSwitches = (selfId, groupId) => {
	const direct = new Set(getGroupProfile(selfId, groupId).disabled);
	return switchModules.map((module) => {
		let mutedBy;
		let current = module.parent;
		const seen = /* @__PURE__ */ new Set();
		while (current && !seen.has(current)) {
			if (direct.has(current)) {
				mutedBy = moduleById.get(current)?.label ?? current;
				break;
			}
			seen.add(current);
			current = moduleById.get(current)?.parent;
		}
		return {
			id: module.id,
			label: module.label,
			enabled: !direct.has(module.id) && !mutedBy,
			mutedBy
		};
	});
};
// src/shared/appRuntime.ts
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const errorMessage = (error) => error instanceof Error ? error.message : String(error);
const configuredCommandToPattern = (command) => {
	const normalized = command.trim().replace(/^#/, "");
	if (!normalized) return void 0;
	return escapeRegExp(normalized).replace(/\\ /g, "\\s*");
};
const createConfiguredCommandRegExp = (command, aliases) => {
	const patterns = [configuredCommandToPattern(command), ...aliases].filter(Boolean);
	return new RegExp(`^#?(?:${patterns.join("|")})$`, "i");
};
const isHiraAppEnabled = () => Config.app.enabled;
const isGroupMessage = (e) => Boolean(e.isGroup);
const groupIdOf = (e) => {
	const ctx = e;
	return ctx.groupId ?? ctx.contact?.peer ?? "";
};
const isAdminOrMaster = (e) => {
	const ctx = e;
	const role = ctx.sender?.role;
	return Boolean(ctx.isMaster || ctx.isAdmin || role === "owner" || role === "admin");
};
/**
* 群级功能开关：私聊/频道没有群号，直接按开启处理；
* 群聊按 `data/group-switches.json` 里该群的记录判断（含上位模块连带关闭）。
*/
const isGroupModuleEnabled = (e, moduleId) => {
	if (!isGroupMessage(e)) return true;
	const groupId = groupIdOf(e);
	if (!groupId) return true;
	return isModuleEnabled(e.selfId, groupId, moduleId);
};
export { selectBestImageUrl as C, buildUpdateCardHtml as D, buildStatusCardHtml as E, compactText as O, isUsableImageUrl as S, buildHelpCardHtml as T, buildResolverCardHtml as _, isGroupMessage as a, dedupeRichContentBlocks as b, applySwitchChanges as c, moduleByAlias as d, moduleById as f, renderCardImage as g, logCardRenderFailure as h, isAdminOrMaster as i, escapeHtml as k, setAllModules as l, onVerbs as m, errorMessage as n, isGroupModuleEnabled as o, offVerbs as p, groupIdOf as r, isHiraAppEnabled as s, createConfiguredCommandRegExp as t, snapshotGroupSwitches as u, buildResolverPreviewCardHtml as v, buildErrorCardHtml as w, imageQuality as x, dedupeImageUrls as y };

//# sourceMappingURL=appRuntime.js.map