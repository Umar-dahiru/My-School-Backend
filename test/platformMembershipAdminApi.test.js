import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPlatformRouter } from '../src/routes/platform.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const MEMBERSHIP_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';

function makeState({ role='teacher', status='active', activeAdmins=1 }={}) {
  return {
    membership: { id: MEMBERSHIP_ID, user_id: '44444444-4444-4444-8444-444444444444', role, status },
    activeAdmins,
    audit: [],
    updated: null,
    statements: [],
  };
}

function makeDatabase(state) {
  const client = {
    async query(sql, params=[]) {
      const statement=sql.replace(/\s+/g,' ').trim().toLowerCase();
      state.statements.push({statement,params});
      if(statement.startsWith('select id, user_id, role, status from school_memberships')) {
        return {rows: state.membership && params[0]===SCHOOL_ID && params[1]===MEMBERSHIP_ID ? [state.membership] : [],rowCount:state.membership?1:0};
      }
      if(statement.startsWith("select count(*)::int as total from school_memberships")) {
        return {rows:[{total:state.activeAdmins}],rowCount:1};
      }
      if(statement.startsWith('update school_memberships')) {
        state.updated={status:params[0],schoolId:params[1],membershipId:params[2]};
        return {rows:[{membershipId:MEMBERSHIP_ID,userId:state.membership.user_id,role:state.membership.role,status:params[0]}],rowCount:1};
      }
      if(statement.startsWith('insert into platform_audit_logs')) {
        state.audit.push({statement,params});
        return {rows:[],rowCount:1};
      }
      throw new Error('Unexpected transaction SQL: '+statement);
    },
  };
  return {
    async query(sql,params=[]) {
      const statement=sql.replace(/\s+/g,' ').trim().toLowerCase();
      state.statements.push({statement,params});
      if(statement.startsWith('select count(*)::int as total from school_memberships sm')) return {rows:[{total:1}],rowCount:1};
      if(statement.startsWith('select sm.id as "membershipid"')) return {rows:[{
        membershipId:MEMBERSHIP_ID,userId:state.membership.user_id,name:'School Teacher',
        email:'teacher@nextech.test',role:state.membership.role,status:state.membership.status,
        createdAt:'2026-12-08T00:00:00.000Z',
      }],rowCount:1};
      throw new Error('Unexpected query SQL: '+statement);
    },
    async queryOne(sql,params=[]) {
      const statement=sql.replace(/\s+/g,' ').trim().toLowerCase();
      state.statements.push({statement,params});
      if(statement.startsWith('select id from schools')) return params[0]===SCHOOL_ID?{id:SCHOOL_ID}:undefined;
      if(statement.startsWith('select count(*)::int as total from school_memberships sm')) return {total:1};
      throw new Error('Unexpected queryOne SQL: '+statement);
    },
    async transaction(callback) { return callback(client); },
  };
}

async function startApi(state) {
  const app=express();
  app.use(express.json());
  app.use('/api/platform',(req,_res,next)=>{req.user={id:ACTOR_ID,role:'platform_admin',isPlatformAdmin:true};next();},createPlatformRouter(makeDatabase(state)));
  app.use(errorHandler);
  const server=createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();
  return {
    request:async(path,body,method='GET')=>{
      const response=await fetch(`http://127.0.0.1:${address.port}${path}`,{
        method,headers:{'content-type':'application/json'},
        body:body===undefined?undefined:JSON.stringify(body),
      });
      return {status:response.status,body:await response.json()};
    },
    close:async()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())),
  };
}

test('SaaS Admin can list memberships for one school with school scope and pagination',async t=>{
  const state=makeState();
  const api=await startApi(state);t.after(()=>api.close());
  const response=await api.request(`/api/platform/schools/${SCHOOL_ID}/memberships?role=teacher&status=active&page=2&limit=10`);
  assert.equal(response.status,200);
  assert.equal(response.body.total,1);
  assert.equal(response.body.data[0].membershipId,MEMBERSHIP_ID);
  const listing=state.statements.find(x=>x.statement.startsWith('select sm.id as "membershipid"'));
  assert.deepEqual(listing.params,[SCHOOL_ID,'teacher','active']);
  assert.ok(listing.statement.includes('where sm.school_id = $1'));
});

test('SaaS Admin can disable a school membership and the action is audited',async t=>{
  const state=makeState({role:'teacher'});
  const api=await startApi(state);t.after(()=>api.close());
  const response=await api.request(`/api/platform/schools/${SCHOOL_ID}/memberships/${MEMBERSHIP_ID}/status`,{status:'disabled',reason:'Employment ended'},'PATCH');
  assert.equal(response.status,200);
  assert.equal(response.body.status,'disabled');
  assert.deepEqual(state.updated,{status:'disabled',schoolId:SCHOOL_ID,membershipId:MEMBERSHIP_ID});
  assert.equal(state.audit.length,1);
  assert.match(state.audit[0].statement,/school\.membership_status_changed/);
});

test('SaaS Admin cannot disable the last active school administrator',async t=>{
  const state=makeState({role:'school_admin',activeAdmins:1});
  const api=await startApi(state);t.after(()=>api.close());
  const response=await api.request(`/api/platform/schools/${SCHOOL_ID}/memberships/${MEMBERSHIP_ID}/status`,{status:'disabled',reason:'Admin leaving'},'PATCH');
  assert.equal(response.status,409);
  assert.equal(state.updated,null);
  assert.equal(state.audit.length,0);
});
