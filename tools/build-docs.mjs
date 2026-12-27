#!/usr/bin/env node
// criteria/aqsc-1.0.json から、読むための基準文書（Markdown）を作る。
// 基準の文言は JSON だけを直し、このスクリプトで文書を作り直す。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const criteriaUrl = new URL('../criteria/aqsc-1.0.json', import.meta.url);

export function render(criteria, key) {
  const category = criteria.categories[key];
  const lines = [
    `# ${key}　${category.title}　第${criteria.version}版`,
    '',
    `${key} — ${category.title_en} — version ${criteria.version}`,
    '',
    `- 策定　${criteria.scheme_owner}（${criteria.source}）`,
    `- 審査の単位　${category.unit}（${category.unit_en}）`,
    `- 適合の条件　全${category.items.length}項目を満たすこと`,
    '',
    '## 範囲',
    '',
    category.scope_limit,
    '',
    `> ${category.scope_limit_en}`,
    '',
    '## 項目',
    ''
  ];
  for (const item of category.items) {
    lines.push(
      `### ${item.id}　${item.title}`,
      '',
      `**${item.requirement}**`,
      '',
      `- 確認例　${item.evidence_example}`,
      `- 確認の方法　${item.method}`,
      `- 基準を満たさない例　${item.nonconforming_example}`,
      '',
      `> **${item.id} ${item.title_en}** — ${item.requirement_en}`,
      ''
    );
  }
  lines.push(
    '---',
    '',
    `この文書は \`criteria/aqsc-${criteria.version}.json\` から生成しています。「確認の方法」と「基準を満たさない例」は、AI MQL合同会社が第三者審査で用いる進め方の説明です（${criteria.source}/inspection）。`,
    ''
  );
  return lines.join('\n');
}

export function outputs() {
  const criteria = JSON.parse(fs.readFileSync(criteriaUrl, 'utf8'));
  return Object.keys(criteria.categories).map(key => ({
    file: new URL(`../criteria/${key.toLowerCase()}-${criteria.version}.md`, import.meta.url),
    text: render(criteria, key)
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  for (const { file, text } of outputs()) fs.writeFileSync(file, text);
  console.log('criteria/*.md を作り直しました');
}
