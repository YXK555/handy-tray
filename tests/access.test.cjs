const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {resolveAsset,isTrusted,validateImport}=require('../src/access.cjs');
test('resolves only local UI assets without escaped path traversal',()=>{
  const root=path.resolve('ui');
  assert.equal(resolveAsset(root,'handy://app/assets/mascot-pig.png'),path.join(root,'assets','mascot-pig.png'));
  for(const url of ['https://app/orb.html','handy://other/orb.html','handy://app/%2e%2e%5coutside','handy://app/%00bad','handy://app/C:/outside'])assert.throws(()=>resolveAsset(root,url));
});
test('accepts IPC only from the known top-level local window',()=>{
  const frame={url:'handy://app/panel.html'},contents={mainFrame:frame};
  const windows=[{webContents:contents,isDestroyed:()=>false}];
  assert.equal(isTrusted({sender:contents,senderFrame:frame},windows),true);
  assert.equal(isTrusted({sender:contents,senderFrame:{url:frame.url}},windows),false);
  assert.equal(isTrusted({sender:{},senderFrame:frame},windows),false);
  frame.url='handy://app/fake.html';assert.equal(isTrusted({sender:contents,senderFrame:frame},windows),false);
});
test('validates explicit local file imports and supported shelves',()=>{
  const absolute=path.resolve('sample.txt');
  assert.deepEqual(validateImport([absolute],'files'),[absolute]);
  assert.throws(()=>validateImport(['relative.txt'],'files'));
  assert.throws(()=>validateImport([absolute],'unknown'));
  assert.throws(()=>validateImport(Array(201).fill(absolute),'files'));
});
