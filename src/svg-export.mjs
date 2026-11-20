// SPDX-License-Identifier: AGPL-3.0-only
import {transformBox, union} from './core.mjs';
import {objectBounds, objects, relativeMatrix, svgElement} from './svg.mjs';

const definitionTags = new Set(['defs','clipPath','mask','marker','pattern','linearGradient','radialGradient','symbol']);
const localReference = value => value?.match(/#([^)'"\s]+)[)'"\s]*$/)?.[1];

function intersection(a, b) {
  if (!a) return null;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x+a.width, b.x+b.width)-x;
  const height = Math.min(a.y+a.height, b.y+b.height)-y;
  return width > 0 && height > 0 ? {x,y,width,height} : null;
}

function paintedBounds(element, artwork) {
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility !== 'visible') return null;
  const box = objectBounds(element, artwork);
  const [a,b,c,d] = relativeMatrix(element, artwork);
  const fixed = element.getAttribute('data-fixed-stroke');
  const strokeWidth = fixed === null ? parseFloat(style.strokeWidth) || 0 : +fixed;
  const unscaled = fixed !== null || style.vectorEffect === 'non-scaling-stroke';
  const joins = ['path','polyline','polygon','use'].includes(element.localName) && style.strokeLinejoin === 'miter';
  const miter = joins ? parseFloat(style.strokeMiterlimit) || 4 : 1;
  const cap = style.strokeLinecap === 'square' ? Math.SQRT2 : 1;
  const radius = style.stroke === 'none' ? 0 : strokeWidth/2 * Math.max(miter, cap);
  let padX = radius * (unscaled ? 1 : Math.hypot(a,c));
  let padY = radius * (unscaled ? 1 : Math.hypot(b,d));
  if (element.localName === 'rect' && radius) {
    // Square corners reach farther than a round stroke after rotation.
    padX = radius * (unscaled ? Math.SQRT2 : Math.abs(a)+Math.abs(c));
    padY = radius * (unscaled ? Math.SQRT2 : Math.abs(b)+Math.abs(d));
    if (unscaled && ((!b && !c) || (!a && !d))) padX = padY = radius;
  }
  for (const reference of [style.markerStart, style.markerMid, style.markerEnd]) {
    const id = localReference(reference);
    const marker = id && artwork.querySelector(`marker[id="${CSS.escape(id)}"]`);
    if (!marker) continue;
    const strokeUnits = marker.getAttribute('markerUnits') !== 'userSpaceOnUse';
    const factor = strokeUnits ? strokeWidth : 1;
    const width = marker.markerWidth.baseVal.value, height = marker.markerHeight.baseVal.value;
    const viewBox = marker.viewBox.baseVal;
    let extent = Math.hypot(width, height);
    if (viewBox.width > 0 && viewBox.height > 0) {
      const x = viewBox.x-marker.refX.baseVal.value, y = viewBox.y-marker.refY.baseVal.value;
      const dx = Math.max(Math.abs(x), Math.abs(x+viewBox.width));
      const dy = Math.max(Math.abs(y), Math.abs(y+viewBox.height));
      extent = Math.hypot(dx,dy) * Math.max(width/viewBox.width, height/viewBox.height);
    }
    const fixedHead = fixed !== null && element.hasAttribute('data-arrow-points') && strokeUnits;
    padX = Math.max(padX, extent * factor * (fixedHead ? 1 : Math.hypot(a,c)));
    padY = Math.max(padY, extent * factor * (fixedHead ? 1 : Math.hypot(b,d)));
  }
  return {x:box.x-padX,y:box.y-padY,width:box.width+2*padX,height:box.height+2*padY};
}

function clippingBounds(element, artwork) {
  const figure = element.matches('svg[data-figure-content]') ? element.parentElement : null;
  if (figure?.hasAttribute('data-placed-figure')) return objectBounds(figure, artwork);
  const clipId = localReference(element.getAttribute('clip-path'));
  const clip = clipId && artwork.querySelector(`clipPath[id="${CSS.escape(clipId)}"]`);
  const shape = clip?.firstElementChild;
  if (shape?.getBBox && clip.childElementCount === 1 &&
      clip.getAttribute('clipPathUnits') !== 'objectBoundingBox' &&
      !clip.hasAttribute('transform') && !shape.hasAttribute('transform')) {
    return transformBox(shape.getBBox(), relativeMatrix(element, artwork));
  }
  return null;
}

