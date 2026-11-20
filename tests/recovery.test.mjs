import test from 'node:test';
import assert from 'node:assert/strict';
import {RecoveryScheduler} from '../src/recovery.mjs';

test('continuous editing still writes a recovery copy before the maximum interval',async()=>{
  const writes=[];let version=0;
  const recovery=new RecoveryScheduler({snapshot:()=>version,write:async value=>writes.push(value),clear:async()=>{},delay:40,maxDelay:85});
  const activity=setInterval(()=>{version++;recovery.changed();},10);
  await new Promise(resolve=>setTimeout(resolve,130));clearInterval(activity);
  assert.ok(writes.length>=1,'continuous typing must not postpone recovery indefinitely');
  await recovery.flush();assert.equal(writes.at(-1),version);await recovery.clear();
});
test('saving removes the draft after an in-flight recovery write and cancels later timers',async()=>{
  const events=[];let finish;
  const recovery=new RecoveryScheduler({snapshot:()=>1,write:()=>new Promise(resolve=>{events.push('write');finish=resolve;}),clear:async()=>events.push('clear'),delay:10,maxDelay:30});
  recovery.changed();const write=recovery.flush();await new Promise(resolve=>setTimeout(resolve,0));
  const clear=recovery.clear();assert.deepEqual(events,['write']);finish();await write;await clear;
  await new Promise(resolve=>setTimeout(resolve,40));assert.deepEqual(events,['write','clear']);
});
