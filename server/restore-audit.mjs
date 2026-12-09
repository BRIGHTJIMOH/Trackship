import {createHash,createDecipheriv} from 'node:crypto';
const ident=name=>{if(!/^[a-z_][a-z0-9_]*$/i.test(name))throw new Error('Unsupported database identifier.');return '"'+name+'"';};
export async function auditRestoredDatabase(client,{schema='public',identityKey}={}){
 ident(schema);const tables={};let encrypted=0,verified=0;
 let key=null;if(typeof identityKey==='string'&&identityKey.length>=32)key=/^[a-f0-9]{64}$/.test(identityKey)?Buffer.from(identityKey,'hex'):createHash('sha256').update(identityKey).digest();
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  const names=(await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE' ORDER BY table_name",[schema])).rows.map(r=>r.table_name);
  for(const name of names){
   const columns=(await client.query('SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[schema,name])).rows;
   const rows=(await client.query('SELECT * FROM '+ident(schema)+'.'+ident(name))).rows;
   const serial=rows.map(row=>JSON.stringify(columns.map(c=>row[c.column_name]??null))).sort();
   const checksum=createHash('sha256');for(const row of serial)checksum.update(row+'\n');
   tables[name]={rowCount:rows.length,columns,sha256:checksum.digest('hex')};
   if(['vendor_accounts','rider_profiles'].includes(name))for(const row of rows)if(row.identity_cipher){
    encrypted++;if(!key)continue;
    try{const p=JSON.parse(row.identity_cipher),cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(p.iv,'hex'));cipher.setAuthTag(Buffer.from(p.tag,'hex'));JSON.parse(Buffer.concat([cipher.update(Buffer.from(p.data,'hex')),cipher.final()]).toString());verified++;}
    catch{throw new Error('Existing identity key does not decrypt the restored identity records.');}
   }
  }
  const sequences={};const seq=(await client.query('SELECT sequencename FROM pg_sequences WHERE schemaname=$1 ORDER BY sequencename',[schema])).rows;
  for(const {sequencename}of seq){const row=(await client.query('SELECT last_value::text,is_called FROM '+ident(schema)+'.'+ident(sequencename))).rows[0];sequences[sequencename]=row;}
  const objects=(await client.query("SELECT 'index' AS kind,indexname AS name,indexdef AS definition FROM pg_indexes WHERE schemaname=$1 UNION ALL SELECT 'trigger',t.tgname,pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND NOT t.tgisinternal UNION ALL SELECT 'constraint',c.relname||'.'||k.conname,pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 UNION ALL SELECT 'function',p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.prokind IN ('f','p') ORDER BY kind,name,definition",[schema])).rows;
  const schemaSha256=createHash('sha256').update(JSON.stringify(objects)).digest('hex');
  await client.query('ROLLBACK');
  return {format:'sendrack-restore-audit-v1',schema,tables,sequences,schemaSha256,identity:{encryptedRecords:encrypted,verifiedRecords:verified,keyConfigured:Boolean(key),verified:Boolean(key)&&encrypted>0&&verified===encrypted}};
 }catch(error){await client.query('ROLLBACK');throw error;}
}
export function compareRestoreAudits(source,target){
 if(source?.format!=='sendrack-restore-audit-v1'||target?.format!==source.format)throw new Error('Unsupported source/target audit format.');
 const differences=[];
 for(const required of ['vendor_accounts','rider_profiles','shipments'])if(!source.tables[required]||!target.tables[required])differences.push('missing_required_table:'+required);
 if(!source.schemaSha256||source.schemaSha256!==target.schemaSha256)differences.push('schema_objects');
 for(const name of new Set([...Object.keys(source.tables),...Object.keys(target.tables)])){
  const a=source.tables[name],b=target.tables[name];
  if(!a||!b||a.rowCount!==b.rowCount||a.sha256!==b.sha256||JSON.stringify(a.columns)!==JSON.stringify(b.columns))differences.push(name);
 }
 if(JSON.stringify(source.sequences)!==JSON.stringify(target.sequences))differences.push('sequences');
 return {matches:differences.length===0,differences,identityVerified:target.identity.verified,readyForCutover:differences.length===0&&target.identity.verified};
}