export function selectionExport(selection, artwork, page) {
  const ids = new Set(selection.map(element => element.getAttribute('data-object-id')));
  const outside = new Set(), boxes = [], clips = new Map();
  const leaves = selection.flatMap(element => element.localName === 'g' ? objects(element, true) : [element]);
  for (const element of leaves) {
    if (element.localName === 'g' || element.closest('[data-hidden="true"]')) continue;
    let bounds = intersection(paintedBounds(element, artwork), page);
    for (let parent = element; bounds && parent !== artwork; parent = parent.parentElement) {
      if (!clips.has(parent)) clips.set(parent, clippingBounds(parent, artwork));
      const clip = clips.get(parent);
      if (clip) bounds = intersection(bounds, clip);
    }
    if (bounds) boxes.push(bounds);
    else outside.add(element.getAttribute('data-object-id'));
  }
  const frame = union(boxes);
  if (!frame) return null;
  for (const key of ['x','y','width','height']) frame[key] = Number(frame[key].toFixed(8));
  return frame.width > 0 && frame.height > 0 ? {ids,outside,frame} : null;
}

export function selectionArtwork(source, {ids,outside}, {clipboard=false}={}) {
  const selected = new Set(objects(source, true).filter(element => ids.has(element.getAttribute('data-object-id'))));
  const branches = new Set();
  const copies = clipboard ? new Map() : null;
  for (const element of selected) {
    for (let parent = element; parent !== source && !branches.has(parent); parent = parent.parentElement) {
      branches.add(parent);
    }
  }
  // Keep the ancestors of selected objects so their transforms, clipping and inherited paint survive.
  function copyBranch(element, all = false) {
    const copy = element.cloneNode(false), keepAll = all || selected.has(element);
    copies?.set(element,copy);
    for (const child of element.childNodes) {
      if (child.nodeType !== Node.ELEMENT_NODE) {
        if (keepAll) copy.append(child.cloneNode(true));
        continue;
      }
      if (definitionTags.has(child.localName) || outside.has(child.getAttribute('data-object-id'))) continue;
      if (keepAll || branches.has(child) || (!clipboard && child.hasAttribute('data-page-background'))) {
        copy.append(copyBranch(child, keepAll));
      }
    }
    return copy;
  }

  const copy = copyBranch(source);
  const byId = new Map([...source.querySelectorAll('[id]')].map(element => [element.id, element]));
  const keptIds = new Set([...copy.querySelectorAll('[id]')].map(element => element.id));
  const needed = new Set(), resources = new Set();
  function findReferences(branch) {
    for (const element of [branch,...branch.querySelectorAll('*')]) {
      for (const {localName,value} of element.attributes) {
        if (localName === 'href') {
          if (value.startsWith('#')) needed.add(value.slice(1));
          continue;
        }
        for (const match of value.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) needed.add(match[1]);
      }
    }
  }
  findReferences(copy);
  for (const id of needed) {
    const resource = byId.get(id);
    if (!resource || keptIds.has(id)) continue;
    resources.add(resource);
    for (const element of [resource,...resource.querySelectorAll('[id]')]) keptIds.add(element.id);
    findReferences(resource);
  }
  if (resources.size) {
    const defs = svgElement('defs'), localDefs = new Map();
    for (const resource of resources) {
      let parent = resource.parentElement;
      while (parent && !resources.has(parent)) parent = parent.parentElement;
      if (parent) continue;
      const container=resource.parentElement;
      const owner=container?.localName==='defs'&&copies?.get(container.parentElement);
      if (owner) {
        // Keep a copied group's definitions with that group so masks remain editable.
        if (!localDefs.has(container)) {
          const local=container.cloneNode(false);
          owner.prepend(local);
          localDefs.set(container,local);
        }
        localDefs.get(container).append(resource.cloneNode(true));
      } else defs.append(resource.cloneNode(true));
    }
    if (defs.childElementCount)copy.prepend(defs);
  }
  return copy;
}
