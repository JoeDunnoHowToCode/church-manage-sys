// 把一週的資料排版成可列印的週報。輸出是 HTML，由瀏覽器列印成 PDF。
// 這是資料的投影：這裡不讀取也不寫回任何狀態。
import type { Db } from './db.ts';
import { itemsForWeek, weekRow, type Item } from './repo.ts';
import { addDays, formatDate, parseDate, type IsoDate } from './week.ts';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// 不進系統的區塊，照原週報的順序留位。
export const PLACEHOLDERS: { block: string; title: string }[] = [
  { block: 'liturgy', title: '主日禮拜程序' },
  { block: 'roster', title: '聖工分擔' },
  { block: 'finance', title: '會務報告與奉獻報告' },
  { block: 'sermon', title: '講章大綱' },
];

export const SECTIONS: { category: string; title: string }[] = [
  { category: 'meeting', title: '團契聚會消息' },
  { category: 'church', title: '本會消息' },
  { category: 'fellowship', title: '團契消息' },
  { category: 'presbytery', title: '教界消息' },
  { category: 'prayer', title: '代禱事項' },
];

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatEventDate(iso: IsoDate | null): string {
  if (!iso) return '';
  const date = parseDate(iso);
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日(${WEEKDAYS[date.getUTCDay()]})`;
}

// 團契消息要看得出是哪個團契；內容開頭已經寫了團契名稱就不重複。
function messageText(item: Item): string {
  const text = item.body ?? item.topic ?? '';
  if (item.category !== 'fellowship' || text.startsWith(item.unitName)) return text;
  return `${item.unitName}：${text}`;
}

// 聚會類的項目照「日期 時間 主題 主理 地點」排；其餘就是一段文字。
function renderItem(item: Item): string {
  if (item.category === 'meeting') {
    const head = [formatEventDate(item.eventDate), item.eventTime].filter(Boolean).join(' ');
    const details = [
      item.topic ? `主題：${item.topic}` : '',
      item.leader ? `主理：${item.leader}` : '',
      item.place ? `地點：${item.place}` : '',
    ].filter(Boolean);
    return `<li class="meeting">
      <span class="lead">${escapeHtml(item.unitName)} ${escapeHtml(head)}</span>
      ${details.map((line) => `<span class="detail">${escapeHtml(line)}</span>`).join('')}
    </li>`;
  }
  return `<li>${escapeHtml(messageText(item))}</li>`;
}

function renderSection(title: string, items: Item[]): string {
  if (items.length === 0) return '';
  return `<section>
    <h2>${escapeHtml(title)}</h2>
    <ol>${items.map(renderItem).join('')}</ol>
  </section>`;
}

// masked 時只留區塊位置不給內容：團契端的預覽不該看到幹事貼上的財務資料。
function renderPlaceholder(db: Db, sunday: IsoDate, block: string, title: string, masked: boolean): string {
  if (masked) {
    return `<section><h2>${escapeHtml(title)}</h2>
    <p class="empty">此區塊由幹事貼上，預覽不顯示內容。</p></section>`;
  }
  const row = db
    .prepare('SELECT image_data, text FROM placeholder WHERE sunday = ? AND block = ?')
    .get(sunday, block) as { image_data: string | null; text: string | null } | undefined;

  if (row?.image_data) {
    return `<section><h2>${escapeHtml(title)}</h2>
      <img class="pasted" src="${escapeHtml(row.image_data)}" alt="${escapeHtml(title)}"></section>`;
  }
  if (row?.text) {
    return `<section><h2>${escapeHtml(title)}</h2>
      <pre class="pasted-text">${escapeHtml(row.text)}</pre></section>`;
  }
  return `<section><h2>${escapeHtml(title)}</h2>
    <p class="empty">此區塊由幹事貼上，尚未填寫。</p></section>`;
}

export function renderBulletin(
  db: Db,
  sunday: IsoDate,
  churchName: string,
  options: { maskPlaceholders?: boolean } = {},
): string {
  const week = weekRow(db, sunday);
  const items = itemsForWeek(db, sunday);
  const saturday = formatDate(addDays(parseDate(sunday), 6));

  const sections = SECTIONS.map(({ category, title }) =>
    renderSection(
      title,
      items.filter((item) => item.category === category),
    ),
  ).join('');

  const placeholders = PLACEHOLDERS.map(({ block, title }) =>
    renderPlaceholder(db, sunday, block, title, options.maskPlaceholders ?? false),
  ).join('');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>${escapeHtml(churchName)} 第${week?.seq ?? ''}週週報 ${escapeHtml(sunday)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body {
    font-family: "Noto Serif TC", "Songti TC", serif;
    font-size: 11pt; line-height: 1.7; color: #000; background: #fff; margin: 0;
  }
  header { border-bottom: 2.5pt solid #000; padding-bottom: 6pt; margin-bottom: 12pt; }
  header .row { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; }
  header h1 { font-size: 18pt; font-weight: 900; margin: 0; letter-spacing: 0.05em; }
  header .seq, header .span { font-size: 10pt; font-family: system-ui, sans-serif; }
  header .occasion { font-size: 11pt; margin-top: 4pt; }
  h2 {
    display: inline-block; background: #000; color: #fff;
    font-size: 11pt; font-weight: 700; letter-spacing: 0.12em;
    padding: 2pt 9pt 3pt; margin: 0 0 6pt;
  }
  section { margin-bottom: 14pt; break-inside: avoid; }
  ol { margin: 0; padding-left: 1.6em; }
  li { margin-bottom: 4pt; }
  li.meeting { list-style: none; margin-left: -1.6em; margin-bottom: 7pt; }
  li.meeting .lead::before { content: "◎"; margin-right: 3pt; }
  li.meeting .lead { font-weight: 700; display: block; }
  li.meeting .detail { display: block; padding-left: 1.2em; }
  .empty { color: #888; font-style: italic; margin: 0; }
  .pasted { max-width: 100%; }
  .pasted-text { font-family: inherit; white-space: pre-wrap; margin: 0; }
  @media screen {
    body { max-width: 190mm; margin: 0 auto; padding: 14mm 12mm; }
  }
</style>
</head>
<body>
<header>
  <div class="row">
    <h1>${escapeHtml(churchName)}週報</h1>
    <span class="seq">第 ${week?.seq ?? ''} 週</span>
  </div>
  <div class="row">
    <span class="occasion">${escapeHtml(week?.occasion ?? '')}</span>
    <span class="span">${escapeHtml(sunday)} ～ ${escapeHtml(saturday)}</span>
  </div>
</header>
${sections}
${placeholders}
</body>
</html>`;
}
