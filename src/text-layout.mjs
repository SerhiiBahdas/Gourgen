// SPDX-License-Identifier: AGPL-3.0-only
export function styledRuns(source){
  const runs=[],pattern=/(\*\*([^*]+)\*\*|\*([^*]+)\*|\^\{([^}]+)\}|_\{([^}]+)\})/g;
  let cursor=0;
  for(const match of String(source).matchAll(pattern)){
    if(match.index>cursor)runs.push({text:source.slice(cursor,match.index)});
    runs.push(match[2]?{text:match[2],bold:true}:match[3]?{text:match[3],italic:true}:match[4]?{text:match[4],script:'super'}:{text:match[5],script:'sub'});
    cursor=match.index+match[0].length;
  }
  if(cursor<source.length)runs.push({text:source.slice(cursor)});
  return runs;
}
export function plainRuns(runs){return runs.map(run=>run.text).join('');}
export function runStyle(run={}){
  const style={};
  if(typeof run.bold==='boolean')style.bold=run.bold;
  if(typeof run.italic==='boolean')style.italic=run.italic;
  if(['super','sub',null].includes(run.script))style.script=run.script;
  if(Number.isFinite(run.baseline))style.baseline=run.baseline;
  if(typeof run.fontFamily==='string'&&run.fontFamily.trim())style.fontFamily=run.fontFamily;
  if(Number.isFinite(run.fontSize)&&run.fontSize>0)style.fontSize=run.fontSize;
  if(/^(normal|bold|[1-9]00)$/.test(run.fontWeight??''))style.fontWeight=run.fontWeight;
  if(typeof run.fill==='string'&&/^(none|#[\da-f]{6}|rgba?\([\d.,\s%]+\))$/i.test(run.fill))style.fill=run.fill;
  return style;
}
function styledCharacters(runs){return runs.flatMap(run=>Array(run.text.length).fill(runStyle(run)));}
function compactStyles(text,styles){
  const runs=[];let offset=0;
  for(const char of text){const style=runStyle(styles[offset]),previous=runs.at(-1);if(previous&&JSON.stringify(runStyle(previous))===JSON.stringify(style))previous.text+=char;else runs.push({text:char,...style});offset+=char.length;}
  return runs;
}
export function replaceRunText(runs,before,after,typingStyle=null){
  if(plainRuns(runs)!==before)runs=[{text:before}];
  let start=0,end=0;
  while(start<before.length&&start<after.length&&before[start]===after[start])start++;
  while(end<before.length-start&&end<after.length-start&&before[before.length-1-end]===after[after.length-1-end])end++;
  const styles=styledCharacters(runs),removed=before.length-start-end,inserted=after.length-start-end;
  const inherit={...(styles[removed?start:Math.max(0,start-1)]||styles[start]||{}),...runStyle(typingStyle||{})};
  return compactStyles(after,[...styles.slice(0,start),...Array.from({length:inserted},()=>inherit),...(end?styles.slice(-end):[])]);
}
export function formatRunRange(runs,start,end,patch){
  const text=plainRuns(runs),styles=styledCharacters(runs),format=runStyle(patch);let offset=0;
  for(const char of text){
    if(offset<end&&offset+char.length>start)for(let index=offset;index<offset+char.length;index++)styles[index]={...styles[index],...format};
    offset+=char.length;
  }
  return compactStyles(text,styles);
}
export function stylesInRange(runs,start,end){
  let offset=0;const found=[];
  for(const run of runs){const next=offset+run.text.length;if(start===end?(start===0?offset===0:offset<start&&next>=start):offset<end&&next>start)found.push(runStyle(run));offset=next;}
  return found.length?found:[{}];
}
function wordsFromRuns(runs){
  const words=[];let word=[],offset=0,start=0;
  const flush=()=>{if(word.length){words.push({kind:'word',runs:word,start,end:offset});word=[];}};
  for(const run of runs)for(const piece of run.text.split(/(\n|[^\S\n]+)/)){
    if(!piece)continue;
    if(piece==='\n'){flush();words.push({kind:'break',runs:[],start:offset,end:offset+1});}
    else if(/^\s+$/.test(piece)){flush();words.push({kind:'space',runs:[{...run,text:piece}],start:offset,end:offset+piece.length});}
    else{if(!word.length)start=offset;word.push({...run,text:piece});}
    offset+=piece.length;
  }
  flush();return words;
}
function splitWord(runs,width,measure){
  const first=[],rest=[];let finished=false;
  for(const run of runs){
    let left='',right='';
    for(const char of run.text){
      if(!finished&&measure([...first,{...run,text:left+char}])<=width)left+=char;
      else{finished=true;right+=char;}
    }
    if(left)first.push({...run,text:left});if(right)rest.push({...run,text:right});
  }
  return [first,rest];
}
export function flowText(runs,{slot,measure,maxRows=5000,align='start',lineSize=null}){
  const words=wordsFromRuns(runs),lines=[];let index=0,wrapped=false,trailingBreak=false,previous=null;
  for(let row=0;row<maxRows&&(index<words.length||trailingBreak);row++){
    let firstWord=index;
    while(lineSize&&wrapped&&words[firstWord]?.kind==='space')firstWord++;
    let size=lineSize?.(words[firstWord]?.runs||[]);
    const place=height=>slot(row,height,previous);
    let area=place(size);
    if(!area){if(lineSize)break;continue;}
    if(area.width<=0){previous=area;continue;}
    const parts=[];let width=0,forceBreak=trailingBreak,start=words[index]?.start??plainRuns(runs).length,end=start;
    const skipLeadingSpace=wrapped;trailingBreak=false;
    while(index<words.length){
      const word=words[index];
      if(word.kind==='break'){end=word.start;index++;forceBreak=true;trailingBreak=index===words.length;break;}
      if(word.kind==='space'&&!parts.length&&skipLeadingSpace){index++;start=end=word.end;continue;}
      const advance=measure(word.runs);
      // Literal trailing spaces belong to the line being edited, even when
      // they hang past its wrap width. Only soft-wrap separators are trimmed.
      const trailingSpace=word.kind==='space'&&(index===words.length-1||words[index+1].kind==='break');
      const nextSize=lineSize?Math.max(size,lineSize(word.runs)):size;
      const nextArea=nextSize===size?area:place(nextSize);
      if(nextArea?.width>0&&(width+advance<=nextArea.width+.00001||trailingSpace)){
        area=nextArea;size=nextSize;parts.push(...word.runs);width+=advance;end=word.end;index++;continue;
      }
      if(!parts.length){
        const [first,rest]=splitWord(word.runs,area.width,measure);
        if(first.length){parts.push(...first);width=measure(first);end=word.start+plainRuns(first).length;if(rest.length)words[index]={...word,runs:rest,start:end};else index++;}
      }
      break;
    }
    wrapped=index<words.length&&!forceBreak;
    if(wrapped)while(parts.length&&/^\s+$/.test(parts.at(-1).text)){const space=parts.pop();width-=measure([space]);end-=space.text.length;}
    if(lineSize&&parts.length){
      const actualSize=lineSize(parts);
      if(actualSize<size){const shorter=place(actualSize);if(shorter?.width>=Math.min(width,area.width))area=shorter;}
    }
    const available=Number.isFinite(area.width)?area.width:0;
    const offset=align==='middle'?(available-width)/2:align==='end'?available-width:0;
    if(parts.length||forceBreak){
      const line={x:area.x+offset,y:area.y,width,runs:parts,start,end};
      if(lineSize)Object.assign(line,{top:area.top,size:area.size});
      lines.push(line);
    }
    previous=area;
  }
  return {lines,overflow:words.slice(index).reduce((count,word)=>count+(word.kind==='break'?1:plainRuns(word.runs).length),trailingBreak?1:0)};
}

export function flowAreaText(runs, area, {measure, align, lineSize, lineHeight, centered=false}) {
  const height=area.bottom-area.top;
  const flowAt=offset=>flowText(runs,{measure,align,lineSize,slot:(_row,size,previous)=>
    area.slotAt(previous?previous.top+previous.size*lineHeight:area.top+offset,size),
  });
  const top=flowAt(0);
  if(!centered||height<=0)return top;
  const center=area.top+height/2;
  if (runs.every(run => !run.text)) {
    // A blank block still needs a position for the on-canvas caret.
    const size=lineSize([]),position=area.slotAt(center-size/2,size);
    if (!position?.width) return top;
    const x = position.x + position.width * (align === 'middle' ? .5 : align === 'end' ? 1 : 0);
    return {lines: [{x, y: position.y, width: 0, runs: [], start: 0, end: 0}], overflow: 0};
  }

  const distance = ({lines}) => lines.length
    ? center-(lines[0].top+lines.at(-1).top+lines.at(-1).size)/2
    : (height-lineSize(runs))/2;
  let best = top, offset = 0, target = distance(top);
  // Reflow at the new position because the usable width can vary with height.
  for (let pass = 0; pass < 4; pass++) {
    target = Math.max(0, Math.min(height, target));
    if (Math.abs(target - offset) < .01) break;
    const candidate = flowAt(target);
    if (!candidate.lines.length || candidate.overflow > best.overflow) {
      target = (offset + target) / 2;
      continue;
    }
    if (candidate.overflow < best.overflow || Math.abs(distance(candidate)) < Math.abs(distance(best))) best = candidate;
    offset = target;
    target += distance(candidate);
  }
  return best;
}
