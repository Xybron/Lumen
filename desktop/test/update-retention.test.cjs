const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
test('confirming an update clears away old apps and nothing else, and reports a move that fails',async t=>{
 const {trashAppBackups}=await import('../scripts/update-retention.mjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-retention-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const backups=path.join(dir,'backups'),trash=path.join(dir,'trash'),list=async folder=>(await fs.readdir(folder)).sort();
 const older='Lumen-before-2026-11-18T10-00-00.000Z.app',previous='Lumen-before-2026-11-19T10-00-00.000Z.app';
 await fs.mkdir(trash);for(const name of [older,previous,'notes','media','preserved-station','Lumen-before-notes.app'])await fs.mkdir(path.join(backups,name),{recursive:true});
 await fs.writeFile(path.join(backups,'notes','notes.db'),'private notes');
 await fs.writeFile(path.join(backups,'Lumen-before-2026-11-16T10-00-00.000Z.app'),'not an app');
 await fs.symlink(path.join(backups,'media'),path.join(backups,'Lumen-before-2026-11-17T10-00-00.000Z.app'));
 const before=await list(backups);
 await assert.rejects(trashAppBackups(backups,()=>{throw Error('The Trash refused')}),/The Trash refused/);
 assert.deepEqual(await list(backups),before);
 const move=app=>fs.rename(app,path.join(trash,path.basename(app)));
 assert.deepEqual((await trashAppBackups(backups,move)).sort(),[older,previous]);
 assert.deepEqual(await list(trash),[older,previous]);
 assert.deepEqual(await list(backups),before.filter(name=>name!==older&&name!==previous));
 assert.equal(await fs.readFile(path.join(backups,'notes','notes.db'),'utf8'),'private notes');
 assert.deepEqual(await trashAppBackups(backups,move),[]);
});
