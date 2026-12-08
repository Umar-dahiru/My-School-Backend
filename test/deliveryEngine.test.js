import test from 'node:test';
import assert from 'node:assert/strict';
import { runDelivery } from '../src/services/deliveryEngine.js';

function makeStore(blocks) {
  return {
    calls: [],
    async blocks() { return blocks; },
    async markSent(items, result) { this.calls.push({type:'sent',ids:items.map(x=>x.id),result}); },
    async markFailed(items, reason) { this.calls.push({type:'failed',ids:items.map(x=>x.id),reason}); },
  };
}

const block=(batch,ids)=>({batch,items:ids.map(id=>({id,address:id+'@example.test',name:id}))});

test('delivery engine records provider partial success and address-level failures',async()=>{
  const store=makeStore([block(1,['a','b','c'])]);
  const result=await runDelivery({
    store,
    send:async()=>({rejected:['a@example.test'],failures:[{address:'b@example.test',error:'Mailbox unavailable'}],ref:'batch-1'}),
  });
  assert.deepEqual(result,{sent:1,failed:2,stopped:null,note:''});
  assert.deepEqual(store.calls,[
    {type:'sent',ids:['c'],result:{rejected:['a@example.test'],failures:[{address:'b@example.test',error:'Mailbox unavailable'}],ref:'batch-1'}},
    {type:'failed',ids:['a'],reason:'The provider refused this address.'},
    {type:'failed',ids:['b'],reason:'Mailbox unavailable'},
  ]);
});

test('fatal account error marks the current block failed and stops later blocks',async()=>{
  const store=makeStore([block(1,['a']),block(2,['b'])]);
  const sent=[];
  const result=await runDelivery({
    store,
    send:async(items)=>{sent.push(items[0].id);const error=new Error('Invalid provider token');error.status=401;throw error;},
    isFatal:error=>error.status===401,
    describe:error=>error.message,
  });
  assert.deepEqual(result,{sent:0,failed:1,stopped:'account',note:'Invalid provider token'});
  assert.deepEqual(sent,['a']);
  assert.deepEqual(store.calls,[{type:'failed',ids:['a'],reason:'Invalid provider token'}]);
});

test('provider rate limit leaves the current and later blocks pending',async()=>{
  const store=makeStore([block(1,['a']),block(2,['b'])]);
  const error=new Error('Rate limit');
  error.status=429;
  const result=await runDelivery({
    store,
    send:async()=>{throw error;},
    isLimit:value=>value.status===429,
    describe:value=>value.message,
  });
  assert.deepEqual(result,{sent:0,failed:0,stopped:'limit',note:'Rate limit'});
  assert.deepEqual(store.calls,[]);
});

test('quota truncation sends only available recipients and leaves the remainder pending',async()=>{
  const store=makeStore([block(1,['a','b','c'])]);
  let sentIds=[];
  const result=await runDelivery({
    store,
    quota:async()=>2,
    send:async items=>{sentIds=items.map(item=>item.id);return {};},
  });
  assert.deepEqual(sentIds,['a','b']);
  assert.deepEqual(result,{sent:2,failed:0,stopped:'limit',note:'The daily sending limit has been reached. The rest will be sent automatically later.'});
  assert.deepEqual(store.calls,[{type:'sent',ids:['a','b'],result:{}}]);
});

test('repeated full-block failures stop delivery after the configured threshold',async()=>{
  const store=makeStore([block(1,['a']),block(2,['b']),block(3,['c'])]);
  let attempts=0;
  const result=await runDelivery({
    store,
    send:async()=>{attempts+=1;throw new Error('Temporary outage');},
    describe:error=>error.message,
    maxFailedInARow:2,
  });
  assert.equal(attempts,2);
  assert.equal(result.sent,0);
  assert.equal(result.failed,2);
  assert.equal(result.stopped,'repeated');
  assert.deepEqual(store.calls.map(x=>x.ids),[['a'],['b']]);
});

test('successful block resets the consecutive-failure counter',async()=>{
  const store=makeStore([block(1,['a']),block(2,['b']),block(3,['c']),block(4,['d'])]);
  const result=await runDelivery({
    store,
    send:async items=>{
      if(items[0].id==='a'||items[0].id==='c')throw new Error('Temporary outage');
      return {};
    },
    describe:error=>error.message,
    maxFailedInARow:2,
  });
  assert.equal(result.failed,2);
  assert.equal(result.sent,2);
  assert.equal(result.stopped,null);
  assert.deepEqual(store.calls.filter(x=>x.type==='sent').map(x=>x.ids),[['b'],['d']]);
});
