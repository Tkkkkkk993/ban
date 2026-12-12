"use strict";

const el = id => document.getElementById(id);
const names = new Map(NINJAS.map(n => [n.id, n.name]));
const uniqueIds = new Map();
for (const {id, name} of NINJAS) uniqueIds.set(name, uniqueIds.has(name) ? null : id);

function delimitedRows(text, separator = ",") {
  const rows = [];
  let row = [], value = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && value === "") quoted = true;
    else if (c === separator) { row.push(value); value = ""; }
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(value); rows.push(row); row = []; value = "";
    } else value += c;
  }
  if (quoted) throw Error("表格引号未闭合，请重新复制完整单元格或导出文件。");
  row.push(value); rows.push(row);
  return rows;
}

function decodeText(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", {fatal:true}).decode(bytes); }
  catch { return new TextDecoder("gb18030").decode(bytes); }
}

// 腾讯导出表的 dimension 有时只有 A1，直接读实际存在的行和单元格。
function excelRows(bytes) {
  const files = fflate.unzipSync(bytes, {filter: item => /^xl\/.*(?:\.xml|\.rels)$/.test(item.name)});
  const nodes = (node, tag) => Array.from(node.getElementsByTagNameNS("*", tag));
  function xml(path) {
    if (!files[path]) throw Error("缺少工作表数据，请重新从腾讯文档导出 XLSX。");
    const doc = new DOMParser().parseFromString(decodeText(files[path]), "application/xml");
    if (nodes(doc, "parsererror").length) throw Error("工作表 XML 无法读取。");
    return doc;
  }
  const book = xml("xl/workbook.xml");
  const sheets = nodes(book, "sheet");
  const active = Number(nodes(book, "workbookView")[0]?.getAttribute("activeTab") || 0);
  const sheet = sheets[active] || sheets[0];
  const relId = sheet?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  const rel = nodes(xml("xl/_rels/workbook.xml.rels"), "Relationship").find(r => r.getAttribute("Id") === relId);
  if (!rel) throw Error("无法定位活动工作表。");
  const path = new URL(rel.getAttribute("Target"), "https://xlsx.local/xl/workbook.xml").pathname.slice(1);
  const richText = node => nodes(node, "t").map(t => t.textContent).join("");
  const strings = files["xl/sharedStrings.xml"] ? nodes(xml("xl/sharedStrings.xml"), "si").map(richText) : [];
  return nodes(xml(path), "row").map(row => nodes(row, "c").map(cell => {
    const type = cell.getAttribute("t");
    const value = nodes(cell, "v")[0]?.textContent || "";
    if (type === "inlineStr") return richText(cell);
    return type === "s" ? strings[Number(value)] || "" : value;
  }));
}

const startMark = /BAN\s*投票开始/;
const endMark = /BAN\s*投票结束/;
const playerLine = /^(?:玩家名字|玩家名|玩家|投票人|昵称)\s*[：:]\s*(.+)$/;
function collectRows(rows, isTable) {
  const voters = new Map(), issues = [];
  let duplicates = 0;
  for (const [index, row] of rows.entries()) {
    const lines = row.join("\n").replace(/\r\n?/g, "\n").split("\n").map(s => s.trim()).filter(Boolean);
    let vote;
    const fresh = () => ({name:"", stamp:"", items:new Map(), declared:null});
    const warn = reason => issues.push((isTable ? "第 " + (index + 1) + " 行：" : "") + reason);
    function finish(closed) {
      if (!vote) return;
      if (!vote.name || (!vote.items.size && vote.declared !== 0)) {
        warn("票面缺少玩家昵称或可识别的名单，已跳过。");
      } else {
        if (!closed) warn(vote.name + " 缺结束标记，请核对。");
        if (vote.declared !== null && vote.declared !== vote.items.size) warn(vote.name + " 的声明数量与识别数量不同。");
        const old = voters.get(vote.name);
        if (old) duplicates++;
        if (!old || vote.stamp > old.stamp) voters.set(vote.name, vote);
      }
      vote = null;
    }
    let recognized = false;
    for (const line of lines) {
      if (startMark.test(line)) { recognized = true; finish(false); vote = fresh(); continue; }
      if (endMark.test(line)) { finish(true); continue; }
      const player = line.match(playerLine);
      if (player) {
        recognized = true;
        if (vote?.name) finish(false);
        vote ||= fresh();
        vote.name = player[1].replace(/[=【】]/g, "").trim();
        continue;
      }
      if (!vote) continue;
      const count = line.match(/^(?:数量|票数|投票数|个数|总数)[：:]\s*(\d+)/);
      if (count) { vote.declared = Number(count[1]); continue; }
      const stamp = line.match(/^(?:时间|导出时间|生成时间)[：:]\s*(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(:\d\d)?/);
      if (stamp) { vote.stamp = stamp[1] + " " + stamp[2] + (stamp[3] || ":00"); continue; }
      const item = line.match(/^\d+\s*[.．、)）：:]\s*(.+)$/);
      if (!item) continue;
      const parts = item[1].match(/^(.*)[<＜]([^<>＜＞]+)[>＞]\s*$/);
      const label = (parts ? parts[1] : item[1]).trim();
      const id = parts ? parts[2].trim() : uniqueIds.get(label) || label;
      if (!parts) warn(vote.name + " 的「" + label + "」缺少 ID，请核对。");
      if (id) vote.items.set(id, label || id);
    }
    finish(false);
    if (!recognized && isTable && lines.length && (index > 0 || !/姓名|提交时间|投票文本|接龙|提交者|投票结果/.test(lines.join(" ")))) {
      warn("未识别到投票文本，已跳过。");
    }
  }
  const counts = new Map();
  for (const vote of voters.values()) for (const [id, label] of vote.items) {
    if (!counts.has(id)) counts.set(id, {id, name:names.get(id) || label, voters:[]});
    counts.get(id).voters.push(vote.name);
  }
  const ranking = [...counts.values()].sort((a,b) => b.voters.length - a.voters.length || (a.id < b.id ? -1 : 1));
  return {voters, ranking, issues, duplicates};
}

