// SPDX-License-Identifier: AGPL-3.0-only
export class RecoveryScheduler{
  constructor({snapshot,write,clear,onStatus=()=>{},delay=2500,maxDelay=60000}){Object.assign(this,{snapshot,write,clearCopy:clear,onStatus,delay,maxDelay});this.chain=Promise.resolve();this.pending=false;}
  changed(){
    this.pending=true;this.onStatus('pending');clearTimeout(this.idle);
    this.idle=setTimeout(()=>this.flush(),this.delay);
    this.deadline||=setTimeout(()=>this.flush(),this.maxDelay);
  }
  stopTimers(){clearTimeout(this.idle);clearTimeout(this.deadline);this.idle=null;this.deadline=null;}
  flush(){
    this.stopTimers();if(!this.pending)return this.chain;
    this.pending=false;const snapshot=this.snapshot();
    this.chain=this.chain.catch(()=>{}).then(()=>this.write(snapshot)).then(()=>this.onStatus('saved'),error=>{this.onStatus('error');throw error;});
    // A timer-triggered write must not leave an unhandled rejection. Explicit
    // callers still receive the same failure through the returned promise.
    this.chain.catch(()=>{});return this.chain;
  }
  clear(){
    this.stopTimers();this.pending=false;
    this.chain=this.chain.catch(()=>{}).then(()=>this.clearCopy()).then(()=>this.onStatus('cleared'));
    this.chain.catch(()=>{});return this.chain;
  }
}
