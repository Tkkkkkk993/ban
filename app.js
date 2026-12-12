"use strict";

const $ = id => document.getElementById(id);
const PAGE_SIZE = 48;
const STORAGE = "naruto-ban-ballot-v1";
const renamedIds = new Map([
  ["大蛇丸【百战】", "大蛇丸【传说中的三忍】"],
  ["99393_Portrait", "大野木【忍界大战】"],
  ["千手柱间【侠隐江湖", "千手柱间【侠隐江湖】"],
]);
const catalog = new Map(NINJAS.map(ninja => [ninja.id, ninja]));
const selected = new Set();
const searchKey = text => text.normalize("NFKC").toLowerCase();
const keys = new Map(NINJAS.map(n => [n.id, searchKey(n.name + " " + n.id)]));
const byId = id => catalog.get(id);
let pickedOnly = false;
let page = 0;

function readDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(STORAGE));
    if (!draft) return;
    if (typeof draft.name === "string") $("player").value = draft.name.slice(0, 24);
    if (Array.isArray(draft.ids)) {
      for (const savedId of draft.ids) {
        const id = catalog.has(savedId) ? savedId : renamedIds.get(savedId);
        if (catalog.has(id)) selected.add(id);
      }
    }
  } catch { /* 私密浏览或损坏草稿同样可以继续投票。 */ }
}
function saveDraft() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify({name: $("player").value, ids: [...selected]}));
  } catch { /* 当前页面的选择保留在内存中。 */ }
}

function updateSelection() {
  $("picked-count").textContent = $("count").textContent = selected.size;
  $("copy").disabled = selected.size === 0;
  $("hint").textContent = selected.size ? "选好后复制到群聊" : "点击头像加入或移出 Ban 名单";
}

function paintCard(card, entry, order) {
  card.setAttribute("aria-pressed", String(Boolean(order)));
  card.setAttribute("aria-label", entry.name + (order ? "，已选第 " + order + " 位" : "，未选"));
  card.querySelector(".mark").textContent = order || "+";
}

function makeCard(entry, order) {
  const card = document.createElement("button");
  card.className = "card";
  card.dataset.id = entry.id;
  card.title = entry.name + " · " + entry.id;
  const art = document.createElement("span");
  art.className = "portrait";
  const img = document.createElement("img");
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.src = entry.image;
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.setAttribute("aria-hidden", "true");
  art.append(img, mark);
  const label = document.createElement("span");
  label.className = "card-name";
  const name = document.createElement("span");
  name.textContent = entry.name;
  label.append(name);
  card.append(art, label);
  paintCard(card, entry, order);
  return card;
}

function render(resetScroll = true) {
  const terms = searchKey($("search").value).trim().split(/\s+/).filter(Boolean);
  const pool = pickedOnly ? [...selected].map(byId) : NINJAS;
  const matches = pool.filter(entry => terms.every(term => keys.get(entry.id).includes(term)));
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  page = Math.min(Math.max(page, 0), pages - 1);
  const fragment = document.createDocumentFragment();
  const ranks = new Map([...selected].map((id, i) => [id, i + 1]));
  for (const entry of matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
    fragment.append(makeCard(entry, ranks.get(entry.id)));
  }
  $("cards").replaceChildren(fragment);
  $("all").setAttribute("aria-pressed", String(!pickedOnly));
  $("picked").setAttribute("aria-pressed", String(pickedOnly));
  $("empty").hidden = matches.length > 0;
  $("empty").textContent = terms.length ? "没有找到匹配的忍者，试试名字或编号。" : "还没有选中的忍者，可到「忍者图鉴」点选。";
  $("summary").textContent = terms.length ? "找到 " + matches.length + " 个忍者" : (pickedOnly ? "按选择顺序排列" : "共 " + matches.length + " 个忍者");
  $("page").textContent = (page + 1) + " / " + pages;
  $("prev").disabled = page === 0;
  $("next").disabled = page + 1 >= pages;
  if (resetScroll) $("scroll").scrollTop = 0;
}

$("cards").addEventListener("click", event => {
  const card = event.target.closest("button.card");
  if (!card) return;
  const id = card.dataset.id;
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  if (pickedOnly) render(false);
  else {
    const rank = new Map([...selected].map((key, i) => [key, i + 1]));
    for (const node of $("cards").children) paintCard(node, byId(node.dataset.id), rank.get(node.dataset.id));
  }
  updateSelection();
  saveDraft();
});

for (const [id, mode] of [["all", false], ["picked", true]]) {
  $(id).addEventListener("click", () => {
    pickedOnly = mode;
    $("search").value = "";
    page = 0;
    render();
  });
}
$("prev").addEventListener("click", () => { page--; render(); });
$("next").addEventListener("click", () => { page++; render(); });
$("search").addEventListener("input", () => { page = 0; render(); });
$("search").addEventListener("keydown", event => { if (event.key === "Enter" && !event.isComposing) $("search").blur(); });
$("player").addEventListener("input", () => { $("player").setCustomValidity(""); saveDraft(); });

function ballot(name, date) {
  const padded = n => String(n).padStart(2, "0");
  const stamp = date.getFullYear() + "-" + padded(date.getMonth() + 1) + "-" + padded(date.getDate()) +
    " " + padded(date.getHours()) + ":" + padded(date.getMinutes()) + ":" + padded(date.getSeconds());
  const lines = ["=====BAN投票开始=====", "玩家：" + name, "数量：" + selected.size, "名单："];
  for (const [index, entry] of [...selected].map(byId).entries()) {
    lines.push((index + 1) + ". " + entry.name.replaceAll("<", "＜").replaceAll(">", "＞") + " <" + entry.id + ">");
  }
  return [...lines, "时间：" + stamp, "=====BAN投票结束====="].join("\n");
}

function manualCopy(text) {
  $("vote-text").value = text;
  if (typeof $("manual").showModal === "function") $("manual").showModal();
  else $("manual").setAttribute("open", "");
  $("vote-text").focus();
  $("vote-text").select();
  $("vote-text").setSelectionRange(0, text.length);
}
$("close").addEventListener("click", () => {
  if ($("manual").close) $("manual").close();
  else $("manual").removeAttribute("open");
});
$("copy").addEventListener("click", async () => {
  const name = $("player").value.trim().replace(/\s+/g, " ");
  const reservedMarker = /BAN投票(?:开始|结束)/.test(name.replace(/\s/g, ""));
  if (!name || reservedMarker) {
    $("player").setCustomValidity(reservedMarker ? "昵称中请避开投票文本的开始和结束标记。" : "请先填写群昵称，方便组织者统计。");
    $("player").focus();
    $("player").reportValidity();
    return;
  }
  if (!selected.size) return;
  const text = ballot(name, new Date());
  try {
    await navigator.clipboard.writeText(text);
    $("hint").textContent = "投票文本已复制，可以粘贴到群聊";
  } catch {
    manualCopy(text);
  }
});

readDraft();
$("total").textContent = NINJAS.length;
updateSelection();
render();

