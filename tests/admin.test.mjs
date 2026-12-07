import test from 'node:test';
import assert from 'node:assert/strict';
import { filteredAdminMoments, applyMomentBatch, renderAdmin } from '../js/admin.js';
import { creationStamp, renderSignature } from '../js/authorship.js';
import { validateBackup } from '../js/schema.js';

const seed = () => ({version:1,profile:{nameA:'wwb',nameB:'wsy',startDate:'2023-04-26',subtitle:''},
  moments:[{id:'old',title:'早期回忆',body:'湖边',date:'2025-04-26',category:'旅行',photos:['assets/photos/photo-01.webp'],liked:false},
    {id:'new',title:'散步',body:'晚风',date:'2026-12-07',category:'日常',photos:[],liked:true,...creationStamp('wsy')}],
  photos:[{id:'p',src:'assets/photos/photo-01.webp',title:'合影',date:'2025-04-26',category:'旅行',...creationStamp('wwb')}],anniversaries:[],wishes:[]});

test('authorship survives validation and old records remain unattributed', () => {
  const state = validateBackup(seed());
  assert.equal(state.moments[1].createdBy,'wsy');assert.equal(state.photos[0].createdBy,'wwb');
  assert.equal(state.moments[0].createdBy,undefined);
  assert.match(renderSignature(state.moments[1]),/from/);assert.match(renderSignature(state.moments[0]),/原上传者未记录/);
  state.moments[0].createdBy='<script>';assert.throws(()=>validateBackup(state),/身份/);
});
test('combined admin filters select only the intended author, dates and category', () => {
  const state=seed(),o={search:'晚风',author:'wsy',category:'日常',from:'2026-01-01',to:'2026-12-31',favorites:true};
  assert.deepEqual(filteredAdminMoments(state,o).map(m=>m.id),['new']);
  assert.deepEqual(filteredAdminMoments(state,{author:'legacy'}).map(m=>m.id),['old']);
  assert.equal(filteredAdminMoments(state,{from:'2026-12-31',to:'2026-01-01'}).length,0);
});
test('batch operations preserve unselected records, original authors and album photos', () => {
  const state=seed(),photos=structuredClone(state.photos),original=structuredClone(state.moments[1]);
  applyMomentBatch(state,['new'],'category','约会');assert.equal(state.moments[1].createdBy,original.createdBy);
  applyMomentBatch(state,['old'],'favorite');assert.equal(state.moments[0].liked,true);
  applyMomentBatch(state,['old'],'delete');assert.deepEqual(state.photos,photos);assert.equal(state.moments.length,1);
  assert.equal(state.moments[0].id,'new');assert.throws(()=>applyMomentBatch(state,['new'],'category',''),/分类/);
});
test('ordinary identities cannot render the management controls', () => {
  assert.doesNotMatch(renderAdmin(seed(),'wsy'),/admin-batch-delete/);
  assert.match(renderAdmin(seed(),'admin'),/admin-batch-delete/);
});
