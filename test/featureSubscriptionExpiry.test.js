import test from 'node:test';
import assert from 'node:assert/strict';
import { expireFeatureSubscriptions } from '../src/services/featureSubscriptionExpiry.js';

const SCHOOL_A='11111111-1111-4111-8111-111111111111';
const SCHOOL_B='22222222-2222-4222-8222-222222222222';

test('subscription expiry runs in a separate tenant transaction for every school',async()=>{
  const contexts=[];
  const statements=[];
  const result=await expireFeatureSubscriptions({
    query:async sql=>{
      assert.match(sql,/select id from schools/);
      return {rows:[{id:SCHOOL_A},{id:SCHOOL_B}]};
    },
    runWithTenantContext:async(schoolId,callback)=>{contexts.push(schoolId);return callback();},
    transaction:async callback=>callback({
      query:async(sql,params)=>{
        statements.push({sql,params,schoolId:contexts.at(-1)});
        assert.equal(params[0],contexts.at(-1));
        assert.match(sql,/update school_feature_subscriptions/);
        assert.match(sql,/insert into school_feature_order_events/);
        return {rowCount:contexts.at(-1)===SCHOOL_A?2:0};
      },
    }),
  });
  assert.deepEqual(contexts,[SCHOOL_A,SCHOOL_B]);
  assert.deepEqual(result,{schoolsProcessed:2,subscriptionsExpired:2,failures:[]});
  assert.equal(statements.length,2);
});

test('one school expiry failure is reported while other schools continue',async()=>{
  const attempted=[];
  const result=await expireFeatureSubscriptions({
    query:async()=>({rows:[{id:SCHOOL_A},{id:SCHOOL_B}]}),
    runWithTenantContext:async(schoolId,callback)=>{attempted.push(schoolId);return callback();},
    transaction:async callback=>callback({
      query:async(_sql,params)=>{
        if(params[0]===SCHOOL_A) throw new Error('temporary tenant database error');
        return {rowCount:1};
      },
    }),
  });
  assert.deepEqual(attempted,[SCHOOL_A,SCHOOL_B]);
  assert.equal(result.subscriptionsExpired,1);
  assert.equal(result.failures.length,1);
  assert.equal(result.failures[0].schoolId,SCHOOL_A);
  assert.match(result.failures[0].message,/temporary tenant database error/);
});
