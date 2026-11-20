// SPDX-License-Identifier: AGPL-3.0-only
import {clamp, inverse, multiply, point} from './core.mjs';
import {relativeMatrix, textForEditing} from './svg.mjs';
import {runStyle} from './text-layout.mjs';

const firstNumber = value => parseFloat(value || '') || 0;

export function positionedText(text) {
  if (text.localName !== 'text' || text.hasAttribute('data-source-text') || text.querySelector('textPath')) return false;
  return text.hasAttribute('data-pdf-text') || [...text.querySelectorAll('tspan'), text]
    .some(span => (span.getAttribute('x') || '').trim().split(/[\s,]+/).length > 1);
}

function textFragments(text, matrix) {
  const spans = [...text.children];
  if (spans.some(span => span.localName !== 'tspan' || span.childElementCount || span.hasAttribute('transform'))) return [];
  if (spans.length && [...text.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) return [];
  return (spans.length ? spans : [text]).flatMap(span => {
    const content = textForEditing(text, span.textContent);
    if (!content) return [];
    const style = getComputedStyle(span), size = parseFloat(style.fontSize) * matrix[3];
    const x = firstNumber(span.getAttribute('x') ?? text.getAttribute('x'));
    const y = firstNumber(span.getAttribute('y') ?? text.getAttribute('y'));
    const origin = point(matrix, {x,y});
    const bounds = span.getBBox();
    const advance = Math.max(bounds.x + bounds.width - x, span.getComputedTextLength());
    return [{...origin, right: origin.x + advance * matrix[0], size, run: {
      text: content, fontFamily: style.fontFamily, fontSize: size, fontWeight: style.fontWeight,
      italic: style.fontStyle !== 'normal', fill: style.fill,
    }}];
  });
}

export function positionedFrame(elements, artwork) {
  const base = elements[0];
  if (!base || elements.some(text => text.localName !== 'text' || text.hasAttribute('data-object-text') || text.querySelector('textPath'))) return null;
  let baseInverse;
  try {baseInverse = inverse(relativeMatrix(base, artwork));} catch {return null;}
  const fragments = [];
  for (const text of elements) {
    const matrix = multiply(baseInverse, relativeMatrix(text, artwork));
    // A text box has one writing direction. Preserve differently rotated text as separate objects.
    if (Math.abs(matrix[1]) > .001 || Math.abs(matrix[2]) > .001 || matrix[0] <= 0 || matrix[3] <= 0 || Math.abs(matrix[0]-matrix[3]) > .01) return null;
    const parts = textFragments(text, matrix);
    if (!parts.length) return null;
    fragments.push(...parts);
  }
  fragments.sort((a,b) => a.y-b.y || a.x-b.x);
  const rows = [];
  for (const fragment of fragments) {
    let row = rows.at(-1);
    const similarBaseline = row && Math.abs(row.y-fragment.y) <= Math.max(.1, Math.max(row.size,fragment.size)*.2);
    const script = row && Math.min(row.size,fragment.size) < Math.max(row.size,fragment.size)*.82 &&
      Math.abs(row.y-fragment.y) < Math.max(row.size,fragment.size)*.55 &&
      row.parts.some(part => Math.abs(part.right-fragment.x) < row.size || Math.abs(fragment.right-part.x) < row.size);
    if (!similarBaseline && !script) {
      row = {y:fragment.y,size:fragment.size,parts:[]};
      rows.push(row);
    }
    if (fragment.size > row.size) {row.size=fragment.size;row.y=fragment.y;}
    row.parts.push(fragment);
  }

  const lineRatios = rows.slice(1).map((row,index) => (row.y-rows[index].y)/rows[index].size)
    .filter(ratio => ratio >= .7 && ratio <= 2);
  lineRatios.sort((a,b) => a-b);
  const spacing = clamp(lineRatios[Math.floor(lineRatios.length/2)] ?? 1.25, .7, 2);
  const runs = [];
  let previousRow = null;
  for (const row of rows) {
    row.parts.sort((a,b) => a.x-b.x);
    const first = row.parts[0];
    if (previousRow) {
      const paragraph = row.y-previousRow.y > previousRow.size*spacing*1.5 ||
        Math.abs(first.x-previousRow.parts[0].x) > Math.max(row.size,previousRow.size)*.65 ||
        Math.abs(row.size/previousRow.size-1) > .18;
      if (paragraph) runs.push({text:'\n'});
      else if (!/\s$/.test(runs.at(-1).text) && !/^\s/.test(first.run.text)) runs.push({text:' '});
    }
    let last = null;
    for (const fragment of row.parts) {
      const sharesBaseline = last && Math.abs(fragment.y-last.y) < row.size*.15;
      if (sharesBaseline && fragment.x-last.right > row.size*.15 && !/\s$/.test(last.run.text) && !/^\s/.test(fragment.run.text)) {
        runs.push({...runStyle(last.run),text:' '});
      }
      const baseline = fragment.y-row.y;
      const style = runStyle({...fragment.run,...(Math.abs(baseline) > .01 ? {baseline} : {})});
      runs.push({text:fragment.run.text,...style});
      last=fragment;
    }
    previousRow=row;
  }
  const left = Math.min(...fragments.map(fragment => fragment.x));
  const right = Math.max(...fragments.map(fragment => fragment.right));
  return {origin:{x:left,y:rows[0].y},width:Math.max(1,right-left),spacing,runs,multiline:rows.length>1};
}