function desktopText(voters) {
  return [...voters.values()].map(v => {
    const lines = ["=====BAN投票开始=====", "玩家：" + v.name, "数量：" + v.items.size, "名单："];
    for (const [id,label] of v.items) lines.push((lines.length - 3) + ". " + label + " <" + id + ">");
    if (v.stamp) lines.push("时间：" + v.stamp);
    return lines.concat("=====BAN投票结束=====").join("\n");
  }).join("\n\n");
}

let current, generation = 0;
function show(rows, table) {
  current = collectRows(rows, table);
  const {voters, ranking, issues, duplicates} = current;
  el("status").textContent = voters.size ? "本轮统计完成。" : "没有识别到有效投票。请使用包含玩家昵称和编号名单的投票文本。";
  el("issues").hidden = !issues.length;
  el("issue-count").textContent = issues.length + " 条导入提醒";
  el("issue-list").replaceChildren(...issues.map(msg => { const li=document.createElement("li"); li.textContent=msg; return li; }));
  el("results").hidden = !voters.size;
  el("copy-fallback").hidden = true;
  el("totals").textContent = "参与 " + voters.size + " 人 · " + ranking.length + " 名忍者获票 · 合并重复提交 " + duplicates + " 份";
  const body = el("ranks");
  body.replaceChildren();
  ranking.forEach((entry,i) => {
    const row = body.insertRow();
    row.insertCell().textContent = i + 1;
    const cell = row.insertCell();
    cell.textContent = entry.name;
    const id = document.createElement("small"); id.textContent = entry.id; cell.append(id);
    row.insertCell().textContent = entry.voters.length;
    row.insertCell().textContent = entry.voters.join("、");
  });
}
el("sheet").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  const token = ++generation;
  el("results").hidden = el("issues").hidden = true;
  el("status").textContent = "正在读取接龙…";
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (token !== generation) return;
    if (/\.xlsx$/i.test(file.name)) show(excelRows(bytes), true);
    else if (/\.csv$/i.test(file.name)) show(delimitedRows(decodeText(bytes)), true);
    else if (/\.txt$/i.test(file.name)) show([[decodeText(bytes)]], false);
    else throw Error("请选择 CSV、XLSX 或 TXT 文件。");
  } catch (error) {
    if (token === generation) el("status").textContent = "读取失败：" + error.message;
  } finally {
    if (token === generation) event.target.value = "";
  }
});
el("parse").onclick = () => {
  generation++;
  const text = el("source").value;
  try {
    if (text.includes("\t")) show(delimitedRows(text, "\t"), true);
    else if (/^\s*"/.test(text) && /(?:^|\n)"(?:=|玩家)/.test(text)) show(delimitedRows(text, "\t"), true);
    else show([[text]], false);
  } catch (error) {
    el("results").hidden = el("issues").hidden = true;
    el("status").textContent = error.message;
  }
};
el("copy-result").onclick = async () => {
  const text = ["火影忍者公共 Ban 位统计", "参与人数：" + current.voters.size,
    ...current.ranking.map((x,i) => (i+1) + ". " + x.name + " — " + x.voters.length + "票")].join("\n");
  try { await navigator.clipboard.writeText(text); el("status").textContent = "已复制统计结果。"; }
  catch { const box=el("copy-fallback"); box.hidden=false; box.value=text; box.focus(); box.select(); }
};
el("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([desktopText(current.voters)], {type:"text/plain;charset=utf-8"}));
  const a = document.createElement("a"); a.href = url; a.download = "本轮Ban投票.txt"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
