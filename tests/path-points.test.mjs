import assert from 'node:assert/strict';
import test from 'node:test';
import {joinPaths, movePathPoint, parsePath, pathData, removePathPoint, transformPath} from '../src/path-points.mjs';

test('relative commands, smooth handles, and compact arc flags preserve SVG geometry', () => {
  const path = parsePath('m10,20 5-5 h2e1 v10 c5 0 5 10 10 10 s5-10 10-10 q5 0 5 5 t5 5 a6 8 0 0110 4 z');
  assert.equal(pathData(path), 'M10 20 L15 15 L35 15 L35 25 C40 25 40 35 45 35 C50 35 50 25 55 25 Q60 25 60 30 Q60 35 65 35 A6 8 0 0 1 75 39 Z');
  assert.deepEqual(parsePath(pathData(path)), path);
  assert.throws(() => parsePath('M1 1 A4 5 0 2 0 6 7'));
});

test('moving an anchor carries its cubic handles and leaves other endpoints in place', () => {
  const path = parsePath('M0 0 C2 0 8 0 10 0 C12 0 14 10 20 10');
  const moved = movePathPoint(path,1,'end',{x:13,y:4});
  assert.equal(pathData(moved),'M0 0 C2 0 11 4 13 4 C15 4 14 10 20 10');
  assert.equal(pathData(movePathPoint(moved,1,'c2',{x:12,y:8})),'M0 0 C2 0 12 8 13 4 C15 4 14 10 20 10');
  assert.equal(path[1].end.x,10);
});

test('editing an explicitly closed endpoint keeps its coincident anchor closed', () => {
  const path = parsePath('M0 0 L10 0 L10 10 L0 0 Z');
  assert.equal(pathData(movePathPoint(path,3,'end',{x:2,y:4})),'M2 4 L10 0 L10 10 L2 4 Z');
  assert.equal(pathData(removePathPoint(parsePath('M0 0L10 0L10 10'),0)),'M10 0 L10 10');
});

test('joining transformed paths keeps each curve and reverses its handles if required', () => {
  const first = parsePath('M0 10 L0 0');
  const second = transformPath(parsePath('M20 0 C19 6 5 7 0 0'),[2,0,0,.5,2,0]);
  assert.equal(pathData(joinPaths(first,second)),'M0 10 L0 0 L2 0 C12 3.5 40 3 42 0');
  assert.equal(joinPaths(first,parsePath('M0 0L1 1Z')),null);
});
