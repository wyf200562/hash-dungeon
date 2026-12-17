#!/usr/bin/env node
/**
 * 构建浏览器版：剥离 web/main.ts 的类型，内联进 web/index.template.html，
 * 生成仓库根目录的单文件 index.html（无模块、无外链、file:// 可直接打开）。
 * 用法: node scripts/build.mjs
 */
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsPath = join(root, "web", "main.ts");
const templatePath = join(root, "web", "index.template.html");
const outPath = join(root, "index.html");
const PLACEHOLDER = "/*__GAME_SCRIPT__*/";

const tsSource = readFileSync(tsPath, "utf8");
let js = stripTypeScriptTypes(tsSource, { mode: "strip" });

// 防呆：内联脚本里不能出现会提前闭合 <script> 的片段，也不应残留模块语法
if (/<\/script/i.test(js)) throw new Error("web/main.ts 中不能包含 </script 字面量");
js = js.replace(/^\s*\/\/# sourceMappingURL=.*$/gm, "").trimEnd();

// 语法自检：用 Function 构造器解析一遍剥离后的脚本（不执行）
try {
  new Function(js);
} catch (err) {
  throw new Error("剥离类型后的脚本存在语法错误: " + (err && err.message ? err.message : err));
}

const template = readFileSync(templatePath, "utf8");
if (!template.includes(PLACEHOLDER)) throw new Error("模板缺少占位符 " + PLACEHOLDER);
const html = template.replace(PLACEHOLDER, () => js);

// 产物自检：单文件、无外部资源、无模块脚本
const problems = [];
if (/type\s*=\s*["']module["']/i.test(html)) problems.push('发现 type="module" 脚本');
if (/https?:\/\//i.test(html)) problems.push("发现 http(s):// 外链");
if (/<(script|link|img|iframe|audio|video|source)\b[^>]*\b(src|href)\s*=/i.test(html)) problems.push("发现外部资源引用");
if (/^\s*(import|export)\b/m.test(js)) problems.push("剥离后的脚本残留 import/export 语句");
if (problems.length) throw new Error("产物检查失败: " + problems.join("; "));

writeFileSync(outPath, html, "utf8");
const htmlBytes = statSync(outPath).size;
const jsBytes = Buffer.byteLength(js, "utf8");
const tsLines = tsSource.split("\n").length;
console.log("构建成功: index.html");
console.log("  源文件: web/main.ts (" + tsLines + " 行) + web/index.template.html");
console.log("  内联脚本: " + jsBytes + " bytes (" + js.length + " 字符)");
console.log("  输出文件: index.html (" + htmlBytes + " bytes, " + (htmlBytes / 1024).toFixed(1) + " KB)");
console.log("  自检: 无外链 / 无 type=module / 无 import 语句 / 脚本语法可解析");
